import * as L from './logic.js';
import { openStore, isDemo, SERVER, at } from './store.js';
import { $, esc, ic, LOGOS, DOG, PAW, show, hide, sheetOpen, toast, btn, hold, facts, field, select, area, tickArt, randomId, shrink } from './ui.js';

const ls = { get: k => { try { return localStorage.getItem('petsync.' + k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem('petsync.' + k) : localStorage.setItem('petsync.' + k, v); } catch { /* storage blocked */ } } };
let db, unsubs = [], lastPct = 0, viewKey = '', pendingSlot = null, after = null;
const S = { user: undefined, meDoc: null, hid: null, house: null, members: [], pets: [], tasks: [], tags: [], done: new Map(), activity: [], health: [], loaded: {}, seen: {}, slow: false, stale: false, tab: 'home', pet: 'all', day: null, filt: 'all', person: 'all', date: '', actLimit: 60, authMode: 'in', onb: ls.get('onb') || '', queue: JSON.parse(ls.get('queue') || '[]') };

// A reload comes back to the page it started from.
try { const t = sessionStorage.getItem('petsync.tab'); sessionStorage.removeItem('petsync.tab'); if (['home', 'schedule', 'activity', 'pets', 'settings'].includes(t)) S.tab = t; } catch { /* start on Home */ }

// ---- Shortcuts to common facts ----
const now = () => Date.now(), tz = () => S.house?.tz || Intl.DateTimeFormat().resolvedOptions().timeZone, today = () => L.dayKey(now(), tz());
const time = ms => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: tz() }).format(ms);
const hmText = hm => time(L.toMs(today(), hm, tz()));
const dateText = (day, o = { weekday: 'long', month: 'long', day: 'numeric' }) => new Intl.DateTimeFormat(undefined, { ...o, timeZone: 'UTC' }).format(new Date(day + 'T12:00:00Z'));
const span = ms => { const m = Math.max(0, Math.round(ms / L.MIN)); if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`; const h = Math.round(m / 60); if (h < 36) return `${h} hour${h === 1 ? '' : 's'}`; const d = Math.round(h / 24); return `${d} days`; };
const me = () => S.members.find(m => m.id === S.user?.uid), role = () => me()?.role, admin = () => ['owner', 'admin'].includes(role()), sitter = () => role() === 'sitter';
const who = id => S.members.find(m => m.id === id)?.name || 'Former member', petOf = id => S.pets.find(p => p.id === id), petName = id => petOf(id)?.name || 'your pet';
const type = t => L.TYPES[t] || L.TYPES.other, when = e => e.clientAt || e.at, H = p => `households/${S.hid}/${p}`;
const tasksShown = () => S.tasks.filter(t => t.active !== false && (S.pet === 'all' || t.petId === S.pet));
const slots = () => L.agenda(tasksShown(), today(), tz(), S.done, now());
const mine = q => q.hid === S.hid && (!q.uid || q.uid === S.user?.uid), isQueued = id => S.queue.some(q => q.id === id && mine(q));
const dayWord = d => d === today() ? 'today' : d === L.addDays(today(), 1) ? 'tomorrow' : d === L.addDays(today(), -1) ? 'yesterday' : dateText(d);
const dueText = s => `${s.day === today() ? '' : dayWord(s.day) + ' at '}${time(s.due)}`;
const feedsOf = pid => S.tasks.filter(t => t.type === 'feed' && t.active !== false && (!pid || pid === 'all' || t.petId === pid));
const lastOf = f => [...S.done.values()].filter(c => c.status === 'done' && f(c)).sort((a, b) => when(b) - when(a))[0];
const nextFeedText = pid => { const s = L.nextSlot(feedsOf(pid), now(), tz(), S.done); return s ? `Next scheduled feeding is ${s.day === today() ? '' : dayWord(s.day) + ' '}at ${time(s.due)}.` : ''; };
const memo = e => ({ 'permission-denied': "You don't have permission to do that.", 'auth/invalid-credential': "That email and password don't match.", 'auth/email-already-in-use': 'That email already has an account. Sign in instead.', 'auth/weak-password': 'Use a password with at least 6 characters.', 'auth/invalid-email': "That email address doesn't look right.", 'auth/popup-closed-by-user': 'Google sign-in was closed before it finished.', 'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups, or use email.', 'auth/unauthorized-domain': 'Add this website to Authorized domains in Firebase first.', 'auth/operation-not-allowed': 'Turn on this sign-in method in Firebase first.', 'resource-exhausted': "Today's free database limit is used up. It resets overnight.", 'auth/network-request-failed': "Can't reach the sign-in service. Check your connection.", unavailable: "Can't reach the database. Nothing was saved." }[e?.code] || e?.message || 'Something went wrong. Nothing was saved.');
const attempt = async (fn, ok) => { if (!navigator.onLine && !isDemo) { toast('Connect to the internet first.'); return false; } try { await fn(); if (ok) toast(ok); return true; } catch (e) { console.error(e); toast(memo(e)); return false; } };

// ---- Loading and live updates ----
function stop() { for (const u of unsubs) u(); unsubs = []; mineDone.clear(); mineActs = []; Object.assign(S, { house: null, members: [], pets: [], tasks: [], tags: [], done: new Map(), activity: [], health: [], loaded: {}, seen: {}, slow: false, stale: false }); clearTimeout(slowTimer); actUnsub = healthUnsub = null; }
let actUnsub, healthUnsub, watchedDay, slowTimer;
// What this phone just saved is shown straight away, without waiting for the live connection to repeat it.
// `old` lists the versions it replaced, so a late copy of one of those can't undo what's on screen, while a newer change by someone else still wins.
let mineDone = new Map(), mineActs = [];
function withMine(rows) {
  const m = new Map(rows.map(c => [c.id, c]));
  for (const [id, x] of mineDone) { const c = m.get(id); if (!c || x.old.includes(c.eventId)) m.set(id, x.entry); else mineDone.delete(id); }
  return m;
}
const actsWithMine = rows => { const ids = new Set(rows.map(e => e.id)); mineActs = mineActs.filter(e => !ids.has(e.id)); return [...rows, ...mineActs.filter(e => !S.date || e.day === S.date)].sort((a, b) => b.at - a.at); };
function showSaved(hid, prev, entry, act) {
  if (hid !== S.hid) return; const plain = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === SERVER ? now() : v?.stamp ?? v]));
  const e = plain(entry), seen = S.done.get(e.id); if (seen?.eventId !== e.eventId) { mineDone.set(e.id, { entry: e, old: [...(mineDone.get(e.id)?.old || []), prev?.eventId] }); S.done.set(e.id, e); }
  if (!S.activity.some(a => a.id === act.id)) { mineActs.push(plain(act)); S.activity = actsWithMine(S.activity.filter(a => !mineActs.some(b => b.id === a.id))); }
  render();
}
function follow(hid) {
  stop(); S.hid = hid; if (!hid) return render();
  watchedDay = today(); N.state = 'unknown'; // notifications are turned on per household
  slowTimer = setTimeout(() => { S.slow = true; changed(); }, 8000);
  const lost = e => { console.error(e); if (e?.code === 'permission-denied') { stop(); S.lost = true; } else toast(memo(e)); render(); };
  const part = (k, opt, put) => unsubs.push(db.watch(H(k), opt || {}, (rows, cached) => { put(rows); S.seen[k] = true; if (!cached) S.loaded[k] = true; if (k === 'completions') S.stale = cached; changed(); }, lost));
  unsubs.push(db.watchDoc(`households/${hid}`, d => { S.house = d; S.loaded.house = S.seen.house = true; changed(); }, lost));
  part('members', null, r => { S.members = r; }); part('pets', null, r => { S.pets = r.sort((a, b) => a.createdAt - b.createdAt); }); part('tasks', null, r => { S.tasks = r; }); part('tags', null, r => { S.tags = r; });
  part('completions', { where: [['day', '>=', L.addDays(watchedDay, -7)]] }, r => { S.done = withMine(r); });
}
const PARTS = ['house', 'members', 'pets', 'tasks', 'tags', 'completions'], ready = () => PARTS.every(k => S.loaded[k]);
// Without a connection the server never answers, so a tap works from the copy saved on this phone.
const canTap = () => ready() || ((!navigator.onLine || S.slow) && PARTS.every(k => S.seen[k]) && !!me());
function changed() { render(); if (canTap()) checkTap(); if (ready()) { flush(); keepPush(); } }
function followActivity() {
  actUnsub?.(); const o = S.date ? { where: [['day', '==', S.date]] } : { order: 'at', limit: S.actLimit };
  actUnsub = db.watch(H('activity'), o, r => { S.activity = actsWithMine(r); S.loaded.activity = true; if (S.tab === 'activity') render(); }, e => toast(memo(e))); unsubs.push(actUnsub);
}
function followHealth() { if (healthUnsub || sitter()) return; healthUnsub = db.watch(H('health'), {}, r => { S.health = r.sort((a, b) => a.date < b.date ? -1 : 1); if (S.tab === 'pets') render(); }, e => toast(memo(e))); unsubs.push(healthUnsub); }

// ---- Tags: a tap means "this person just did the thing that's due here" ----
let tapBusy = false;
function readHash() {
  const m = location.hash.match(/^#\/(t|join)\/([A-Za-z0-9-]{6,40})$/); if (!m) return;
  ls.set(m[1] === 't' ? 'tap' : 'join', m[1] === 't' ? `${m[2]}|${now()}` : m[2]);
  history.replaceState(null, '', location.pathname); // a refresh must never log the same tap again
}
async function checkTap() {
  const [id, t] = (ls.get('tap') || '').split('|'); if (!id || tapBusy || document.visibilityState !== 'visible') return;
  ls.set('tap', null); if (now() - t > 15 * L.MIN) return toast('An earlier tap was too old to log. Tap the tag again.'); // too old to mean "just now"
  tapBusy = true; try { await tap(id); } finally { tapBusy = false; }
}
async function tap(id) {
  const tag = S.tags.find(t => t.id === id);
  if (!tag) {
    if (!ready()) return show(`<span class="ic big p">${ic('off')}</span><h2>Can't check this tag</h2><p>It isn't saved on this phone yet. Nothing has been recorded. Connect to the internet and tap again.</p>${btn('close', 'Close', 'first')}`, 'alert');
    for (const h of S.meDoc?.hids || []) if (h !== S.hid) { let o = null; try { o = await db.get(`households/${h}/tags/${id}`); } catch { /* not a member there */ } if (o) { ls.set('tap', `${id}|${now()}`); await switchTo(h); return; } }
    return show(`<span class="ic big p">${ic('tag')}</span><h2>This tag isn't set up for you</h2><p>It may have been removed, or belong to a household you haven't joined. Ask for an invitation if someone else set it up.</p>${btn('close', 'Close', 'first')}`);
  }
  const tasks = S.tasks.filter(t => tag.taskIds.includes(t.id)), r = L.resolveTap(tasks, { now: now(), tz: tz(), done: S.done, uid: S.user.uid, members: S.members });
  S.lastTag = tag; S.tab = 'home'; render();
  if (r.action === 'log') return r.slot.task.type === 'med' || tag.ask ? openSlot(r.slot) : isDone(r.slot.id) ? already(S.done.get(r.slot.id)) : log(r.slot);
  if (r.action === 'any') return tag.ask || r.task.type === 'med' ? openSlot(anySlot(r.task)) : log(anySlot(r.task));
  if (r.action === 'choose') return choose(r.slots, r.any);
  if (r.action === 'done') return already(r.entry, r);
  if (r.action === 'early') return notDue(r.slot);
  show(`<h2>Nothing to log here</h2><p>No active tasks are connected to “${esc(tag.name)}”.</p>${admin() ? btn('tag:' + tag.id, 'Edit this tag', 'first') : ''}${btn('close', 'Close', 'soft')}`);
}
const isDone = id => L.isDone(S.done, id);
const anySlot = task => ({ id: `${task.id}_${today()}_a${Math.floor(now() / (5 * L.MIN))}`, task, day: today(), due: null });
let choices = {}, others = null;
function choose(list, any = []) {
  choices = {}; const all = [...list, ...any.map(anySlot)]; all.forEach((s, i) => { choices['c' + i] = s; });
  const easy = list.filter(s => s.task.type !== 'med');
  show(`<h2>What did you just do?</h2><p>More than one thing fits right now.</p><div class="list" style="margin-top:16px">${all.map((s, i) => row(s, 'pickc:c' + i)).join('')}</div>${easy.length > 1 ? btn('pickall', easy.length === 2 ? "Both scheduled tasks" : `All ${easy.length} scheduled tasks`, 'first') : ''}${btn('close', 'None of these', 'soft')}`);
}

// ---- Recording: one transaction, so a slot can only ever be completed once ----
async function record(slot, o = {}) {
  const t = slot.task, id = slot.id, ev = randomId(20), p = H('completions/' + id), hid = S.hid; let prev, entry, act;
  await db.tx(async x => {
    const cur = await x.get(p); if (cur?.status === 'done') throw Object.assign(new Error('already'), { code: 'already', entry: cur }); prev = cur;
    const base = { taskId: t.id, petId: t.petId, type: t.type, taskName: t.name, petName: petName(t.petId), day: slot.day, by: S.user.uid, byName: me().name, amount: o.amount ?? t.amount ?? '', note: o.note || '', reason: o.reason || '', clientAt: o.clientAt ? at(o.clientAt) : null };
    x.set(p, entry = { ...base, due: slot.due, at: SERVER, extra: !!o.reason, confirmed: !!o.confirmed, status: 'done', eventId: ev });
    x.set(H('activity/' + ev), act = { ...base, slotId: id, kind: o.reason ? 'extra' : 'done', at: SERVER });
  });
  showSaved(hid, prev, { ...entry, id }, { ...act, id: ev });
}
async function log(slot, o = {}) {
  const t = slot.task, online = navigator.onLine || isDemo;
  if (slot.due === null && !o.reason) { const l = lastOf(c => c.taskId === t.id); if (l && now() - when(l) < 5 * L.MIN) return already(l); }
  if (!online) {
    if (t.type === 'med') return needNet();
    if (!isQueued(slot.id)) { S.queue.push({ hid: S.hid, uid: S.user.uid, id: slot.id, taskId: t.id, day: slot.day, due: slot.due, at: now(), o }); ls.set('queue', JSON.stringify(S.queue)); }
    render(); return notShared(t.name);
  }
  const slow = setTimeout(() => show(`<h2>Saving…</h2><p>Waiting for the database to confirm. Nobody else can see this yet.</p>`), 700);
  try { await record(slot, o); clearTimeout(slow); success(slot, o); }
  catch (e) {
    clearTimeout(slow); if (e.code === 'already') return already(e.entry); console.error(e);
    show(`<span class="ic big p">${ic('warn')}</span><h2>Not saved</h2><p>${esc(memo(e))} Check the dashboard before trying again.</p>${btn('close', 'Close', 'first')}`, 'alert');
  }
}
let flushing = false;
async function flush() {
  if (flushing || !S.queue.length || !navigator.onLine || !ready()) return; flushing = true; let ok = 0, dup = 0, bad = 0; const uid = S.user.uid, hid = S.hid;
  for (const q of S.queue.filter(mine)) { // only this person's own entries, never someone else's on a shared phone
    if (S.user?.uid !== uid || S.hid !== hid) break; const task = S.tasks.find(t => t.id === q.taskId);
    try { if (task) { await record({ ...q, task }, { ...q.o, clientAt: q.at }); ok++; } else bad++; } catch (e) { if (e.code === 'already') dup++; else if (e.code === 'permission-denied') bad++; else break; }
    S.queue = S.queue.filter(x => x !== q);
  }
  ls.set('queue', JSON.stringify(S.queue)); flushing = false; render();
  if (ok || dup || bad) toast([ok && `${ok} saved entr${ok === 1 ? 'y is' : 'ies are'} now shared.`, dup && `${dup} had already been done.`, bad && `${bad} couldn't be shared because the task was removed or you no longer have permission.`].filter(Boolean).join(' '));
}
function success(slot, o = {}) {
  const t = slot.task; after = slot; try { navigator.vibrate?.(30); } catch { /* not supported */ }
  show(`<div class="ok">${tickArt}<h2 style="margin-top:22px">${esc(o.reason ? 'Extra recorded' : type(t.type).done(petName(t.petId)))}</h2><p style="margin-top:8px">${esc(t.name)} by ${esc(me().name)}, ${time(now())}.${slot.due && !o.reason && Math.abs(now() - slot.due) > 30 * L.MIN ? ` Counted as the ${dueText(slot)} one.` : ''}</p></div>${btn('close', 'Done')}${btn('undoLast', t.type === 'med' ? 'Undo this record' : 'Undo', 'soft')}${t.type === 'med' || !S.lastTag ? '' : btn('wrong', 'I did something else', 'line')}`);
}
const countBtn = (s, c) => { choices.count = s; return btn('pickc:count', `Count it as the ${time(s.due)} ${esc(s.task.name.toLowerCase())}`, c); };
// Undo takes one tap, except for medication. Only the person who logged it, or an administrator, can undo.
const undoBtn = e => e.type === 'med' ? hold('undo', 'Hold to undo') : btn('undo', 'Undo this entry', 'soft');
const canUndo = c => c?.status === 'done' && (c.by === S.user.uid || admin());
function already(e, r = {}) {
  const next = r.later?.find(s => s.task.id === e.taskId), rest = (r.slots || []).filter(s => s.task.id !== e.taskId || !next);
  others = rest.length || r.any?.length ? { slots: rest, any: r.any } : null;
  const med = e.type === 'med', p = e.petName, task = S.tasks.find(t => t.id === e.taskId), feed = e.type === 'feed';
  const head = feed ? `${p} has already been fed!` : med ? 'This dose is already recorded' : e.type === 'water' ? `${p}'s water is already fresh` : `${e.taskName} is already done`;
  show(`<span class="ic big p">${ic(med ? 'pill' : 'warn')}</span><h2>${esc(head)}</h2><p>${esc(who(e.by))} ${med ? `recorded ${esc(e.amount || 'the dose')}` : feed ? 'completed this feeding' : 'did this'} at ${time(when(e))}, ${now() - when(e) < L.MIN ? 'just now' : `approximately ${span(now() - when(e))} ago`}.</p>${feed ? `<p>${esc(nextFeedText(e.petId))}</p>` : ''}${med ? "<p>PetSync won't record it twice. If you're unsure what was given, call your vet.</p>" : ''}${btn('close', 'Dismiss', 'first')}${r.edit && canUndo(e) ? undoBtn(e) : ''}${next ? countBtn(next, 'soft') : ''}${others ? btn('other', 'I did something else', 'soft') : ''}${btn('history:' + e.type, 'View history', 'soft')}${task && (!med || admin()) ? btn('extra:' + e.taskId, med ? 'A different dose was already given' : feed ? 'Record an additional feeding' : 'Record it again', med ? 'line' : 'soft') : ''}`, 'alert');
}
// Nothing is due. Never save a future time slot; an early tap is recorded as an extra entry for today.
function notDue(s) {
  const t = s.task, med = t.type === 'med', last = lastOf(c => c.taskId === t.id);
  show(`<span class="ic big">${ic(type(t.type).icon)}</span><h2>Nothing is due right now</h2><p>${esc(t.name)} is next due ${esc(dueText(s))}.${last ? ` Last recorded ${dayWord(last.day)} at ${time(when(last))} by ${esc(who(last.by))}.` : ''}</p>${med ? (admin() ? btn('extra:' + t.id, 'Record a dose given off schedule', 'soft') : '') : (s.day === today() ? countBtn(s, 'first') : '') + btn('any:' + t.id, `Log ${esc(t.name.toLowerCase())} as an extra`, s.day === today() ? 'soft' : 'first')}${btn('close', 'Close', med ? 'first' : 'soft')}`);
}
const needNet = () => show(`<span class="ic big p">${ic('off')}</span><h2>Connect to record this dose</h2><p>PetSync can't check whether someone else already gave it. Nothing has been recorded.</p>${btn('close', 'Close', 'first')}`, 'alert');
const notShared = n => show(`<span class="ic big p">${ic('off')}</span><h2>Not shared yet</h2><p>${esc(n)} is waiting on this phone. Nobody else can see it until you're back online with PetSync open.</p>${btn('close', 'Close', 'first')}`);
function openSlot(s) {
  const t = s.task, cur = S.done.get(s.id); if (cur?.status === 'done') { form = cur.id; return already(cur, { edit: true }); } if (isQueued(s.id)) return notShared(t.name);
  if (s.due && s.day > today()) return notDue(s);
  pendingSlot = s; const med = t.type === 'med', last = lastOf(c => c.taskId === t.id), wait = s.due ? s.due - now() : 0, a = L.assignee(t, s.day, S.members, now()), h = L.habits([t], S.done, tz())[0];
  if (med && !navigator.onLine && !isDemo) return needNet();
  const info = [['Pet', petName(t.petId)], ...(s.due ? [['Scheduled', dueText(s)]] : []), ['Last recorded', last ? `${dayWord(last.day)} ${time(when(last))}, ${who(last.by)}${last.amount ? ', ' + last.amount : ''}` : 'None in the last 7 days'], ...(t.note ? [['Instructions', t.note]] : []), ...(a ? [['Whose turn', who(a)]] : []), ...(h && !med ? [['Usually done', `around ${hmText(h.usual)}, mostly ${who(h.top)}`]] : [])];
  show(`<span class="ic big ${med ? 'p' : ''}">${ic(type(t.type).icon)}</span><h2>${med ? `Give ${esc(petName(t.petId))}'s medication?` : esc(s.more ? `Additional ${t.name.toLowerCase()}` : t.name) + '?'}</h2>${med && t.name !== 'Medication' ? `<p>${esc(t.name)}</p>` : ''}${facts(info)}${wait > L.HOUR ? `<p class="late"><b>This is ${span(wait)} before the scheduled time.</b></p>` : ''}${field('amount', med ? 'Dose given' : 'Amount or length (optional)', t.amount)}${field('note', 'Note (optional)')}${med ? `<label class="check"><input type="checkbox" id="sure">I gave this dose myself</label>${hold('doSlot', 'Hold to record dose', 'id="medgo" disabled')}` : btn('doSlot', 'Mark as done', 'first')}${btn('close', 'Not now', 'soft')}${admin() ? btn('task:' + t.id, 'Edit this task', 'line') : ''}`);
}

// ---- Drawing ----
function row(s, action, timeOnly) {
  const t = s.task, e = S.done.get(s.id), d = e?.status === 'done', q = isQueued(s.id), gone = !d && !q && s.due && L.missedIds(slots(), now()).has(s.id), late = !d && !q && !gone && s.due && now() - s.due > 30 * L.MIN, a = L.assignee(t, s.day, S.members, now()), many = S.pets.length > 1 ? `${petName(t.petId)}, ` : '';
  return `<button type="button" class="task" data-a="${action || 'slot:' + s.id}"><span class="ic ${t.type === 'med' || late ? 'p' : ''}">${ic(type(t.type).icon)}</span><span class="g"><b>${esc(t.name)}</b><small>${esc(many)}${d ? `${esc(who(e.by))}, ${time(when(e))}` : gone ? 'skipped, a later one came round' : q ? 'on this phone only' : a ? `${a === S.user.uid ? 'your turn' : 'for ' + esc(who(a))}` : late ? 'nobody has done this yet' : 'anyone'}</small></span>${d ? `<span class="tick" role="img" aria-label="Done">${ic('check')}</span>` : `<span class="st ${late || q ? 'late' : ''}">${q ? 'Not shared' : gone ? 'Missed' : late ? 'Overdue' : s.due ? esc(timeOnly ? time(s.due) : dueText(s)) : 'Any time'}</span>`}</button>`;
}
// Things done on a day that aren't one of its listed times: extras, any-time tasks, and entries whose scheduled time was changed since.
function alsoDone(d, list) {
  const ids = new Set(list.map(s => s.id));
  return [...S.done.values()].filter(c => c.status === 'done' && !ids.has(c.id) && (S.pet === 'all' || c.petId === S.pet) && (c.day === d || (d === today() && L.dayKey(when(c), tz()) === d)));
}
function doneRow(c) {
  const t = S.tasks.find(x => x.id === c.taskId), many = S.pets.length > 1 ? `${petName(c.petId)}, ` : '', extra = c.extra || (!c.due && t && t.sched.mode !== 'anytime');
  return `<button type="button" class="task" data-a="logged:${esc(c.id)}"><span class="ic ${c.type === 'med' ? 'p' : ''}">${ic(type(c.type).icon)}</span><span class="g"><b>${esc(t?.name || c.taskName)}</b><small>${esc(many)}${esc(who(c.by))}, ${time(when(c))}</small>${extra ? '<span class="tags"><i>Extra</i></span>' : ''}</span><span class="tick" role="img" aria-label="Done">${ic('check')}</span></button>`;
}
// Everything scheduled for a day and everything done on it, in time order.
const dayRows = (list, more, draw) => [...list.map(s => ({ at: s.due, html: draw(s) })), ...more.map(c => ({ at: c.due || when(c), html: doneRow(c) }))].sort((a, b) => a.at - b.at).map(x => x.html).join('');
// Where the photo sits in its frame: x and y are 0 to 100, z is the zoom. It works for any frame size, so every phone shows the same spot.
const photoPos = p => { const n = (v, lo, hi, d) => Number.isFinite(+v) && v != null ? Math.min(hi, Math.max(lo, +v)) : d, o = p?.photoPos || {}; return { x: n(o.x, 0, 100, 50), y: n(o.y, 0, 100, 50), z: n(o.z, 1, 3, 1) }; };
const photoCss = o => `object-position:${o.x}% ${o.y}%;transform-origin:${o.x}% ${o.y}%;transform:scale(${o.z})`;
const photoInput = (id, label = '') => `<input type="file" accept="image/*" id="petphoto" data-pet="${esc(id)}" ${label && `aria-label="${label}"`}>`;
const hero = p => `<div class="hero">${p?.photo ? `<img src="${esc(p.photo)}" alt="${esc(p.name)}" style="${photoCss(photoPos(p))}">` : DOG}${p && admin() ? (p.photo ? `<button type="button" class="photo" data-a="editphoto:${esc(p.id)}" aria-label="Edit photo">${ic('pencil')}</button>` : `<label class="photo" title="Add photo">${ic('cam')}${photoInput(p.id, 'Add photo')}</label>`) : ''}</div>`;
const petChips = all => S.pets.length > 1 ? `<div class="chips">${(all ? [{ id: 'all', name: 'All pets' }, ...S.pets] : S.pets).map(p => `<button type="button" data-a="pet:${p.id}" aria-pressed="${S.pet === p.id}">${esc(p.name)}</button>`).join('')}</div>` : '';
const V = {
  home() {
    const list = slots(), more = alsoDone(today(), list), moved = more.filter(c => c.due).length, d = list.filter(s => isDone(s.id)).length + moved, total = list.length + moved, f = lastOf(c => c.type === 'feed' && (S.pet === 'all' || c.petId === S.pet)), n = list.find(s => s.task.type === 'feed' && !isDone(s.id) && !L.missedIds(list, now()).has(s.id)), p = petOf(S.pet) || S.pets[0], name = S.pet === 'all' && S.pets.length > 1 ? 'Everyone' : p?.name || 'Your pet';
    const fedToday = id => !!lastOf(c => c.type === 'feed' && c.petId === id && c.day === today()), hungry = S.pets.filter(x => (S.pet === 'all' || x.id === S.pet) && feedsOf(x.id).length && !fedToday(x.id)).map(x => x.name);
    let h = hungry.length ? `${hungry.length > 1 ? hungry.join(' and ') + " haven't" : hungry[0] + " hasn't"} been fed yet` : `${name} has been fed`; const nn = n ? petName(n.task.petId) : '';
    if (n && now() - n.due > 30 * L.MIN) h = `${nn}'s feeding is overdue`; else if (n && n.due <= now()) h = `Time to feed ${nn}`; else if (n && n.due - now() <= 2 * L.HOUR) h = `Next feeding in ${span(n.due - now())}`; else if (!feedsOf(S.pet).length) h = `${d} of ${total} done today`;
    const C = 2 * Math.PI * 40, pct = total ? d / total : 0, any = tasksShown().filter(t => t.sched.mode === 'anytime');
    const tip = admin() ? L.habits(tasksShown(), S.done, tz()).find(x => Math.abs(x.off) >= 45 && x.task.type !== 'med' && ls.get('tip.' + x.task.id + x.hm) !== x.usual) : null;
    return hero(p) + `<div class="lead"><div><h2>${esc(h)}</h2><p>${f ? `Last fed ${f.day === today() ? '' : dayWord(f.day) + ' '}${time(when(f))} by ${esc(who(f.by))}.` : 'No feeding recorded in the last week.'} ${esc(nextFeedText(S.pet))}</p></div><div class="ring" role="img" aria-label="${d} of ${total} tasks done today"><svg viewBox="0 0 92 92"><circle class="bg" cx="46" cy="46" r="40"/><circle class="fg" id="arc" cx="46" cy="46" r="40" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - lastPct)}" data-to="${C * (1 - pct)}" data-p="${pct}"/></svg><span><b class="num">${d}/${total}</b>done</span></div></div>${petChips(true)}<div class="pad">${tip ? `<div class="tip"><b>${esc(tip.task.name)} usually happens around ${hmText(tip.usual)}</b>It's scheduled for ${hmText(tip.hm)}, based on the last ${tip.count} times.${btn(`retime:${tip.task.id}|${tip.hm}|${tip.usual}`, `Move it to ${hmText(tip.usual)}`)}${btn(`skiptip:${tip.task.id}|${tip.hm}|${tip.usual}`, 'Keep the schedule', 'line')}</div>` : ''}<h2>Today</h2><div class="list">${dayRows(list, more, s => row(s)) || '<p>Nothing is scheduled today.</p>'}</div></div>${any.length ? `<div class="pad"><h2>Any time</h2><div class="list">${any.map(t => { const l = lastOf(c => c.taskId === t.id); return `<button type="button" class="task" data-a="any:${t.id}"><span class="ic">${ic(type(t.type).icon)}</span><span class="g"><b>${esc(t.name)}</b><small>${l ? `Last: ${dayWord(l.day)} ${time(when(l))}, ${esc(who(l.by))}` : 'Not logged this week'}</small></span><span class="st">Log it</span></button>`; }).join('')}</div></div>` : ''}`;
  },
  schedule() {
    const d = S.day || today(), start = L.addDays(today(), -1), list = d === today() ? slots() : L.agenda(tasksShown(), d, tz(), S.done).filter(s => s.day === d);
    return `<div class="top"><div class="titled"><h2>Schedule</h2><button type="button" class="todaybtn" data-a="gotoday" ${d === today() ? 'data-on' : ''}>Today</button></div><p>${esc(dateText(d))}</p></div><div class="chips">${Array.from({ length: 32 }, (_, i) => i).map(i => { const k = L.addDays(start, i); return `<button type="button" class="day" data-a="day:${k}" aria-pressed="${k === d}">${dateText(k, { weekday: 'short' })}<b>${k.endsWith('-01') ? dateText(k, { month: 'short', day: 'numeric' }) : +k.slice(8)}</b></button>`; }).join('')}</div><div class="pad" style="padding-top:0"><div class="list">${dayRows(list, alsoDone(d, list), s => row(s, d > today() ? (admin() ? 'task:' + s.task.id : 'noop') : '', s.day === d)) || '<p>Nothing is scheduled for this day.</p>'}</div>${admin() ? btn('newtask', 'Add a task', 'first') : ''}${btn('ics', 'Add reminders to my phone calendar', 'soft')}</div>`;
  },
  activity() {
    if (!actUnsub) followActivity();
    // Turn the raw history into one record per thing that happened: its latest correction, and whether it was undone.
    const recs = [], bySlot = {};
    for (const e of [...S.activity].sort((a, b) => a.at - b.at)) {
      if (e.kind === 'done' || e.kind === 'extra') recs.push(bySlot[e.slotId] = { e, amount: e.amount, fixed: false, undone: null });
      else if (bySlot[e.slotId] && e.kind === 'undo') bySlot[e.slotId].undone = e;
      else if (bySlot[e.slotId] && e.kind === 'edit') Object.assign(bySlot[e.slotId], { amount: e.amount, fixed: true });
    }
    // An undo made on another day may be outside the loaded history, so trust the saved entry too.
    for (const r of recs) if (!r.undone && S.done.get(r.e.slotId)?.status === 'undone') r.undone = { by: null };
    const keep = r => (S.filt === 'all' || r.e.type === S.filt) && (S.person === 'all' || r.e.by === S.person) && (S.pet === 'all' || r.e.petId === S.pet);
    const shown = recs.filter(keep).reverse(), live = shown.filter(r => !r.undone), hidden = shown.length - live.length, list = S.showUndone ? shown : live;
    const many = S.pets.length > 1, verb = r => { const t = r.e.type, p = many ? ' ' + r.e.petName : ''; return { feed: 'Fed' + (p || ''), water: 'Fresh water' + (p && ' for' + p), med: 'Medication given' + (p && ' to' + p), walk: 'Walk' + (p && ' with' + p), potty: 'Bathroom break', litter: 'Litter box cleaned', treat: 'Treat', groom: 'Groomed' + p, teeth: 'Teeth brushed', train: 'Training', play: 'Playtime' }[t] || r.e.taskName; };
    const days = []; for (const r of list) { const d = days.at(-1); d && d.day === r.e.day ? d.rows.push(r) : days.push({ day: r.e.day, rows: [r] }); }
    const summary = rows => { const n = {}; for (const r of rows) if (!r.undone) n[r.e.type] = (n[r.e.type] || 0) + 1; return Object.entries(n).map(([t, k]) => `<span class="pill">${ic(type(t).icon)}${esc(type(t).name)}${k > 1 ? ' ×' + k : ''}</span>`).join(''); };
    const line = r => { const e = r.e, off = /_a\d+$/.test(e.slotId) && S.tasks.some(t => t.id === e.taskId && t.sched.mode !== 'anytime'), tags = [(e.kind === 'extra' || off) && `Extra${e.reason ? ': ' + e.reason : ''}`, r.fixed && 'Corrected', e.clientAt && 'Saved offline', r.undone && (r.undone.by ? `Undone by ${who(r.undone.by)}` : 'Undone')].filter(Boolean);
      return `<button type="button" class="task ${r.undone ? 'undone' : ''}" data-a="entry:${e.id}"><span class="ic ${e.type === 'med' ? 'p' : ''}">${ic(type(e.type).icon)}</span><span class="g"><b>${esc(verb(r))}</b><small>${esc(who(e.by))}${r.amount ? ' · ' + esc(r.amount) : ''}${e.note && e.kind !== 'edit' ? ' · ' + esc(e.note) : ''}</small>${tags.length ? `<span class="tags">${tags.map(x => `<i>${esc(x)}</i>`).join('')}</span>` : ''}</span><span class="st">${time(when(e))}</span></button>`; };
    const types = [...new Set([...S.tasks.filter(t => t.active !== false).map(t => t.type), ...recs.map(r => r.e.type)])], filtered = S.filt !== 'all' || S.person !== 'all' || S.date || (many && S.pet !== 'all');
    return `<div class="top"><h2>Activity</h2><p>What was done, newest first. Tap one to fix it.</p></div><div class="chips"><button type="button" data-a="filt:all" aria-pressed="${S.filt === 'all'}">Everything</button>${types.map(t => `<button type="button" data-a="filt:${t}" aria-pressed="${S.filt === t}">${type(t).name}</button>`).join('')}</div><div class="pad" style="padding-top:0">${S.moreFilters || filtered ? `<div class="two">${select('person', 'Person', [['all', 'Everyone'], ...S.members.map(m => [m.id, m.name])], S.person)}<label class="f">Day<input id="date" type="date" max="${today()}" value="${S.date}"></label></div>${many ? select('petfilter', 'Pet', [['all', 'All pets'], ...S.pets.map(p => [p.id, p.name])], S.pet) : ''}${filtered ? btn('clearfilters', 'Clear filters', 'line') : ''}` : btn('morefilters', 'Filter by person or day', 'line')}
${days.map(d => `<section class="daybox"><div class="dayhead"><h2>${esc(dayWord(d.day).replace(/^./, x => x.toUpperCase()))}</h2><div class="pills">${summary(d.rows) || '<span class="note">Nothing that counts</span>'}</div></div><div class="list">${d.rows.map(line).join('')}</div></section>`).join('') || `<p style="margin-top:24px">${S.loaded.activity ? (filtered ? 'Nothing matches these filters.' : 'Nothing recorded yet. Tap a tag or a task to log something.') : 'Loading…'}</p>`}
${hidden ? btn('toggleundone', S.showUndone ? 'Hide undone entries' : `Show ${hidden} undone entr${hidden === 1 ? 'y' : 'ies'}`, 'soft') : ''}${!S.date && S.activity.length >= S.actLimit ? btn('older', 'Show older', 'soft') : ''}${btn('stats', 'This week in numbers', 'soft')}</div>`;
  },
  pets() {
    followHealth(); const p = petOf(S.pet) || S.pets[0]; if (!p) return `<div class="top"><h2>Pets</h2></div><div class="pad"><p>No pets yet.</p>${admin() ? btn('petform:', 'Add a pet', 'first') : ''}</div>`;
    const dl = a => `<dl>${a.map(([k, v]) => `<div><dt>${k}</dt><dd ${v ? '' : 'class="blank"'}>${v ? esc(v) : 'Not added yet'}</dd></div>`).join('')}</dl>`, h = S.health.filter(x => x.petId === p.id), w = h.filter(x => x.kind === 'weight'), rest = h.filter(x => x.kind !== 'weight').reverse();
    return hero(p) + petChips(false) + `<div class="top row2"><div><h2>${esc(p.name)}</h2><p>${esc([p.breed || p.species, L.ageText(p.birthday, today())].filter(Boolean).join(', '))}</p></div>${admin() ? `<button type="button" class="btn soft" style="width:auto;margin:0" data-a="petform:${p.id}">Edit</button>` : ''}</div><div class="pad"><div class="card"><h3>Care notes</h3>${dl([['Feeding', p.feeding], ['Allergies', p.allergies], ['Medical conditions', p.conditions], ['Notes', p.notes]])}</div><div class="card"><h3>Contacts</h3>${dl([['Vet', p.vet], ['Emergency', p.emergency]])}</div>${sitter() ? '' : `<div class="card"><h3>Weight</h3>${chart(w)}${btn('health:weight', 'Record weight', 'soft')}</div><div class="card"><h3>Health records</h3>${rest.length ? `<dl>${rest.map(x => `<div><dt>${esc(x.title)}<br><small>${esc({ vaccine: 'Vaccination', visit: 'Vet visit', note: 'Note' }[x.kind])}, ${dateText(x.date, { month: 'short', day: 'numeric', year: 'numeric' })}</small></dt><dd>${esc(x.note || '')}${x.next ? `<br><small class="${x.next < today() ? 'late' : ''}">Next due ${dateText(x.next, { month: 'short', day: 'numeric', year: 'numeric' })}</small>` : ''}<br><button type="button" class="note" style="text-decoration:underline;min-height:32px" data-a="healthdel:${x.id}">Remove</button></dd></div>`).join('')}</dl>` : '<p class="note">Vaccinations, vet visits and anything worth remembering.</p>'}${btn('health:vaccine', 'Add a health record', 'soft')}</div>${btn('report:' + p.id, 'Print a vet report', 'first')}`}${admin() ? btn('petform:', 'Add another pet', 'soft') : ''}</div>`;
  },
  settings() {
    const R = { owner: 'Owner', admin: 'Administrator', member: 'Member', sitter: 'Pet sitter' }, th = ls.get('theme') || 'auto', others = (S.meDoc?.hids || []).filter(h => h !== S.hid);
    return `<div class="top"><h2>Settings</h2><p>${esc(S.house?.name)}</p></div><div class="pad"><h2>This phone</h2><button type="button" class="task" data-a="myself">${face(me())}<span class="g"><b>${esc(me()?.name)}</b><small>Taps from this phone are logged as you</small></span></button>${btn('reload', 'Reload PetSync', 'soft')}<p class="note" style="margin-top:10px">Gets the newest entries and the newest version.${S.version ? ` This is version ${S.version}.` : ''}</p></div><div class="pad"><h2>Household</h2><div class="list">${S.members.map(m => `<button type="button" class="task" data-a="member:${m.id}">${face(m)}<span class="g"><b>${esc(m.name)}</b><small>${R[m.role]}${m.accessUntil ? `, ${m.accessUntil < now() ? 'ended' : 'until'} ${dayWord(L.dayKey(m.accessUntil, tz()))} ${time(m.accessUntil)}` : ''}</small></span></button>`).join('')}</div>${admin() ? btn('invite', 'Invite someone') + btn('houseform', 'Household name and time zone', 'soft') : ''}</div><div class="pad"><h2>Tags and QR codes</h2><div class="list">${S.tags.map(t => `<button type="button" class="task" data-a="tag:${t.id}"><span class="ic">${ic('tag')}</span><span class="g"><b>${esc(t.name)}</b><small>${esc(t.taskIds.map(i => S.tasks.find(x => x.id === i && x.active !== false)?.name).filter(Boolean).join(', ') || 'No tasks yet')}</small></span></button>`).join('') || '<p>No tags yet.</p>'}</div>${admin() ? btn('tagform:', 'Add a tag', 'first') : ''}</div>${admin() ? `<div class="pad"><h2>Tasks</h2><div class="list">${S.tasks.filter(t => t.active !== false).map(t => `<button type="button" class="task" data-a="task:${t.id}"><span class="ic">${ic(type(t.type).icon)}</span><span class="g"><b>${esc(t.name)}</b><small>${esc(petName(t.petId))}, ${esc(schedText(t.sched))}</small></span></button>`).join('')}</div><p class="note" style="margin-top:12px">Add new tasks on the Schedule page.</p></div>` : ''}<div class="pad"><h2>Notifications</h2>${notifyCard()}</div><div class="pad"><h2>Appearance</h2>${select('theme', 'Theme', [['auto', 'Match this device'], ['light', 'Light'], ['dark', 'Dark']], th)}</div><div class="pad"><h2>Account</h2>${others.length ? others.map((h, i) => btn('switch:' + h, others.length > 1 ? `Switch to household ${i + 2}` : 'Switch household', 'soft')).join('') : ''}${btn('joinform', 'Join another household', 'soft')}${role() !== 'owner' ? btn('leave', 'Leave this household', 'soft') : ''}${btn('signout', 'Sign out of this phone', 'soft')}</div>`;
  }
};
// ---- Notifications ----
const N = { state: 'unknown', key: null };
const canPush = () => !isDemo && window.top === window && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const deviceId = () => { let d = ls.get('device'); if (!d) { d = randomId(16); ls.set('device', d); } return d; };
const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));
async function checkPush() {
  if (!canPush()) { N.state = isDemo ? 'demo' : isIOS() && !standalone() ? 'ios-browser' : 'unsupported'; return; }
  if (Notification.permission === 'denied') { N.state = 'denied'; return; }
  try { const c = await db.get('config/push'); N.key = c?.vapidPublicKey || null; } catch { N.key = null; }
  const hid = S.hid, reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
  // Being signed up in the browser isn't enough: this household also needs this phone's entry, under this person.
  let mineOn = !!sub && Notification.permission === 'granted', moved = false;
  if (mineOn) try { const d = await db.get(H('push/' + deviceId())); mineOn = d?.uid === S.user?.uid; moved = mineOn && endpointOf(d.sub) !== sub.endpoint; } catch (e) { if (e.code === 'permission-denied') mineOn = false; /* otherwise offline: keep what the browser says */ }
  if (S.hid !== hid) return;
  // Phones can be given a new address, and the key can change. Either way, save the current sign-up again.
  if (mineOn && N.key && (moved || ls.get('pushkey') !== N.key)) return subscribe();
  N.state = mineOn ? 'on' : N.key ? 'off' : 'waiting';
}
const endpointOf = s => { try { return JSON.parse(s).endpoint; } catch { return null; } };
async function subscribe() {
  const reg = await navigator.serviceWorker.ready, old = await reg.pushManager.getSubscription();
  if (old && ls.get('pushkey') !== N.key) await old.unsubscribe();
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(N.key) });
  await db.write([['set', H('push/' + deviceId()), { uid: S.user.uid, name: me().name, sub: JSON.stringify(sub), device: isIOS() ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'Computer', createdAt: SERVER }]]);
  ls.set('pushkey', N.key); N.state = 'on';
}
// Signing out stops this phone's notifications for every household. Never holds up signing out for long.
async function dropPush() {
  if (!canPush()) return; const u = S.user?.uid, hids = [...new Set([...(S.meDoc?.hids || []), S.hid])].filter(Boolean);
  const work = async () => { const reg = await navigator.serviceWorker.getRegistration(), sub = await reg?.pushManager.getSubscription(); if (!sub || !u) return; await Promise.allSettled([sub.unsubscribe(), ...(navigator.onLine ? hids.map(h => db.write([['delete', `households/${h}/push/${deviceId()}`]])) : [])]); };
  await Promise.race([work().catch(console.error), new Promise(r => setTimeout(r, 3000))]); ls.set('pushkey', null); N.state = 'unknown';
}
// Checks this phone's sign-up once each time PetSync opens, so it is repaired without anyone visiting Settings.
let pushChecked = '';
function keepPush() { const k = `${S.user?.uid} ${S.hid}`; if (pushChecked === k || !navigator.onLine || !canPush() || Notification.permission !== 'granted') return; pushChecked = k; checkPush().then(() => { if (S.tab === 'settings') render(); }).catch(console.error); }
function notifyCard() {
  if (N.state === 'unknown') { checkPush().then(() => { if (S.tab === 'settings') render(true); }); }
  const msg = {
    demo: 'Notifications work once PetSync is connected to Firebase.',
    'ios-browser': 'On iPhone, notifications only work in the Home Screen app. In Safari, tap Share, then Add to Home Screen. Open PetSync from that icon and come back here.',
    unsupported: "This browser can't show notifications from websites.",
    denied: 'Notifications are blocked for PetSync. Turn them on in your phone settings, then come back here.',
    waiting: "Notifications aren't set up yet. Once the household owner finishes setup on GitHub, a button appears here within a few minutes.",
    off: 'Get a heads-up about 5 minutes before each task, and a reminder if it is still not logged an hour after.',
    on: "On for this phone. You'll get a heads-up about 5 minutes before each task, and a reminder if nobody has logged it an hour after."
  }[N.state] || 'Checking…';
  return `<div class="card"><p>${msg}</p>${N.state === 'off' ? btn('pushon', 'Turn on notifications', 'first') : ''}${N.state === 'on' ? btn('pushtest', 'Test on this phone', 'first') + btn('pushoff', 'Turn off on this phone', 'soft') : ''}${role() === 'owner' && !isDemo ? btn('pushall', 'Send a test to everyone', N.state === 'on' ? 'soft' : 'first') + '<p class="note" style="margin-top:8px">Goes to every phone that has notifications turned on, usually within 5 to 10 minutes.</p>' : ''}</div>`;
}
const face = m => m?.photo ? `<img class="avatar" src="${esc(m.photo)}" alt="">` : `<span class="ic num" aria-hidden="true">${esc((m?.name || '?')[0].toUpperCase())}</span>`;
const schedText = s => { const at = () => ` at ${s.times.map(hmText).join(' and ')}`, nth = d => d + (d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th');
  return s.mode === 'anytime' ? 'whenever it happens' : s.mode === 'hours' ? `every ${s.n} hours` : s.mode === 'everyDays' ? (s.n === 2 ? 'every other day' : `every ${s.n} days`) + at() : s.mode === 'weeks' ? `${s.n === 1 ? 'every' : `every ${s.n} weeks on`} ${WEEK[s.day]}${at()}` : s.mode === 'monthly' ? `every month on the ${nth(s.date)}${at()}` : s.days.length === 7 ? 'every day' + at() : s.days.length === 6 ? `every day except ${WEEK[[0, 1, 2, 3, 4, 5, 6].find(d => !s.days.includes(d))]}` + at() : s.days.length === 5 && !s.days.includes(0) && !s.days.includes(6) ? 'weekdays' + at() : s.days.length === 2 && s.days.includes(0) && s.days.includes(6) ? 'weekends' + at() : 'every ' + s.days.map(d => WEEK[d].slice(0, 3)).join(', ') + at(); };
function chart(w) {
  if (!w.length) return '<p class="note">Add the first weight to start a chart.</p>'; const l = w.slice(-12), last = l.at(-1);
  if (l.length < 2) return `<p><b class="num" style="font-size:28px">${esc(last.value)} ${esc(last.unit)}</b> on ${dateText(last.date, { month: 'short', day: 'numeric' })}</p>`;
  const kg = x => x.unit === 'lb' ? x.value * .45359237 : +x.value, v = l.map(kg), lo = Math.min(...v), hi = Math.max(...v), a = L.dayNum(l[0].date), b = L.dayNum(last.date), X = i => 14 + (b > a ? (L.dayNum(l[i].date) - a) / (b - a) : i / (l.length - 1)) * 292, Y = i => 98 - (hi > lo ? (v[i] - lo) / (hi - lo) : .5) * 58;
  return `<svg viewBox="0 0 320 130" style="width:100%" role="img" aria-label="Weight from ${l[0].value} ${l[0].unit} to ${last.value} ${last.unit}"><path d="M${l.map((_, i) => `${X(i)} ${Y(i)}`).join('L')}" fill="none" stroke="var(--main)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${l.map((_, i) => `<circle cx="${X(i)}" cy="${Y(i)}" r="${i === l.length - 1 ? 6 : 3.5}" fill="var(--main)"/>`).join('')}<text x="306" y="${Y(l.length - 1) - 13}" text-anchor="end" font-size="16" font-weight="700" fill="var(--ink)">${esc(last.value)} ${esc(last.unit)}</text><text x="14" y="125" font-size="13" fill="var(--quiet)">${dateText(l[0].date, { month: 'short', day: 'numeric' })}</text><text x="306" y="125" text-anchor="end" font-size="13" fill="var(--quiet)">${dateText(last.date, { month: 'short', day: 'numeric' })}</text></svg>`;
}
const start = { // Screens before the dashboard
  auth: () => `<div class="start"><h1>${S.authMode === 'up' ? 'Create your account' : 'Welcome to PetSync'}</h1><p>${ls.get('tap') ? 'Sign in once and this phone is remembered. Your tap will be logged as soon as you\'re in.' : 'Sign in once and this phone is remembered.'}</p>${isDemo ? '' : btn('google', 'Continue with Google', 'first')}${S.authMode === 'up' || isDemo ? field('name', 'Your name', '', 'autocomplete="name" maxlength="40"') : ''}${isDemo ? '' : `<label class="f">Email<input id="email" type="email" autocomplete="email"></label><label class="f">Password<input id="pw" type="password" autocomplete="${S.authMode === 'up' ? 'new-password' : 'current-password'}"></label>`}${btn('auth', isDemo ? 'Start the demo' : S.authMode === 'up' ? 'Create account' : 'Sign in', isDemo ? 'first' : '')}${isDemo ? '' : btn('authmode', S.authMode === 'up' ? 'I already have an account' : 'Create an account with email', 'line') + (S.authMode === 'in' ? btn('forgot', 'Forgot password', 'line') : '')}</div>`,
  found: () => `<div class="start"><h1>Set up your household</h1><p>Start a new one, or join someone who already has.</p>${field('myname', 'Your name', S.user.name || S.typedName || '', 'maxlength="40"')}${ls.get('join') ? '' : field('hname', 'Household name', '', 'maxlength="60" placeholder="Our home"') + btn('create', 'Create household', 'first')}${field('code', 'Invitation code', ls.get('join') || '', 'autocapitalize="characters"')}${btn('join', 'Join household', ls.get('join') ? 'first' : 'soft')}${ls.get('join') ? btn('nojoin', 'Start a new household instead', 'soft') : ''}${btn('signout', 'Use a different account', 'line')}</div>`,
  lost: () => `<div class="start"><h1>You no longer have access</h1><p>You were removed from this household, or your pet sitter access ended.</p>${btn('forget', 'Continue', 'first')}</div>`,
  pet: () => `<div class="start">${dots(1)}<h1>Who are we looking after?</h1>${field('pname', 'Pet name', '', 'maxlength="40"')}${select('species', 'Species', ['Dog', 'Cat', 'Rabbit', 'Bird', 'Other'].map(x => [x, x]), 'Dog')}${btn('firstpet', 'Continue', 'first')}</div>`,
  plan: () => { const p = S.pets[0]; return `<div class="start">${dots(2)}<h1>What does ${esc(p.name)} need?</h1><p>Pick what you want tracked. You can change times and add more later.</p><div class="list" style="margin-top:18px">${L.starter(p.species, today()).map((t, i) => `<div class="pick"><input type="checkbox" id="pl${i}" ${t.on ? 'checked' : ''}><label for="pl${i}" style="flex:1">${esc(t.name)}<br><small>${t.sched.mode === 'anytime' ? 'Log it whenever it happens' : t.sched.mode === 'everyDays' ? 'Every week' : t.sched.times.length > 1 ? 'Twice a day' : 'Every day'}</small></label><span style="flex:none;display:grid;gap:4px">${t.sched.times?.map((h, j) => `<input type="time" id="pl${i}t${j}" value="${h}" aria-label="${esc(t.name)} time ${j + 1}" style="min-height:40px;border:1.5px solid var(--line);border-radius:12px;background:var(--bg);padding:0 8px">`).join('') || ''}</span></div>`).join('')}</div>${btn('saveplan', 'Save the plan', 'first')}</div>`; },
  tag: () => `<div class="start">${dots(3)}<h1>Connect your first tag</h1><p>One tag can cover everything. PetSync works out what you did from the time, whose turn it is and what's already done.</p>${btn('firsttag', 'Set up one tag for everything', 'first')}${btn('onbdone', 'Skip for now', 'soft')}</div>`,
  invite: () => `<div class="start">${dots(4)}<h1>Invite your household</h1><p>Each person signs in once on their own phone. After that, their taps are logged under their name.</p>${btn('invite', 'Create an invitation', 'first')}${btn('onbdone', 'Go to the dashboard', 'soft')}</div>`
};
const dots = n => `<div class="dots" role="img" aria-label="Step ${n} of 4">${[1, 2, 3, 4].map(k => `<i class="${k <= n ? 'on' : ''}"></i>`).join('')}</div>`;
function screen() {
  if (S.user === undefined) return 'wait'; if (!S.user) return 'auth'; if (S.lost) return 'lost'; if (S.meDoc === undefined) return 'wait'; if (!S.hid) return 'found';
  if (!ready() && !(S.house && S.members.length && me())) return 'wait';
  if (!me()) return 'wait'; if (admin() && S.loaded.pets && !S.pets.length) return 'pet'; if (admin() && S.pets.length && S.onb && start[S.onb]) return S.onb; return S.tab;
}
let pendingRender = false, refreshing = false;
function render(force) {
  const k = screen(), bare = !V[k];
  // Never redraw a screen while someone is choosing from a dropdown, a date or typing: it would close or reopen the control.
  const ae = document.activeElement;
  if (!force && !bare && viewKey === k && $('view').contains(ae) && ae.matches('select,input,textarea')) { pendingRender = true; return; }
  pendingRender = false; $('app').classList.toggle('bare', bare); $('nav').hidden = bare; $('fab').hidden = bare || !['home', 'activity'].includes(k); $('demo').hidden = !isDemo;
  const off = !navigator.onLine && !isDemo; $('off').hidden = bare || !(off || (S.stale && ready() && !refreshing && !waking)); $('off').innerHTML = ic('off') + `<span>${off ? 'Offline. This may be out of date.' : 'Reconnecting. This may be out of date.'}</span>`;
  if (bare && viewKey === k + S.authMode) return; // don't wipe a form while someone types
  const v = $('view'), same = viewKey === k, strips = same ? [...v.querySelectorAll('.chips')].map(x => x.scrollLeft) : [], top = same ? v.scrollTop : 0, f = document.activeElement?.id; viewKey = bare ? k + S.authMode : k;
  v.innerHTML = k === 'wait' ? '<div class="sk" style="margin-top:80px"></div><div class="sk"></div><div class="sk"></div>' : (V[k] || start[k])(); v.scrollTop = top;
  // Rows that scroll sideways stay where they were. A chosen day further along is brought into view.
  v.querySelectorAll('.chips').forEach((x, i) => { if (strips[i]) x.scrollLeft = strips[i]; else if (!same) { const p = x.querySelector('[aria-pressed=true]'); if (p && p.offsetLeft + p.offsetWidth > x.offsetLeft + x.clientWidth) x.scrollLeft = p.offsetLeft - x.offsetLeft - 80; } });
  const nf = f && v.contains($(f)) ? $(f) : null; if (nf && nf.matches('textarea,input:not([type=date]):not([type=time]):not([type=checkbox]):not([type=file])')) nf.focus({ preventScroll: true });
  $('nav').innerHTML = [['home', 'Home', 'home'], ['schedule', 'Schedule', 'cal'], ['activity', 'Activity', 'list'], ['pets', 'Pets', 'paw'], ['settings', 'Settings', 'gear']].map(([a, n, i]) => `<button type="button" data-a="tab:${a}" ${S.tab === a ? 'aria-current="page"' : ''}>${ic(i)}${n}</button>`).join('');
  bar(); const a = $('arc'); if (a) requestAnimationFrame(() => requestAnimationFrame(() => { a.style.strokeDashoffset = a.dataset.to; lastPct = +a.dataset.p; }));
}
function theme() { const t = ls.get('theme'); t && t !== 'auto' ? document.documentElement.dataset.theme = t : delete document.documentElement.dataset.theme; }

// ---- Forms ----
const val = id => $(id)?.value.trim() ?? '', need = (id, m) => { if (val(id)) return true; $(id)?.focus(); toast(m); return false; };
// Friendly choices on top, stored as a few simple schedule kinds underneath.
const HOW = [['daily', 'Every day'], ['everyOther', 'Every other day'], ['days', 'On certain days of the week'], ['weekly', 'Once a week'], ['fewWeeks', 'Every few weeks'], ['monthly', 'Once a month'], ['fewDays', 'Every few days'], ['hours', 'Every few hours'], ['anytime', 'Whenever it happens']];
const howOf = s => s.mode === 'times' ? (s.days.length === 7 ? 'daily' : 'days') : s.mode === 'everyDays' ? (s.n === 2 ? 'everyOther' : 'fewDays') : s.mode === 'weeks' ? (s.n === 1 ? 'weekly' : 'fewWeeks') : s.mode;
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function taskForm(t) {
  const s = t.sched, D = ['S', 'M', 'T', 'W', 'T', 'F', 'S'], a = t.assign || { mode: 'anyone', ids: [] }, wd = s.day ?? L.weekday(today());
  form = t; show(`<h2>${t.id ? 'Edit task' : 'New task'}</h2>${select('ttype', 'What is it?', Object.entries(L.TYPES).map(([k, v]) => [k, v.name]), t.type)}${field('tname', 'Name', t.name, 'maxlength="50"')}${S.pets.length > 1 ? select('tpet', 'Pet', S.pets.map(p => [p.id, p.name]), t.petId) : ''}${select('tmode', 'How often?', HOW, howOf(s))}
<div data-for="days"><p class="f">Which days?</p><div class="days">${D.map((d, i) => `<label><input type="checkbox" id="d${i}" aria-label="${WEEK[i]}" ${(s.mode === 'times' ? s.days : [1, 2, 3, 4, 5]).includes(i) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div></div>
<div data-for="fewDays fewWeeks hours"><label class="f"><span id="tnlabel">Every how many?</span><input id="tn" type="number" min="2" max="365" inputmode="numeric" value="${s.mode === 'hours' ? s.n : s.mode === 'weeks' ? Math.max(2, s.n) : s.mode === 'everyDays' && s.n > 2 ? s.n : s.mode === 'hours' ? 8 : 3}"></label></div>
<div data-for="weekly fewWeeks">${select('twday', 'On which day?', WEEK.map((w, i) => [i, w]), wd)}</div>
<div data-for="monthly">${field('tdate', 'On which date? (1 to 31)', s.date || +today().slice(8), 'type="number" min="1" max="31" inputmode="numeric"')}<p class="note" style="margin-top:6px">In a shorter month it happens on the last day.</p></div>
<div data-for="daily everyOther days weekly fewWeeks monthly fewDays">${field('ttimes', 'At what time? Add more with commas', (s.times || ['08:00']).map(hmField).join(', '), 'placeholder="8:00 AM, 6:00 PM"')}</div>
<div data-for="everyOther fewDays fewWeeks"><label class="f">Starting from<input id="tstart" type="date" value="${s.start || today()}"></label></div>
<div data-for="hours"><label class="f">First one today at<input id="tanchor" type="time" value="${s.anchor ? hm24(s.anchor) : '08:00'}"></label></div>
<p class="note" id="tsum" style="margin-top:10px"></p>
${field('tamount', 'Usual amount, dose or length', t.amount, 'maxlength="60" placeholder="1 cup"')}${area('tnote', 'Instructions', t.note)}${select('tassign', 'Whose job?', [['anyone', 'Anyone'], ['turns', 'Take turns each day'], ...S.members.filter(m => m.role !== 'sitter' || !m.accessUntil || m.accessUntil > now()).map(m => ['p:' + m.id, m.name])], a.mode === 'person' ? 'p:' + a.ids[0] : a.mode)}<div id="turnbox" hidden><p class="f">Who takes turns?</p><div class="list" style="margin-top:8px">${S.members.filter(m => !(m.accessUntil && m.accessUntil < now())).map(m => `<label class="pick"><input type="checkbox" class="tp" value="${m.id}" ${(a.mode === 'turns' && a.chosen ? a.ids.includes(m.id) : m.role !== 'sitter') ? 'checked' : ''}><span>${esc(m.name)}${m.role === 'sitter' ? '<br><small>Pet sitter</small>' : ''}</span></label>`).join('')}</div><p class="note" id="turnsum" style="margin-top:8px"></p></div><p class="note" style="margin-top:8px">Whoever taps is the person recorded, even if it was someone else's turn.</p>${btn('savetask', 'Save task', 'first')}${btn('close', 'Cancel', 'soft')}${t.id ? hold('deltask:' + t.id, 'Hold to remove this task') : ''}`); modes();
}
// Reads the form into a schedule, or returns an error message.
function readSched() {
  const h = val('tmode'), n = Math.round(+val('tn')), times = parseTimes(val('ttimes')), start = val('tstart') || today();
  if (h === 'anytime') return { mode: 'anytime' };
  if (h === 'hours') { if (!(n >= 1 && n <= 24)) return 'Enter a number of hours from 1 to 24.'; const o = form.sched; if (o.mode === 'hours' && o.n === n && hm24(o.anchor) === val('tanchor')) return o; /* A changed schedule numbers its slots from a fresh base, so they never match old entries. */ return { mode: 'hours', n, anchor: L.toMs(today(), val('tanchor') || '08:00', tz()), base: Math.floor(now() / 1000) }; }
  if (!times) return 'Write times like 8:00 AM, 6:00 PM.';
  if (h === 'daily') return { mode: 'times', times, days: [0, 1, 2, 3, 4, 5, 6] };
  if (h === 'days') { const days = [0, 1, 2, 3, 4, 5, 6].filter(i => $('d' + i).checked); return days.length ? { mode: 'times', times, days } : 'Pick at least one day.'; }
  if (h === 'everyOther') return { mode: 'everyDays', n: 2, start, times };
  if (h === 'fewDays') return n >= 2 && n <= 365 ? { mode: 'everyDays', n, start, times } : 'Enter a number of days from 2 to 365.';
  if (h === 'weekly' || h === 'fewWeeks') { const k = h === 'weekly' ? 1 : n; return k >= 1 && k <= 52 ? { mode: 'weeks', n: k, day: +val('twday'), start, times } : 'Enter a number of weeks from 2 to 52.'; }
  if (h === 'monthly') { const d = Math.round(+val('tdate')); return d >= 1 && d <= 31 ? { mode: 'monthly', date: d, times } : 'Enter a date from 1 to 31.'; }
  return 'Choose how often.';
}
let form = null;
const hm24 = ms => { const m = L.minuteOfDay(ms, tz()); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const modes = () => { const m = $('tmode')?.value; if (!m) return; for (const e of document.querySelectorAll('[data-for]')) e.hidden = !e.dataset.for.split(' ').includes(m);
  turns(); if ($('tnlabel')) $('tnlabel').textContent = { fewDays: 'Every how many days?', fewWeeks: 'Every how many weeks?', hours: 'Every how many hours?' }[m] || 'Every how many?';
  const x = readSched(), sum = $('tsum'); if (sum) { sum.textContent = typeof x === 'string' ? '' : `Repeats ${schedText(x)}.${x.mode === 'anytime' ? '' : ` Next: ${nextText(x)}.`}`; } };
// Everyone ticked means "whoever lives here", so someone who joins later is included too.
function readTurns() {
  const ids = [...document.querySelectorAll('.tp:checked')].map(x => x.value).sort(), all = L.turnIds({}, S.members, now());
  return ids.join() === all.join() ? { mode: 'turns', ids } : { mode: 'turns', ids, chosen: true };
}
function turns() {
  const box = $('turnbox'); if (!box) return; box.hidden = val('tassign') !== 'turns'; if (box.hidden) return;
  const assign = readTurns(), sched = readSched(), t = { id: 'preview', sched, assign, createdAt: now() }; let out = [];
  if (!assign.ids.length) { $('turnsum').textContent = 'Choose at least one person.'; return; }
  if (typeof sched !== 'string' && sched.mode !== 'anytime') for (let i = 0; i < 380 && out.length < 3; i++) { const d = L.addDays(today(), i); if (L.slotsFor(t, d, tz()).length) out.push(`${who(L.assignee(t, d, S.members, now()))} ${dayWord(d)}`); }
  $('turnsum').textContent = `${out.length ? `${out.join(', then ')}. ` : ''}${assign.chosen ? 'Only these people get its reminders.' : 'Everyone gets its reminders, and new members join in.'}`;
}
const nextText = sch => { const n = L.nextSlot([{ id: 'preview', sched: sch, createdAt: now() }], now(), tz(), new Map()); return n ? `${dayWord(n.day)} at ${time(n.due)}` : 'none in the next year'; };
// The time as this phone writes it, or 24-hour when the form couldn't read that back.
const hmField = hm => { const x = hmText(hm); return parseTimes(x)?.[0] === hm ? x : hm; };
function parseTimes(s) { const out = []; for (const x of s.split(',').map(y => y.trim()).filter(Boolean)) { const m = x.match(/^(\d{1,2})(?:\s*[:h]\s*(\d{2})|\s*h)?\s*([ap])?\.?m?\.?$/i); if (!m) return null; let h = +m[1]; const mi = +(m[2] || 0), p = m[3]?.toLowerCase(); if (p && (h < 1 || h > 12)) return null; if (p) h = h % 12 + (p === 'p' ? 12 : 0); if (h > 23 || mi > 59) return null; out.push(`${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`); } return out.length ? [...new Set(out)].sort() : null; }
const link = id => `${location.origin}${location.pathname}#/t/${id}`;
const qr = u => { const q = qrcode(0, 'M'); q.addData(u); q.make(); return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); };
// Setup steps for a tag, one tab per kind of phone. Opens on the kind this phone is.
const h3 = t => `<h3 style="margin-top:22px;font-size:19px">${t}</h3>`, steps = a => `<ol class="steps">${a.map(x => `<li>${x}</li>`).join('')}</ol>`;
const PHONES = {
  ios: ['iPhone', () => h3('Your wristband') + steps(['Copy the link above.', 'Open Shortcuts, tap Automation, then New Automation.', 'Choose NFC, tap Scan and hold the wristband to the top of the phone.', 'Choose Run Immediately, then Next.', 'Add the Open URLs action and paste the link.']) + '<p class="note">Nothing on the wristband changes. Every person does this once on their own iPhone.</p>'
    + h3('A blank NFC sticker') + steps(['Copy the link above.', 'Get a free NFC writing app from the App Store, such as NFC Tools.', 'In the app, choose to write a web link (URL) and paste the link.', 'Hold the top of the iPhone to the sticker until it says it worked.', 'To use it, hold the top of the iPhone to the sticker and tap the notification.'])],
  android: ['Android', () => h3('A blank NFC sticker') + steps(['Copy the link above.', 'Turn on NFC in the phone\'s Settings. Searching Settings for “NFC” finds it.', 'Get a free NFC writing app from the Play Store, such as NFC Tools.', 'In the app, choose to write a web link (URL) and paste the link.', 'Hold the back of the phone to the sticker until it says it worked.', 'To use it, unlock the phone and hold its back to the sticker.']) + '<p class="note">You only write the sticker once. Everyone in the household can tap the same one, on Android or iPhone.</p>'
    + h3('Your wristband') + '<p style="margin-top:10px">Android has no built-in way to link a wristband you already own, so use a sticker or the QR code below. A phone without NFC can use the QR code too.</p>']
};
const phoneTab = () => S.phoneTab || (/Android/.test(navigator.userAgent) ? 'android' : 'ios');
const tagSteps = () => `<div class="phones" role="group" aria-label="Which phone are you setting up?">${Object.entries(PHONES).map(([k, [n]]) => `<button type="button" data-a="phone:${k}" aria-label="${n}" title="${n}" aria-pressed="${k === phoneTab()}">${LOGOS[k]}</button>`).join('')}</div>${Object.entries(PHONES).map(([k, [, body]]) => `<div data-phone="${k}" ${k === phoneTab() ? '' : 'hidden'}>${body()}</div>`).join('')}`;
function tagSheet(t) {
  show(`<h2>${esc(t.name)}</h2><p>${esc(t.taskIds.map(i => S.tasks.find(x => x.id === i && x.active !== false)?.name).filter(Boolean).join(', '))}</p><div class="url"><code>${esc(link(t.id))}</code><button type="button" data-a="copy:${esc(link(t.id))}">Copy</button></div>${btn('test:' + t.id, 'Try it: tap this tag now', 'first')}${tagSteps()}<h3 style="margin-top:22px;font-size:19px">A QR code</h3><div id="qr">${qr(link(t.id))}</div>${btn('printqr:' + t.id, 'Print', 'soft')}${btn('saveqr:' + t.id, 'Download', 'soft')}${admin() ? btn('tagform:' + t.id, 'Change what it covers', 'soft') + hold('deltag:' + t.id, 'Hold to turn off this tag') : ''}${btn('close', 'Close', 'soft')}`);
}
function download(name, text, mime) { if (window.top !== window) return toast('This works once PetSync is on its own web address.'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
function printOut(html) { if (window.top !== window) return toast('This works once PetSync is on its own web address.'); $('print').innerHTML = html; window.print(); }
async function switchTo(hid) { await db.write([['set', `users/${S.user.uid}`, { hid, hids: S.meDoc.hids, name: S.meDoc.name }]]); }
async function changeEntry(id, fn, kind) {
  const ev = randomId(20), hid = S.hid; let prev, entry, act; await db.tx(async x => { const p = H('completions/' + id), c = await x.get(p); if (c?.status !== 'done') throw new Error('Someone has already changed this entry.'); const u = fn(c); x.update(p, { ...u, eventId: ev }); prev = c; entry = { ...c, ...u, eventId: ev, id };
    x.set(H('activity/' + ev), act = { slotId: id, kind, taskId: c.taskId, petId: c.petId, type: c.type, taskName: c.taskName, petName: c.petName, day: c.day, by: S.user.uid, byName: me().name, amount: u.amount ?? '', note: kind === 'edit' ? `was: ${[c.amount, c.note].filter(Boolean).join(', ') || 'empty'}${u.note ? '; now: ' + u.note : ''}` : `originally by ${who(c.by)} at ${time(when(c))}`, reason: '', clientAt: null, at: SERVER }); });
  showSaved(hid, prev, entry, { ...act, id: ev });
}

// ---- Everything a button can do ----
const A = {
  noop() {}, reload() { if (refreshing) return; $('view').scrollTop = 0; running.delete('reload'); refresh(); }, close: hide, tab(t) { if (S.tab === t) { $('view').scrollTo({ top: 0, behavior: 'smooth' }); return; } S.tab = t; render(); const v = $('view'); v.scrollTop = 0; v.classList.remove('tabin'); void v.offsetWidth; v.classList.add('tabin'); bar(); }, pet(p) { S.pet = p; render(); }, day(d) { S.day = d; render(); }, gotoday() { S.day = null; render(); document.querySelector('#view .chips').scrollTo({ left: 0, behavior: 'smooth' }); }, filt(f) { S.filt = f; render(); },
  async google() { try { await db.google(); } catch (e) { toast(memo(e)); } }, authmode() { S.authMode = S.authMode === 'in' ? 'up' : 'in'; render(); },
  async auth() { if ((isDemo || S.authMode === 'up') && !need('name', 'Enter your name.')) return; if (!isDemo && (!need('email', 'Enter your email.') || !need('pw', 'Enter your password.'))) return; if (S.authMode === 'up') S.typedName = val('name'); try { isDemo ? await db.signUp(val('name')) : S.authMode === 'up' ? await db.signUp(val('name'), val('email'), $('pw').value) : await db.signIn(val('email'), $('pw').value); } catch (e) { toast(memo(e)); } },
  async forgot() { if (need('email', 'Enter your email first.')) attempt(() => db.reset(val('email')), 'If that account exists, a reset email is on its way.'); },
  async signout() { hide(); await dropPush(); S.typedName = ''; stop(); S.hid = null; await db.signOut(); },
  async create() { if (!need('myname', 'Enter your name.') || !need('hname', 'Name your household.')) return; const hid = randomId(20), u = S.user.uid, name = val('myname'); S.onb = 'plan'; ls.set('onb', 'plan'); await attempt(async () => { /* The household must exist on the server before this phone starts following it. */ await db.write([['set', `households/${hid}`, { name: val('hname'), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, ownerId: u, createdAt: SERVER }], ['set', `households/${hid}/members/${u}`, { name, photo: '', role: 'owner', accessUntil: null, joinedAt: SERVER }]]); await db.write([['set', `users/${u}`, { name, hid, hids: [...(S.meDoc?.hids || []), hid] }]]); }); },
  nojoin() { ls.set('join', null); viewKey = ''; render(); },
  async join() {
    let joined;
    if (!need('code', 'Enter your invitation code.') || ($('myname') && !need('myname', 'Enter your name.'))) return; const code = val('code').toUpperCase().replace(/[^A-Z0-9]/g, ''), u = S.user.uid, name = val('myname') || S.meDoc?.name || S.user.name;
    const ok = await attempt(() => db.tx(async x => { const i = await x.get(`invites/${code}`); if (!i || i.usesLeft < 1 || i.expiresAt < now()) throw new Error('That code has expired or was already used. Ask for a new one.'); if (S.meDoc?.hids?.includes(i.hid) && !(S.lost && S.hid === i.hid)) throw new Error("You're already in that household.");
      x.set(`households/${i.hid}/members/${u}`, { name, photo: '', role: i.role, accessUntil: i.accessUntil ? at(i.accessUntil) : null, inviteCode: code, joinedAt: SERVER }); x.update(`invites/${code}`, { usesLeft: i.usesLeft - 1 }); x.set(`users/${u}`, { name, hid: i.hid, hids: [...(S.meDoc?.hids || []).filter(h => h !== i.hid), i.hid] }); joined = i.hid; })); if (ok) { if (S.lost) { S.lost = false; follow(joined); } ls.set('join', null); S.onb = ''; ls.set('onb', null); hide(); }
  },
  joinform() { show(`<h2>Join another household</h2>${field('code', 'Invitation code')}${btn('join', 'Join household', 'first')}${btn('close', 'Cancel', 'soft')}`); },
  async forget() { const kept = S.queue.filter(q => !mine(q)), n = S.queue.length - kept.length; if (n) { S.queue = kept; ls.set('queue', JSON.stringify(kept)); toast(`${n} entr${n === 1 ? 'y' : 'ies'} saved on this phone couldn't be shared.`); } S.lost = false; const hids = (S.meDoc?.hids || []).filter(h => h !== S.hid); S.hid = null; await db.write([['set', `users/${S.user.uid}`, { name: S.meDoc?.name || '', hid: hids[0] || '', hids }]]); }, switch: h => attempt(() => switchTo(h)),
  async firstpet() { if (need('pname', "Enter your pet's name.")) { S.onb = 'plan'; ls.set('onb', 'plan'); await attempt(() => db.write([['set', H('pets/' + randomId(20)), { ...blankPet, name: val('pname'), species: val('species'), createdAt: now() }]])); } },
  async saveplan() { const p = S.pets[0], ops = []; L.starter(p.species, today()).forEach((t, i) => { if ($('pl' + i).checked) { const s = { ...t.sched }; if (s.times) s.times = s.times.map((h, j) => $(`pl${i}t${j}`).value || h); ops.push(['set', H('tasks/' + randomId(20)), { ...blankTask, type: t.type, name: t.name, petId: p.id, sched: s, createdAt: now() }]); } }); if (!ops.length) return toast('Pick at least one thing to track.'); if (await attempt(() => db.write(ops))) { S.onb = 'tag'; ls.set('onb', 'tag'); render(); } },
  async firsttag() { const id = randomId(22), p = S.pets[0]; if (await attempt(() => db.write([['set', H('tags/' + id), { name: `${p.name}'s wristband`, taskIds: S.tasks.map(t => t.id), ask: false, createdAt: now() }]]))) { S.onb = 'invite'; ls.set('onb', 'invite'); render(); tagSheet({ id, name: `${p.name}'s wristband`, taskIds: S.tasks.map(t => t.id) }); } },
  onbdone() { S.onb = S.onb === 'tag' ? 'invite' : ''; ls.set('onb', S.onb || null); render(); },
  slot(id) { const s = slots().find(x => x.id === id) || L.agenda(S.tasks, S.day || today(), tz(), S.done).find(x => x.id === id); S.lastTag = null; if (s) openSlot(s); },
  logged(id) { const c = S.done.get(id); S.lastTag = null; if (c?.status === 'done') { form = c.id; already(c, { edit: true }); } },
  any(id) { S.lastTag = null; openSlot(anySlot(S.tasks.find(t => t.id === id))); },
  pickc(k) { const s = choices[k]; s.task.type === 'med' ? openSlot(s) : log(s); },
  async pickall() { let n = 0; for (const s of Object.values(choices)) if (s.due !== null && s.task.type !== 'med') { if (!navigator.onLine && !isDemo) { await log(s); n++; continue; } try { await record(s); n++; } catch (e) { if (e.code !== 'already') return toast(memo(e)); } } hide(); toast(`${n} logged as ${me().name}.`); },
  doSlot() { const med = pendingSlot.task.type === 'med'; if (med && !$('sure')?.checked) return; if (med && !need('amount', 'Enter the dose you gave.')) return; log(pendingSlot, { amount: val('amount'), note: val('note'), confirmed: med }); },
  async undoLast() { if (await attempt(() => changeEntry(after.id, () => ({ status: 'undone' }), 'undo'), 'Undone. The history keeps a record.')) hide(); },
  other() { choose(others.slots || [], others.any); },
  async wrong() { const t = S.lastTag; if (await attempt(() => changeEntry(after.id, () => ({ status: 'undone' }), 'undo'))) { const ts = S.tasks.filter(x => t.taskIds.includes(x.id) && x.active !== false); choose(L.agenda(ts, today(), tz(), S.done, now()).filter(s => !isDone(s.id) && s.id !== after.id), ts.filter(x => x.sched.mode === 'anytime')); } },
  extra(id) { const t = S.tasks.find(x => x.id === id), med = t.type === 'med'; pendingSlot = { task: t }; show(`<span class="ic big p">${ic(type(t.type).icon)}</span><h2>${med ? 'Record a dose already given' : t.type === 'feed' ? 'Record an additional feeding' : 'Record it again'}</h2><p>${med ? 'Use this only to write down a dose that was really given. PetSync never recommends another dose.' : esc(nextFeedText(t.petId))}</p>${select('why', 'Reason', [['', 'Choose a reason'], ...(med ? ['Vet instructions', 'Given outside the schedule'] : t.type === 'feed' ? ['First portion was too small', 'Food was spilled', 'Vet instructions', 'Other'] : ['Needed doing again', 'Other']).map(x => [x, x])], '')}${field('amount', med ? 'Dose given' : 'Amount', t.amount)}<label class="check"><input type="checkbox" id="xs">${med ? 'This dose was given, and I understand one is already recorded' : "I know it's already been done"}</label>${med ? hold('doextra', 'Hold to record', 'id="xgo" disabled') : btn('doextra', 'Record it', 'first', 'id="xgo" disabled')}${btn('close', 'Cancel', 'soft')}`); },
  doextra() { const t = pendingSlot.task; if (!val('why') || !$('xs').checked || (t.type === 'med' && !need('amount', 'Enter the dose.'))) return; if (!navigator.onLine && !isDemo) return toast('Connect first, then record it.'); S.lastTag = null; log({ id: `${t.id}_${today()}_x${randomId(8, 'abcdefghjkmnpqrstuvwxyz23456789')}`, task: t, day: today(), due: null }, { reason: val('why'), amount: val('amount'), confirmed: t.type === 'med' }); },
  history(t) { hide(); const d = S.date; Object.assign(S, { filt: t, person: 'all', date: '' }); if (d && actUnsub) followActivity(); S.tab === 'activity' ? render(true) : A.tab('activity'); },
  morefilters() { S.moreFilters = true; render(); }, clearfilters() { Object.assign(S, { filt: 'all', person: 'all', date: '', pet: 'all', moreFilters: false }); followActivity(); render(); }, toggleundone() { S.showUndone = !S.showUndone; render(); }, older() { S.actLimit += 60; followActivity(); },
  async entry(id) { const e = S.activity.find(x => x.id === id); let c = S.done.get(e.slotId); try { c ||= await db.get(H('completions/' + e.slotId)); } catch { /* show what we have */ } const newest = S.activity.find(x => x.slotId === e.slotId && ['done', 'extra'].includes(x.kind)); /* An older, undone entry must never offer to undo the one that replaced it. */ const can = newest?.id === e.id && c?.by === e.by && canUndo(c); form = e.slotId;
    show(`<h2>${esc(e.taskName)}</h2>${facts([['Pet', e.petName], ['Person', who(e.by)], ['Time', `${dayWord(e.day)} ${time(when(e))}`], ...(e.reason ? [['Reason', e.reason]] : []), ...(can ? [] : [['Detail', [e.amount, e.note].filter(Boolean).join(', ') || 'None']])])}${can ? field('amount', 'Amount, dose or length', c.amount) + field('note', 'Note', c.note) + btn('fix', 'Save correction', 'first') + undoBtn(e) : ''}${btn('close', 'Close', 'soft')}`); },
  async fix() { const a = val('amount'), n = val('note'); if (await attempt(() => changeEntry(form, () => ({ amount: a, note: n }), 'edit'), 'Corrected. The history shows what changed.')) hide(); },
  async undo() { if (await attempt(() => changeEntry(form, () => ({ status: 'undone' }), 'undo'), 'Undone. The history keeps a record.')) hide(); },
  stats() { const d = [...S.done.values()].filter(c => c.status === 'done' && c.day > L.addDays(today(), -7) && (S.pet === 'all' || c.petId === S.pet)), by = {}, ty = {}; for (const c of d) { by[c.by] = (by[c.by] || 0) + 1; ty[c.type] = (ty[c.type] || 0) + 1; } const bars = o => { const a = Object.entries(o).sort((x, y) => y[1] - x[1]), m = a[0]?.[1] || 1; return a.map(([k, n]) => `<div class="bar"><span>${esc(k)}</span><span><i style="width:${n / m * 100}%"></i></span><b>${n}</b></div>`).join(''); }, onT = d.filter(c => c.due && !c.extra), ok = onT.filter(c => Math.abs(when(c) - c.due) <= 30 * L.MIN).length;
    show(`<h2>Last 7 days</h2>${d.length ? `<p>${d.length} thing${d.length === 1 ? '' : 's'} logged.${onT.length ? ` ${ok} of ${onT.length} scheduled ones were within 30 minutes of their time.` : ''}</p><h3 style="margin-top:22px;font-size:19px">Who did it</h3>${bars(Object.fromEntries(Object.entries(by).map(([k, v]) => [who(k), v])))}<h3 style="margin-top:22px;font-size:19px">What was done</h3>${bars(Object.fromEntries(Object.entries(ty).map(([k, v]) => [type(k).name, v])))}` : '<p>Nothing logged yet.</p>'}${btn('close', 'Close', 'first')}`); },
  // The plus button only logs. Tasks are added on the Schedule page.
  quick() {
    S.lastTag = null; const list = slots().filter(s => !isDone(s.id) && !isQueued(s.id)), more = tasksShown().filter(t => t.type !== 'med' || t.sched.mode === 'anytime' || admin()), many = S.pets.length > 1, h = t => `<h3 style="margin:22px 0 10px;font-size:19px">${t}</h3>`;
    const extra = t => { const l = lastOf(c => c.taskId === t.id); return `<button type="button" class="task" data-a="${t.type === 'med' && t.sched.mode !== 'anytime' ? 'extra' : 'add'}:${t.id}"><span class="ic">${ic(type(t.type).icon)}</span><span class="g"><b>${t.sched.mode === 'anytime' ? '' : 'Additional '}${esc(t.sched.mode === 'anytime' ? t.name : t.name.toLowerCase())}</b><small>${many ? esc(petName(t.petId)) + ', ' : ''}${l ? `last: ${dayWord(l.day)} ${time(when(l))}` : 'not logged this week'}</small></span></button>`; };
    show(`<h2>Log something</h2>${more.length || list.length ? `<p>Saved as ${esc(me().name)}, right now.</p>` : `<p>There's nothing to log yet.${admin() ? ' Add tasks on the Schedule page.' : ''}</p>`}${list.length ? h("On today's schedule") + `<div class="list">${list.map(s => row(s, 'now:' + s.id)).join('')}</div>` : ''}${more.length ? h(list.length ? 'Something additional' : 'Everything scheduled is done. Add another?') + `<div class="list">${more.map(extra).join('')}</div>` : ''}${btn('close', 'Cancel', 'soft')}`);
  },
  now(id) {
    const s = slots().find(x => x.id === id); if (!s) return hide(); if (s.task.type === 'med' || isDone(id)) return openSlot(s);
    // Just done, and this one isn't due yet: check before counting it.
    const l = lastOf(c => c.taskId === s.task.id); if (l && s.due > now() && now() - when(l) < 2 * L.HOUR) return already(l, { later: [s] });
    return log(s);
  },
  add(id) { const t = S.tasks.find(x => x.id === id); if (t) openSlot({ ...anySlot(t), more: t.sched.mode !== 'anytime' }); },
  newtask() { taskForm({ ...blankTask, petId: petOf(S.pet)?.id || S.pets[0]?.id, sched: { mode: 'times', times: ['08:00'], days: [0, 1, 2, 3, 4, 5, 6] } }); }, task(id) { const t = S.tasks.find(x => x.id === id); if (t && admin()) taskForm(t); },
  async savetask() {
    if (!need('tname', 'Name the task.')) return; const s = readSched(); if (typeof s === 'string') return toast(s); if (val('tassign') === 'turns' && !document.querySelector('.tp:checked')) return toast('Choose who takes turns.');
    const a = val('tassign'), assign = a.startsWith('p:') ? { mode: 'person', ids: [a.slice(2)] } : a === 'turns' ? readTurns() : { mode: 'anyone', ids: [] }, id = form.id || randomId(20);
    const t = { type: val('ttype'), name: val('tname'), petId: val('tpet') || form.petId, sched: s, amount: val('tamount'), note: val('tnote'), assign, active: true, createdAt: form.createdAt || now(), ...(form.from ? { from: form.from } : {}), covers: form.id ? L.coversAfterEdit(form, s, today(), tz(), S.done) : {} }; const all = S.tags.length === 1 && !form.id ? S.tags[0] : null;
    if (await attempt(() => db.write([['set', H('tasks/' + id), t], ...(all ? [['update', H('tags/' + all.id), { taskIds: [...all.taskIds, id] }]] : [])]), all ? `Saved, and added to “${all.name}”.` : 'Task saved.')) hide();
  },
  async deltask(id) { if (await attempt(() => db.write([['update', H('tasks/' + id), { active: false }]]), 'Task removed. Its history is kept.')) hide(); },
  async retime(x) { const [id, hm, u] = x.split('|'), t = S.tasks.find(y => y.id === id), sched = { ...t.sched, times: [...new Set(t.sched.times.map(y => y === hm ? u : y))].sort() }; attempt(() => db.write([['update', H('tasks/' + id), { sched, covers: L.coversAfterEdit(t, sched, today(), tz(), S.done) }]]), 'Schedule updated.'); }, skiptip(x) { const [id, hm, u] = x.split('|'); ls.set('tip.' + id + hm, u); render(); },
  petform(id) { const p = petOf(id) || blankPet; form = p; show(`<h2>${p.id ? 'Edit ' + esc(p.name) : 'Add a pet'}</h2>${field('pname', 'Name', p.name, 'maxlength="40"')}<div class="two">${select('species', 'Species', ['Dog', 'Cat', 'Rabbit', 'Bird', 'Other'].map(x => [x, x]), p.species)}${field('breed', 'Breed', p.breed)}</div><label class="f">Birthday<input id="birthday" type="date" max="${today()}" value="${p.birthday}"></label>${area('feeding', 'Feeding instructions', p.feeding)}${area('allergies', 'Allergies', p.allergies)}${area('conditions', 'Medical conditions', p.conditions)}${area('vet', 'Vet name and phone', p.vet)}${area('emergency', 'Emergency contact', p.emergency)}${area('notes', 'Notes', p.notes)}${btn('savepet', 'Save', 'first')}${btn('close', 'Cancel', 'soft')}`); },
  async savepet() { if (!need('pname', 'Enter a name.')) return; const { id, ...old } = form, n = id || randomId(20), p = { ...old, name: val('pname'), createdAt: old.createdAt || now() }; for (const k of ['species', 'breed', 'birthday', 'feeding', 'allergies', 'conditions', 'vet', 'emergency', 'notes']) p[k] = val(k); if (await attempt(() => db.write([['set', H('pets/' + n), p]]), 'Saved.')) { S.pet = S.pets.length > 1 || !id ? n : S.pet; hide(); render(); } },
  health(k) { const p = petOf(S.pet) || S.pets[0]; form = p.id; show(`<h2>${k === 'weight' ? 'Record weight' : 'Add a health record'}</h2>${S.pets.length > 1 ? select('hpet', 'Pet', S.pets.map(x => [x.id, x.name]), p.id) : ''}${k === 'weight' ? `<div class="two">${field('hval', 'Weight', '', 'type="number" step="0.1" min="0" inputmode="decimal"')}${select('hunit', 'Unit', [['lb', 'lb'], ['kg', 'kg']], S.health.filter(x => x.kind === 'weight').at(-1)?.unit || (/^en-US/.test(navigator.language) ? 'lb' : 'kg'))}</div>` : select('hkind', 'Type', [['vaccine', 'Vaccination'], ['visit', 'Vet visit'], ['note', 'Note or symptom']], k) + field('htitle', 'What was it?') + area('hnote', 'Details')}<label class="f">Date<input id="hdate" type="date" value="${today()}"></label>${k === 'weight' ? '' : '<label class="f">Next due (optional)<input id="hnext" type="date"></label>'}${btn('savehealth:' + k, 'Save', 'first')}${btn('close', 'Cancel', 'soft')}`); },
  async savehealth(k) { const w = k === 'weight'; if (w ? !(+val('hval') > 0) : !val('htitle')) return toast(w ? 'Enter the weight.' : 'Say what it was.'); const d = { petId: val('hpet') || form, date: val('hdate') || today(), by: S.user.uid, createdAt: SERVER, ...(w ? { kind: 'weight', value: +val('hval'), unit: val('hunit') } : { kind: val('hkind'), title: val('htitle'), note: val('hnote'), next: val('hnext') }) }; if (await attempt(() => db.write([['set', H('health/' + randomId(20)), d]]), 'Saved to health records.')) hide(); },
  healthdel(id) { show(`<h2>Remove this record?</h2><p>${esc(S.health.find(x => x.id === id)?.title)}</p>${hold('dohealthdel:' + id, 'Hold to remove')}${btn('close', 'Keep it', 'soft')}`); }, async dohealthdel(id) { if (await attempt(() => db.write([['delete', H('health/' + id)]]), 'Removed.')) hide(); },
  async report(id) { const p = petOf(id), h = S.health.filter(x => x.petId === id), meds = [...S.done.values()].filter(c => c.petId === id && c.type === 'med' && c.status === 'done').sort((a, b) => when(b) - when(a)), tr = (...c) => `<tr>${c.map(x => `<td>${esc(x)}</td>`).join('')}</tr>`; printOut(`<h1>${esc(p.name)}</h1><p>${esc([p.species, p.breed, L.ageText(p.birthday, today())].filter(Boolean).join(', '))}. Printed ${esc(dateText(today()))}.</p><h2>Profile</h2><table>${tr('Allergies', p.allergies || 'Not recorded')}${tr('Medical conditions', p.conditions || 'Not recorded')}${tr('Feeding', p.feeding || 'Not recorded')}${tr('Notes', p.notes || 'None')}</table><h2>Current schedule</h2><table>${S.tasks.filter(t => t.petId === id && t.active !== false).map(t => tr(t.name, t.amount || '', schedText(t.sched))).join('')}</table><h2>Medication recorded in the last 7 days</h2><table>${meds.map(c => tr(dateText(c.day), time(when(c)), `${c.taskName} ${c.amount}`, who(c.by))).join('') || tr('None recorded')}</table><h2>Weight</h2><table>${h.filter(x => x.kind === 'weight').map(x => tr(x.date, `${x.value} ${x.unit}`)).join('') || tr('None recorded')}</table><h2>Health records</h2><table>${h.filter(x => x.kind !== 'weight').map(x => tr(x.date, x.title, x.note, x.next ? 'Next due ' + x.next : '')).join('') || tr('None recorded')}</table>`); },
  phone(k) { S.phoneTab = k; for (const b of document.querySelectorAll('.phones button')) b.setAttribute('aria-pressed', b.dataset.a === 'phone:' + k); for (const d of document.querySelectorAll('[data-phone]')) d.hidden = d.dataset.phone !== k; },
  editphoto(id) { const p = petOf(id); if (p) show(`<h2>Edit photo</h2>${btn('movephoto:' + id, ic('move') + 'Move and zoom', 'first withic')}<label class="btn soft withic filebtn">${ic('cam')}Choose a different photo${photoInput(id)}</label>${btn('close', 'Cancel', 'line')}`); },
  movephoto(id) { const p = petOf(id); if (p?.photo) cropSheet(id, p.photo, photoPos(p)); },
  async savephoto() { const c = crop, fresh = petOf(c.id)?.photo !== c.photo, r = v => Math.round(v * 100) / 100; if (await attempt(() => db.write([['update', H('pets/' + c.id), { ...(fresh ? { photo: c.photo } : {}), photoPos: { x: r(c.x), y: r(c.y), z: r(c.z) } }]]), 'Photo saved.')) hide(); },
  myself() { show(`<h2>You, on this phone</h2>${field('myname2', 'Your name', me().name, 'maxlength="40"')}<label class="f">Your photo<input type="file" accept="image/*" id="myphoto"></label>${btn('saveme', 'Save', 'first')}${btn('close', 'Cancel', 'soft')}`); },
  async saveme() { if (!need('myname2', 'Enter your name.')) return; const f = $('myphoto').files[0], n = val('myname2'); if (await attempt(async () => db.write([['update', H('members/' + S.user.uid), { name: n, photo: f ? await shrink(f) : me().photo }]]), 'Saved.')) hide(); },
  member(id) { const m = S.members.find(x => x.id === id), can = admin() && m.role !== 'owner' && id !== S.user.uid && (role() === 'owner' || m.role !== 'admin'); if (id === S.user.uid) return A.myself(); show(`<h2>${esc(m.name)}</h2>${can ? select('mrole', 'Role', [...(role() === 'owner' ? [['admin', 'Administrator']] : []), ['member', 'Member'], ['sitter', 'Pet sitter']], m.role) + `<label class="f">Access ends (optional)<input id="muntil" type="date" value="${m.accessUntil ? L.dayKey(m.accessUntil, tz()) : ''}"></label>` + btn('savemember:' + id, 'Save', 'first') + hold('delmember:' + id, 'Hold to remove from household') : `<p>${esc({ owner: 'Owner', admin: 'Administrator', member: 'Member', sitter: 'Pet sitter' }[m.role])}</p>`}${btn('close', 'Close', 'soft')}`); },
  async savemember(id) { const u = val('muntil'); if (await attempt(() => db.write([['update', H('members/' + id), { role: val('mrole'), accessUntil: u ? at(L.toMs(u, '23:59', tz())) : null }]]), 'Saved.')) hide(); }, async delmember(id) { if (await attempt(() => db.write([['delete', H('members/' + id)]]), 'Removed. They can no longer see anything here.')) hide(); },
  leave() { show(`<h2>Leave ${esc(S.house.name)}?</h2><p>You'll need a new invitation to come back.</p>${hold('doleave', 'Hold to leave')}${btn('close', 'Stay', 'soft')}`); }, async doleave() { const h = S.hid, hids = S.meDoc.hids.filter(x => x !== h); if (await attempt(async () => { stop(); await db.write([['delete', `households/${h}/members/${S.user.uid}`], ['set', `users/${S.user.uid}`, { name: S.meDoc.name, hid: hids[0] || '', hids }]]); })) hide(); },
  invite() { show(`<h2>Invite someone</h2>${select('irole', 'Role', [['member', 'Member: logs tasks and health'], ...(role() === 'owner' ? [['admin', 'Administrator: also manages the schedule']] : []), ['sitter', 'Pet sitter: logs tasks for a set time']], 'member')}<label class="f" id="iuntilbox" hidden>Access ends<input id="iuntil" type="date" min="${today()}" value="${L.addDays(today(), 7)}"></label>${btn('doinvite', 'Create invitation', 'first')}${btn('close', 'Cancel', 'soft')}`); },
  async doinvite() { const code = randomId(12, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'), r = val('irole'), u = val('iuntil') || L.addDays(today(), 7); if (await attempt(() => db.write([['set', 'invites/' + code, { hid: S.hid, role: r, by: S.user.uid, usesLeft: 1, expiresAt: at(now() + 7 * L.DAY), accessUntil: r === 'sitter' ? at(L.toMs(u, '23:59', tz())) : null, createdAt: SERVER }]]))) { const l = `${location.origin}${location.pathname}#/join/${code}`; show(`<h2>Invitation ready</h2><p>Send this link to one person. It works once and expires in 7 days.</p><div class="url"><code>${esc(l)}</code><button type="button" data-a="copy:${esc(l)}">Copy</button></div>${facts([['Code', code.match(/.{4}/g).join(' ')]])}${btn('close', 'Done', 'first')}`); } },
  houseform() { const z = Intl.supportedValuesOf?.('timeZone') || [tz()]; show(`<h2>Household</h2>${field('hname', 'Name', S.house.name)}${select('htz', 'Time zone', [...new Set([tz(), ...z])].map(x => [x, x.replace(/_/g, ' ')]), tz())}<p class="note" style="margin-top:8px">This decides when a new day starts, wherever people are.</p>${btn('savehouse', 'Save', 'first')}${btn('close', 'Cancel', 'soft')}`); }, async savehouse() { if (need('hname', 'Name your household.') && await attempt(() => db.write([['update', `households/${S.hid}`, { name: val('hname'), tz: val('htz') }]]), 'Saved.')) { hide(); follow(S.hid); } },
  tag(id) { tagSheet(S.tags.find(t => t.id === id)); }, test: id => tap(id),
  tagform(id) { const t = S.tags.find(x => x.id === id) || { name: '', taskIds: S.tasks.filter(x => x.active !== false).map(x => x.id), ask: false }; form = t; show(`<h2>${t.id ? 'Edit tag' : 'New tag'}</h2>${field('gname', 'Where or what is it?', t.name, 'maxlength="50" placeholder="Food container"')}<p class="f">What can it log?</p><p class="note">Choose several and PetSync picks the one that's due when you tap.</p><div class="list" style="margin-top:8px">${S.tasks.filter(x => x.active !== false).map(x => `<label class="pick"><input type="checkbox" class="gt" value="${x.id}" id="g${x.id}" ${t.taskIds.includes(x.id) ? 'checked' : ''}><span>${esc(x.name)}<br><small>${esc(petName(x.petId))}, ${esc(schedText(x.sched))}</small></span></label>`).join('')}</div><label class="check"><input type="checkbox" id="gask" ${t.ask ? 'checked' : ''}>Ask me before saving each tap</label><p class="note">Medication always asks, whatever you choose here.</p>${btn('savetag', 'Save tag', 'first')}${btn('close', 'Cancel', 'soft')}`); },
  async savetag() { if (!need('gname', 'Name the tag.')) return; const ids = [...document.querySelectorAll('.gt:checked')].map(x => x.value); if (!ids.length) return toast('Choose at least one task.'); const id = form.id || randomId(22), t = { name: val('gname'), taskIds: ids, ask: $('gask').checked, createdAt: form.createdAt || now() }; if (await attempt(() => db.write([['set', H('tags/' + id), t]]))) tagSheet({ ...t, id }); }, async deltag(id) { if (await attempt(() => db.write([['delete', H('tags/' + id)]]), 'Tag turned off. Tapping it now does nothing.')) hide(); },
  printqr(id) { const t = S.tags.find(x => x.id === id); printOut(`<h1>${esc(t.name)}</h1>${qr(link(id))}<p>Scan to log it in PetSync.</p>`); }, saveqr(id) { download('petsync-qr.svg', qr(link(id)).replace('<svg ', '<svg style="background:#fff" '), 'image/svg+xml'); },
  ics() { download('petsync.ics', L.calendar(S.tasks, S.pets, tz(), now()), 'text/calendar'); },
  async pushon() {
    if (!N.key) return toast("Setup isn't finished yet.");
    const p = await Notification.requestPermission(); if (p !== 'granted') { N.state = p === 'denied' ? 'denied' : 'off'; render(true); return toast('Notifications were not allowed.'); }
    if (await attempt(subscribe, 'Notifications are on for this phone.')) render(true);
  },
  async pushtest() { const reg = await navigator.serviceWorker.ready; await reg.showNotification('PetSync', { body: 'Notifications are working on this phone.', icon: 'icons/icon-192.png', tag: 'local-test' }); toast('Sent. Check your notifications.'); },
  async pushoff() { /* The browser sign-up stays, because another household on this phone may use it. */ if (await attempt(() => db.write([['delete', H('push/' + deviceId())]]), 'Notifications are off for this phone.')) { N.state = 'off'; render(true); } },
  async pushall() { if (await attempt(() => db.write([['set', H('outbox/' + randomId(16)), { kind: 'test', by: S.user.uid, byName: me().name, at: SERVER }]]), 'Test queued. Phones with notifications on usually get it within about 5 minutes.')) render(true); },
  copy(u) { const f = () => toast("Couldn't copy. Press and hold the text instead."); navigator.clipboard ? navigator.clipboard.writeText(u).then(() => toast('Copied.'), f) : f(); }
};
const blankPet = { name: '', photo: '', species: 'Dog', breed: '', birthday: '', feeding: '', allergies: '', conditions: '', vet: '', emergency: '', notes: '' };
const blankTask = { type: 'feed', name: '', amount: '', note: '', assign: { mode: 'anyone', ids: [] }, active: true };

// ---- Moving and zooming a pet's photo inside its frame ----
let crop = null;
function cropSheet(id, photo, pos) {
  const h = document.querySelector('.hero'), w = h?.clientWidth || 390, t = h?.clientHeight || 270; crop = { id, photo, ...pos };
  show(`<h2>Move and zoom</h2><p>Drag the photo to where you want it. Pinch or use the slider to zoom.</p><div class="crop" id="crop" tabindex="0" role="group" aria-label="Photo position. Use the arrow keys to move it." style="aspect-ratio:${w}/${t};--card:${44 / t * 100}%;--side:${16 / w * 100}%"><img src="${esc(photo)}" alt="" draggable="false"></div><p class="note" style="margin-top:8px">The shaded strip is covered by the feeding card on the home screen.</p><label class="f">Zoom<input id="cropzoom" type="range" min="1" max="3" step="0.01" value="${pos.z}"></label>${btn('savephoto', 'Save photo', 'first')}${btn('close', 'Cancel', 'soft')}`);
  drawCrop(); const f = $('crop'), pts = new Map();
  const spread = () => { const [a, b] = [...pts.values()]; return b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; };
  const mid = () => { const a = [...pts.values()]; return { x: a.reduce((s, q) => s + q.x, 0) / a.length, y: a.reduce((s, q) => s + q.y, 0) / a.length }; };
  f.addEventListener('pointerdown', e => { if (pts.size > 1) return; e.preventDefault(); f.focus({ preventScroll: true }); try { f.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); });
  f.addEventListener('pointermove', e => { if (!pts.has(e.pointerId)) return; const m = mid(), s = spread(); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); const n = mid(), k = spread(); if (s && k) zoomCrop(crop.z * k / s); moveCrop(n.x - m.x, n.y - m.y); });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) f.addEventListener(n, e => pts.delete(e.pointerId));
  f.addEventListener('wheel', e => { e.preventDefault(); zoomCrop(crop.z * Math.exp(-e.deltaY / 400)); }, { passive: false });
  f.addEventListener('keydown', e => { const d = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key]; if (d) { e.preventDefault(); moveCrop(...d); } });
  $('cropzoom').addEventListener('input', e => zoomCrop(+e.target.value));
}
// How far the photo extends past the frame each way, in pixels.
function cropSpare(z = crop.z) { const f = $('crop'), im = f.querySelector('img'), w = f.clientWidth, h = f.clientHeight, k = Math.max(w / im.naturalWidth, h / im.naturalHeight) * z; return im.naturalWidth ? { x: im.naturalWidth * k - w, y: im.naturalHeight * k - h } : { x: 0, y: 0 }; }
const pct = v => Math.min(100, Math.max(0, v));
function moveCrop(dx, dy) { const s = cropSpare(); if (s.x > .5) crop.x = pct(crop.x - dx / s.x * 100); if (s.y > .5) crop.y = pct(crop.y - dy / s.y * 100); drawCrop(); }
// Zooms around the middle of the frame, so what you're looking at stays put.
function zoomCrop(z) {
  z = Math.min(3, Math.max(1, z)); const f = $('crop'), a = cropSpare(), b = cropSpare(z), r = z / crop.z;
  for (const [k, half] of [['x', f.clientWidth / 2], ['y', f.clientHeight / 2]]) crop[k] = b[k] > .5 ? pct(((a[k] * crop[k] / 100 + half) * r - half) / b[k] * 100) : 50;
  crop.z = z; $('cropzoom').value = z; drawCrop();
}
function drawCrop() { $('crop').querySelector('img').style.cssText = photoCss(crop); }

// ---- Input ----
const run = s => { const i = s.indexOf(':'), f = A[i < 0 ? s : s.slice(0, i)]; return f?.(i < 0 ? undefined : s.slice(i + 1)); };
let swiped = false, busy = false; const running = new Set(); // a second press while the first is still saving must not save twice
document.addEventListener('click', async e => {
  if (swiped) { swiped = false; return; } const b = e.target.closest('[data-a]');
  if (b && !b.disabled) { const k = b.dataset.a; if (busy || running.has(k)) return; busy = true; setTimeout(() => { busy = false; }, 250); running.add(k); const free = setTimeout(() => running.delete(k), 10000); try { await run(k); } finally { clearTimeout(free); running.delete(k); } } else if (e.target === $('shade')) hide();
});
document.addEventListener('change', async e => {
  const t = e.target, id = t.id;
  if (id === 'person') { S.person = t.value; t.blur(); render(true); } if (id === 'petfilter') { S.pet = t.value; t.blur(); render(true); } if (id === 'date') { S.date = t.value; t.blur(); followActivity(); render(true); }
  if (id === 'theme') { ls.set('theme', t.value); theme(); } if (id === 'sure') $('medgo').disabled = !t.checked; if (id === 'why' || id === 'xs') $('xgo').disabled = !($('why').value && $('xs').checked);
  if (['tmode', 'tn', 'twday', 'tdate', 'ttimes', 'tstart', 'tanchor'].includes(id) || id?.match(/^d[0-6]$/)) modes(); if (id === 'tassign' || t.classList.contains('tp')) turns(); if (id === 'irole') $('iuntilbox').hidden = t.value !== 'sitter'; if (id === 'ttype' && !val('tname')) $('tname').value = L.TYPES[t.value].name;
  if (id === 'petphoto' && t.files[0]) { const f = t.files[0], pet = t.dataset.pet; t.value = ''; let photo; try { photo = await shrink(f); } catch (x) { console.error(x); return toast("That photo couldn't be opened. Try a different one."); } cropSheet(pet, photo, photoPos()); }
});
let ht; const hs = b => { if (b.disabled) return; b.classList.add('on'); clearTimeout(ht); ht = setTimeout(() => { b.classList.remove('on'); run(b.dataset.hold); }, 900); }, he = () => { clearTimeout(ht); const b = document.querySelector('.hold.on'); if (b) { b.classList.remove('on'); toast('Keep holding for a second.'); } };
document.addEventListener('pointerdown', e => {
  const b = e.target.closest?.('[data-hold]'); if (b) hs(b); const r = e.target.closest?.('#view .task[data-a^="slot:"]'); if (!r) return; // swipe right to open a task
  const x = e.clientX; let d = 0; const mv = v => { d = Math.max(0, Math.min(110, v.clientX - x)); r.style.transform = d > 8 ? `translateX(${d}px)` : ''; }, up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); r.style.transform = ''; if (d > 80) { swiped = true; setTimeout(() => { swiped = false; }, 60); run(r.dataset.a); } };
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
});
for (const n of ['pointerup', 'pointercancel', 'keyup', 'blur']) addEventListener(n, he);
const TITLES = { home: () => petOf(S.pet)?.name || S.pets[0]?.name || 'PetSync', schedule: () => 'Schedule', activity: () => 'Activity', pets: () => petOf(S.pet)?.name || S.pets[0]?.name || 'Pets', settings: () => 'Settings' };
function bar() { const v = $('view'), on = !$('app').classList.contains('bare') && v.scrollTop > (S.tab === 'home' || S.tab === 'pets' ? 220 : 60); $('bar').classList.toggle('on', on); if (on) $('bar').textContent = TITLES[S.tab]?.() || ''; }
$('view').addEventListener('scroll', bar, { passive: true });
{ // Drag a sheet down to close it, like an iPhone sheet.
  const sh = $('sheet'); let y0 = null, dy = 0;
  sh.addEventListener('touchstart', e => { if (sh.scrollTop > 0 || e.target.closest('input,select,textarea,[data-hold],.crop')) { y0 = null; return; } y0 = e.touches[0].clientY; dy = 0; }, { passive: true });
  sh.addEventListener('touchmove', e => { if (y0 === null) return; dy = Math.max(0, e.touches[0].clientY - y0); if (dy > 4) { sh.classList.add('dragging'); sh.style.transform = `translateY(${dy}px)`; } }, { passive: true });
  sh.addEventListener('touchend', () => { if (y0 === null) return; sh.classList.remove('dragging'); y0 = null; if (dy > 110) { sh.style.transform = 'translateY(100%)'; setTimeout(() => { sh.style.transform = ''; hide(); }, 180); } else sh.style.transform = ''; });
}
// Pull any page down from the top to refresh: the logo shows while PetSync gets the newest entries, and the newest app if there is one.
const appVersion = () => isDemo ? Promise.resolve('') : fetch('sw.js', { cache: 'no-store' }).then(r => r.ok ? r.text() : '').catch(() => '');
const loadedVersion = appVersion(); loadedVersion.then(t => { S.version = t.match(/petsync-(\d+)/)?.[1]; });
const wait = ms => new Promise(r => setTimeout(r, ms));
// A phone with a camera cutout needs a longer pull, so the check mark draws below it.
const notch = () => Math.max(0, (parseFloat(getComputedStyle($('ptr')).paddingTop) || 26) - 26), pullNeeded = () => 84 + .6 * notch(), openTo = () => 116 + notch();
function pullTo(px, ease) { const v = $('view'), p = $('ptr'); v.classList.toggle('settle', !!ease); v.style.transform = px ? `translateY(${px}px)` : ''; p.style.top = v.offsetTop + 'px'; p.hidden = false; const logo = p.firstElementChild; /* The logo rides just above the page, so its check mark is in view while it draws. */ logo.classList.toggle('settle', !!ease); logo.style.transform = `translateY(${Math.min(0, px - openTo() + 12)}px)`; const from = 29 + .65 * notch(); p.style.setProperty('--p', Math.min(1, px / 42)); /* The paw shows first, then its check mark draws itself. A finished check means let go. */ p.style.setProperty('--c', Math.min(1, Math.max(0, (px - from) / (pullNeeded() - from)))); }
const closePull = async () => { refreshing = false; render(); pullTo(0, true); await wait(300); $('ptr').classList.remove('go'); $('ptr').hidden = true; $('view').classList.remove('settle'); };
async function refresh() {
  refreshing = true; $('ptr').hidden = false; pullTo(openTo(), true); $('ptr').classList.add('go'); try { navigator.vibrate?.(10); } catch { /* not supported */ }
  const began = now();
  if (!navigator.onLine && !isDemo) { await wait(1100); await closePull(); return toast("You're offline. This is the last copy saved on this phone."); }
  // A new version is fetched past the browser's own cache first, so the reload is sure to use it.
  const [current, latest] = await Promise.race([Promise.all([loadedVersion, appVersion()]), wait(4000).then(() => ['', ''])]);
  if (latest && current !== latest) await Promise.race([Promise.allSettled(['./', 'styles.css', 'js/app.js', 'js/ui.js', 'js/logic.js', 'js/store.js', 'js/config.js', 'js/qrcode.js'].map(f => fetch(f, { cache: 'reload' }))), wait(5000)]);
  for (let i = 0; i < 50 && running.size; i++) await wait(100); // let anything being saved finish
  await wait(Math.max(0, 700 - (now() - began)));
  // index.html reads this to keep the logo in place while the page loads again.
  try { sessionStorage.setItem('petsync.tab', S.tab); sessionStorage.setItem('petsync.pull', JSON.stringify({ at: now(), y: openTo(), logo: $('ptr').innerHTML, style: $('ptr').style.cssText })); } catch { /* the logo just won't carry over */ }
  location.reload();
}
// After a pull, the logo stays until the newest entries are in.
async function finishPull() { if (!refreshing) return; const began = now(); while (!ready() && screen() === 'wait' && now() - began < 8000 || !ready() && S.hid && now() - began < 4000) await wait(100); await wait(250); await closePull(); }
{
  const v = $('view'); let x0 = 0, y0 = null, px = 0, on = false, reach = 150;
  refreshing = $('ptr').classList.contains('go'); if (!refreshing) { $('ptr').innerHTML = `<div>${PAW}</div>`; $('ptr').hidden = true; } finishPull();
  const stopPull = () => { if (on) { on = false; px >= pullNeeded() ? refresh() : (pullTo(0, true), setTimeout(() => { if (!on && !refreshing) { $('ptr').hidden = true; v.classList.remove('settle'); } }, 300)); } y0 = null; px = 0; };
  v.addEventListener('touchstart', e => { y0 = null; if (refreshing || e.touches.length > 1 || sheetOpen() || $('app').classList.contains('bare') || v.scrollTop > 0) return; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  v.addEventListener('touchmove', e => {
    if (refreshing) { if (e.cancelable) e.preventDefault(); return; } if (y0 === null) return; const dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0;
    // Only a clear downward pull counts, so scrolling and swiping a task still work.
    if (!on) { if (Math.abs(dx) > 8 && Math.abs(dx) >= dy || dy < -4 || v.scrollTop > 0) { y0 = null; return; } if (dy < 4) return; on = true; $('ptr').hidden = false; reach = 150 + notch(); }
    if (e.cancelable) e.preventDefault(); px = Math.max(0, reach * (1 - Math.exp(-(dy - 4) / (reach * .85)))); pullTo(px);
  }, { passive: false });
  v.addEventListener('touchend', stopPull); v.addEventListener('touchcancel', () => { px = 0; stopPull(); });
}
$('view').addEventListener('focusout', () => setTimeout(() => { if (pendingRender && !$('view').contains(document.activeElement)) render(); }, 0));
document.addEventListener('contextmenu', e => { if (e.target.closest?.('[data-hold]')) e.preventDefault(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !sheetOpen() && ['pw', 'name', 'email'].includes(e.target.id)) A.auth(); if (!sheetOpen()) return; if (e.key === 'Escape') hide();
  const b = e.target.closest?.('[data-hold]'); if (b && !e.repeat && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); hs(b); }
  if (e.key === 'Tab') { const f = [...$('sheet').querySelectorAll('button:not(:disabled),input,select,textarea')].filter(x => x.offsetParent); if (!f.length) return; if (e.shiftKey && [f[0], $('sheet')].includes(document.activeElement)) { e.preventDefault(); f.at(-1).focus(); } else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); } }
});

// ---- Start ----
theme(); $('fab').innerHTML = ic('plus'); readHash();
addEventListener('hashchange', () => { readHash(); if (canTap()) checkTap(); else { viewKey = ''; render(); } });
// Back from the background: get a new live connection, so what others logged (or a tag logged in the browser) shows without a refresh.
let waking = false;
async function wake() {
  if (waking || !S.hid || !navigator.onLine) return; waking = true;
  try { await Promise.race([db.reconnect(), wait(1500)]); } catch (e) { console.error(e); }
  setTimeout(() => { waking = false; if (S.user) render(); }, 4000); // the "may be out of date" bar would only flash meanwhile
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', async () => { if (document.visibilityState !== 'visible') hiddenAt = now(); else { if (ready()) tick(); if (hiddenAt && now() - hiddenAt > 1000) await wake(); if (document.visibilityState !== 'visible') return; if (canTap()) checkTap(); if (ready()) flush(); if (N.state !== 'on') N.state = 'unknown'; } });
for (const n of ['online', 'offline']) addEventListener(n, () => changed());
function tick() { if (!S.hid || !ready()) return; if (watchedDay !== today()) { S.day = null; return follow(S.hid); } if (me()?.accessUntil && me().accessUntil < now()) { stop(); S.lost = true; } if (!sheetOpen() && !$('view').contains(document.activeElement)) render(); }
setInterval(tick, 30000);
(async () => {
  try { db = await openStore(); } catch (e) { console.error(e); $('view').innerHTML = `<div class="start"><h1>PetSync couldn't start</h1><p>Check your connection, then reload. If this is a new setup, check the values in js/config.js.</p></div>`; return; }
  let meUnsub;
  db.onUser(u => { meUnsub?.(); stop(); S.hid = null; S.user = u; S.meDoc = undefined; S.lost = false; render(); if (!u) return;
    meUnsub = db.watchDoc(`users/${u.uid}`, d => { const old = S.hid; S.meDoc = d; const h = d?.hid || null; if (h !== old || !h) { S.pet = 'all'; h ? follow(h) : (stop(), S.hid = null, render()); } if (h && ls.get('join')) { const c = ls.get('join'); ls.set('join', null); A.joinform(); $('code').value = c; } }, e => toast(memo(e))); });
  if ('serviceWorker' in navigator && window.top === window) navigator.serviceWorker.register('sw.js').catch(() => { /* still works, just not offline */ });
})();
