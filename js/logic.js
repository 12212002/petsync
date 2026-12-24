// Pure scheduling and "which task did they mean" logic. No network, no page access.
export const TYPES = {
  feed:   { name: 'Feeding',        icon: 'bowl',  did: p => `fed ${p}`,                 done: p => `${p} is fed` },
  water:  { name: 'Fresh water',    icon: 'drop',  did: p => `gave ${p} fresh water`,    done: () => 'Water is fresh' },
  med:    { name: 'Medication',     icon: 'pill',  did: p => `gave ${p}'s medication`,   done: () => 'Dose recorded' },
  walk:   { name: 'Walk',           icon: 'walk',  did: p => `walked ${p}`,              done: () => 'Walk logged' },
  potty:  { name: 'Bathroom break', icon: 'tree',  did: p => `took ${p} out`,            done: () => 'Bathroom break logged' },
  litter: { name: 'Litter box',     icon: 'box',   did: p => `cleaned ${p}'s litter box`,done: () => 'Litter box is clean' },
  groom:  { name: 'Grooming',       icon: 'comb',  did: p => `groomed ${p}`,             done: () => 'Grooming logged' },
  teeth:  { name: 'Teeth',          icon: 'comb',  did: p => `brushed ${p}'s teeth`,     done: () => 'Teeth brushed' },
  train:  { name: 'Training',       icon: 'star',  did: p => `trained ${p}`,             done: () => 'Training logged' },
  play:   { name: 'Playtime',       icon: 'star',  did: p => `played with ${p}`,         done: () => 'Playtime logged' },
  treat:  { name: 'Treat',          icon: 'bone',  did: p => `gave ${p} a treat`,        done: () => 'Treat logged' },
  other:  { name: 'Something else', icon: 'paw',   did: (p, n) => `did ${n} for ${p}`,   done: () => 'Logged' }
};
export const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;

// ---- Calendar days in the household's time zone ----
const fmts = {};
function parts(ms, tz) {
  const f = fmts[tz] ||= new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const o = {}; for (const p of f.formatToParts(ms)) o[p.type] = p.value; return o;
}
export const dayKey = (ms, tz) => { const p = parts(ms, tz); return `${p.year}-${p.month}-${p.day}`; };
export const minuteOfDay = (ms, tz) => { const p = parts(ms, tz); return +p.hour * 60 + +p.minute; };
export const dayNum = day => Date.parse(day + 'T00:00:00Z') / DAY;
export const addDays = (day, n) => new Date((dayNum(day) + n) * DAY).toISOString().slice(0, 10);
export const weekday = day => (dayNum(day) + 4) % 7; // 0 = Sunday
// Time zone maths is slow and the same few times are asked for again and again, so answers are remembered.
const memo = new Map();
const remember = (key, work) => { let v = memo.get(key); if (v === undefined) { if (memo.size > 4000) memo.clear(); memo.set(key, v = work()); } return v; };
export const toMs = (day, hm, tz) => remember(`${day}T${hm} ${tz}`, () => findMs(day, hm, tz));
const dayStart = (ms, tz) => remember(`${ms} ${tz}`, () => toMs(dayKey(ms, tz), '00:00', tz));
function findMs(day, hm, tz) {
  const want = Date.parse(`${day}T${hm}:00Z`); let t = want;
  for (let i = 0; i < 3; i++) { const p = parts(t, tz); t += want - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`); }
  return t;
}

// ---- Slots: one scheduled occurrence of a task, with one fixed ID ----
export function slotsFor(task, day, tz) {
  const s = task.sched, out = [];
  // A new task counts from the start of the day it was made, so a time that already passed today still shows up.
  const floor = task.from ?? (task.createdAt ? dayStart(task.createdAt, tz) : 0);
  const add = (id, due) => { if (due >= floor - MIN) out.push({ id: `${task.id}_${id}`, task, day, due }); };
  if (task.active === false) return out;
  if (s.mode === 'times' && s.days.includes(weekday(day))) for (const t of s.times) add(`${day}_${t.replace(':', '')}`, toMs(day, t, tz));
  const atTimes = () => { for (const t of s.times) add(`${day}_${t.replace(':', '')}`, toMs(day, t, tz)); };
  if (s.mode === 'everyDays') { const d = dayNum(day) - dayNum(s.start); if (d >= 0 && d % s.n === 0) atTimes(); }
  if (s.mode === 'weeks') { const d = dayNum(day) - dayNum(weekAnchor(s)); if (d >= 0 && d % (7 * s.n) === 0) atTimes(); }
  if (s.mode === 'monthly' && +day.slice(8) === Math.min(s.date, monthDays(day))) atTimes();
  if (s.mode === 'hours' && s.n >= 1) {
    const step = s.n * HOUR, a = toMs(day, '00:00', tz), b = toMs(addDays(day, 1), '00:00', tz);
    for (let k = Math.max(0, Math.ceil((a - s.anchor) / step)); s.anchor + k * step < b; k++) add(`i${(s.base || 0) + k}`, s.anchor + k * step); // base keeps IDs unique after the schedule is changed
  }
  return out;
}
// First chosen weekday on or after the start date, for "every few weeks".
export const weekAnchor = s => { let d = s.start; for (let i = 0; i < 6 && weekday(d) !== s.day; i++) d = addDays(d, 1); return d; };
export const monthDays = day => new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7), 0)).getUTCDate();
const spaced = s => (s.mode === 'everyDays' && s.n > 1) || s.mode === 'weeks' || s.mode === 'monthly';
export const isDone = (done, id) => done.get(id)?.status === 'done';
// After a time is changed, the new slot counts as handled while the entry it replaced is still marked done.
const covered = (done, s) => { const c = s.task.covers?.[s.id]; return !!c && isDone(done, c); };
export const CARRY = 3 * HOUR; // how long a late-evening task stays open past midnight
// Today's slots, plus weekly or monthly jobs missed in the last few days so they don't vanish.
// Pass `now` to also keep last night's unfinished tasks for a few hours after midnight.
export function agenda(tasks, day, tz, done, now = null) {
  const out = [];
  for (const t of tasks) {
    out.push(...slotsFor(t, day, tz));
    if (spaced(t.sched))
      for (let i = 1; i < (t.sched.mode === 'everyDays' ? Math.min(t.sched.n, 7) : 7); i++) out.push(...slotsFor(t, addDays(day, -i), tz).filter(s => !isDone(done, s.id)));
    else if (now !== null) out.push(...slotsFor(t, addDays(day, -1), tz).filter(s => !isDone(done, s.id) && now - s.due <= CARRY));
  }
  return out.filter(s => !covered(done, s)).sort((a, b) => a.due - b.due);
}
// Works out which new slots replace ones already done, so changing a time never reopens a finished task.
// Returns { newSlotId: doneSlotId } for the last week.
export function coversAfterEdit(task, sched, day, tz, done) {
  const week = t => Array.from({ length: 7 }, (_, i) => addDays(day, -i)).flatMap(d => slotsFor(t, d, tz));
  const old = week(task), next = week({ ...task, sched }), oldIds = new Set(old.map(s => s.id)), nextIds = new Set(next.map(s => s.id)), nextDays = new Set(next.map(s => s.day));
  const entry = id => { const c = task.covers?.[id]; return isDone(done, id) ? id : c && isDone(done, c) ? c : null; };
  const out = {}, pairs = [], used = new Set();
  for (const s of next) if (oldIds.has(s.id) && !isDone(done, s.id) && entry(s.id)) out[s.id] = entry(s.id);
  for (const a of old) if (entry(a.id) && !nextIds.has(a.id)) for (const b of next) {
    const same = a.day === b.day;
    // Another day only matches in the past, so moving a job never hides one that is due today.
    if (!oldIds.has(b.id) && (same || (b.day < day && !nextDays.has(a.day)))) pairs.push({ a, b, cost: Math.abs(a.due - b.due) + (same ? 0 : 30 * DAY) });
  }
  for (const { a, b } of pairs.sort((x, y) => x.cost - y.cost)) {
    if (used.has(a.id) || used.has(b.id)) continue; used.add(a.id); used.add(b.id);
    if (!isDone(done, b.id)) out[b.id] = entry(a.id);
  }
  return out;
}
// Slots passed over because a later time for the same task has already come round.
export function missedIds(slots, now) {
  const latest = {}; for (const s of slots) if (s.due <= now) latest[s.task.id] = Math.max(latest[s.task.id] ?? -Infinity, s.due);
  return new Set(slots.filter(s => s.due < (latest[s.task.id] ?? -Infinity)).map(s => s.id));
}
export function nextSlot(tasks, now, tz, done) {
  const day = dayKey(now, tz); let best = null;
  for (const t of tasks) for (let i = 0; i < 380; i++) {
    const s = slotsFor(t, addDays(day, i), tz).find(x => x.due > now && !isDone(done, x.id) && !covered(done, x));
    if (s) { if (!best || s.due < best.due) best = s; break; }
  }
  return best;
}
// Counts the days a task falls on, so turns move on each time and not by the calendar.
function turnNumber(s, day) {
  const d = dayNum(day);
  if (s?.mode === 'everyDays') return Math.floor((d - dayNum(s.start)) / s.n);
  if (s?.mode === 'weeks') return Math.floor((d - dayNum(weekAnchor(s))) / (7 * s.n));
  if (s?.mode === 'monthly') return +day.slice(0, 4) * 12 + +day.slice(5, 7);
  if (s?.mode === 'times' && s.days.length < 7) return Math.floor((d + 4) / 7) * s.days.length + s.days.filter(x => x < weekday(day)).length;
  return d;
}
// Who shares a task by turns: the people chosen for it, or everyone except pet sitters. People who left are skipped.
export function turnIds(a, members, now = Date.now()) {
  const here = members.filter(m => !(m.accessUntil && m.accessUntil < now));
  return here.filter(m => a.chosen ? a.ids.includes(m.id) : m.role !== 'sitter').map(m => m.id).sort();
}
// With `members`, turns follow who is in the household now, not who was there when the task was saved.
export function assignee(task, day, members = null, now = Date.now()) {
  const a = task.assign || {}; let ids = a.ids || [];
  if (a.mode === 'person') return ids[0] && (!members || members.some(m => m.id === ids[0])) ? ids[0] : null;
  if (a.mode !== 'turns') return null;
  if (members) ids = turnIds(a, members, now);
  return ids.length ? ids[((turnNumber(task.sched, day) % ids.length) + ids.length) % ids.length] : null;
}
// How early a tap still counts for a scheduled time, and how late it goes to the missed time before the next one. Medication stays strict.
export const FLEX = 3 * HOUR;
export const earlyWindow = t => { const w = t.type === 'med' ? 2 * HOUR : FLEX; return t.sched.mode === 'hours' ? Math.min(w, t.sched.n * HOUR / 2) : w; };

// ---- The smart part: what does this tap mean, right now, for this person? ----
const RECENT = 10 * MIN, loggedAt = c => c.clientAt || c.at;
export function resolveTap(tasks, { now, tz, done, uid, members = null }) {
  const day = dayKey(now, tz), live = tasks.filter(t => t.active !== false);
  const any = live.filter(t => t.sched.mode === 'anytime');
  const slots = agenda(live, day, tz, done, now), ids = new Set(live.map(t => t.id));
  const finished = [...done.values()].filter(c => c.status === 'done' && ids.has(c.taskId));
  // A missed time is skipped once a later time for the same task has come round, so one tap never fills in an old feeding.
  const latest = {}; for (const s of slots) if (s.due <= now) latest[s.task.id] = Math.max(latest[s.task.id] ?? -Infinity, s.due);
  const late = new Set(slots.filter(s => s.task.type !== 'med' && !isDone(done, s.id) && s.due === latest[s.task.id] && now - s.due <= FLEX).map(s => s.task.id));
  const open = slots.filter(s => !isDone(done, s.id) && !(s.due > now && late.has(s.task.id)) && s.due - now <= earlyWindow(s.task) && s.due >= (latest[s.task.id] ?? -Infinity)).map(s => {
    const who = assignee(s.task, s.day, members, now); let score = Math.abs(now - s.due) / MIN;
    if (who) score += who === uid ? -20 : 20;
    return { ...s, score };
  }).sort((a, b) => a.score - b.score);
  const once = list => { const seen = new Set(); return list.filter(s => !seen.has(s.task.id) && seen.add(s.task.id)); };
  // Later times today that this could count for, if the person says so. Not offered right after the same task was done.
  const later = once(slots.filter(s => s.due > now && s.task.type !== 'med' && !isDone(done, s.id) && !finished.some(c => c.taskId === s.task.id && now - loggedAt(c) < 2 * HOUR)));
  if (open.length) {
    const best = open[0], seen = new Set([best.task.id]), near = [best];
    // When nothing is due right about now, the closest task is only a guess, so ask.
    const reach = Math.abs(now - best.due) > 20 * MIN ? Infinity : 20;
    for (const s of open.slice(1)) if (s.score <= best.score + reach && !seen.has(s.task.id)) { seen.add(s.task.id); near.push(s); }
    // A second tap must not quietly log the next thing on the list. Warn when a scheduled task was only just logged,
    // or when a finished one fits this moment better than one that isn't due yet.
    const sched = finished.filter(c => c.due && !c.extra), off = c => c.taskId === best.task.id ? Math.min(Math.abs(now - c.due), now - loggedAt(c)) : Math.abs(now - c.due);
    const again = sched.filter(c => now - loggedAt(c) < RECENT).sort((a, b) => loggedAt(b) - loggedAt(a))[0]
      || (best.due > now && sched.filter(c => off(c) <= best.due - now).sort((a, b) => off(a) - off(b))[0]);
    if (again) return { action: 'done', entry: again, slots: once([...open, ...later]), later, any };
    if (near.length > 1) return { action: 'choose', slots: near, any };
    if (best.score > 180 && any.length) return { action: 'choose', slots: [best], any };
    return { action: 'log', slot: best };
  }
  if (any.length === 1 && live.length === 1) return { action: 'any', task: any[0] };
  const last = finished.filter(c => c.day === day || now - loggedAt(c) < RECENT).sort((a, b) => loggedAt(b) - loggedAt(a))[0];
  if (any.length) return any.length === 1 && !last ? { action: 'any', task: any[0] } : { action: 'choose', slots: later, any, last };
  if (last) return { action: 'done', entry: last, slots: later, later, any };
  const next = nextSlot(live, now, tz, done);
  return next ? { action: 'early', slot: next } : { action: 'none' };
}

// ---- Habits learned from the last week ----
export function habits(tasks, done, tz) {
  const out = [];
  for (const t of tasks) {
    if (t.active === false || t.sched.mode !== 'times') continue;
    for (const hm of t.sched.times) {
      const key = '_' + hm.replace(':', ''), list = [...done.values()].filter(c => c.taskId === t.id && c.status === 'done' && !c.extra && c.id.endsWith(key));
      if (list.length < 4) continue;
      const [h, m] = hm.split(':').map(Number), due = h * 60 + m;
      const diffs = list.map(c => minuteOfDay(c.at, tz) - due).sort((a, b) => a - b), mid = diffs[Math.floor(diffs.length / 2)];
      const who = {}; for (const c of list) who[c.by] = (who[c.by] || 0) + 1;
      const usual = Math.min(1435, Math.max(0, Math.round((due + mid) / 5) * 5));
      out.push({ task: t, hm, usual: `${String(Math.floor(usual / 60)).padStart(2, '0')}:${String(usual % 60).padStart(2, '0')}`, off: mid, top: Object.entries(who).sort((a, b) => b[1] - a[1])[0][0], count: list.length });
    }
  }
  return out;
}
export function ageText(birthday, today) {
  if (!birthday || birthday > today) return '';
  const [y, m, d] = birthday.split('-').map(Number), [Y, M, D] = today.split('-').map(Number);
  let mo = (Y - y) * 12 + M - m - (D < d ? 1 : 0); const yr = Math.floor(mo / 12); mo %= 12;
  const p = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  return yr ? p(yr, 'year') + (mo && yr < 3 ? `, ${p(mo, 'month')}` : '') : p(mo, 'month');
}

// ---- Starter plans ----
const all = [0, 1, 2, 3, 4, 5, 6];
const T = (type, name, sched, on = true, extra = {}) => ({ type, name, sched, on, ...extra });
const times = (...t) => ({ mode: 'times', times: t, days: all }), any = { mode: 'anytime' };
export function starter(species, today) {
  const week = { mode: 'everyDays', n: 7, start: today, times: ['10:00'] };
  if (species === 'Dog') return [T('feed', 'Feeding', times('08:00', '18:00')), T('water', 'Fresh water', times('08:30')), T('walk', 'Walk', times('09:00', '17:00')), T('potty', 'Bathroom break', any), T('treat', 'Treat', any), T('med', 'Medication', times('20:00'), false), T('groom', 'Brushing', week, false), T('train', 'Training', any, false)];
  if (species === 'Cat') return [T('feed', 'Feeding', times('08:00', '18:00')), T('water', 'Fresh water', times('08:30')), T('litter', 'Litter box', times('19:00')), T('treat', 'Treat', any), T('med', 'Medication', times('20:00'), false), T('groom', 'Brushing', week, false), T('play', 'Playtime', any, false)];
  return [T('feed', 'Feeding', times('08:00')), T('water', 'Fresh water', times('08:30')), T('other', 'Clean habitat', week), T('med', 'Medication', times('20:00'), false), T('treat', 'Treat', any, false)];
}

// ---- Calendar file, so phones can remind people when PetSync is closed ----
export function calendar(tasks, pets, tz, now) {
  const e = s => String(s).replace(/([\\;,])/g, '\\$1').replace(/\n/g, '\\n'), D = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'], today = dayKey(now, tz);
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PetSync//EN', 'X-WR-CALNAME:PetSync'];
  const ev = (id, t, day, hm, rule) => L.push('BEGIN:VEVENT', `UID:${id}@petsync`, `DTSTAMP:${new Date(now).toISOString().replace(/[-:]|\.\d+/g, '')}`, `DTSTART:${day.replace(/-/g, '')}T${hm.replace(':', '')}00`, 'DURATION:PT10M', `RRULE:${rule}`, `SUMMARY:${e(`${t.name}: ${pets.find(p => p.id === t.petId)?.name || 'Pet'}`)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:PetSync', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT');
  for (const t of tasks) {
    const s = t.sched; if (t.active === false) continue;
    if (s.mode === 'times' && s.days.length) { let d = today; while (!s.days.includes(weekday(d))) d = addDays(d, 1); for (const hm of s.times) ev(t.id + hm.replace(':', ''), t, d, hm, `FREQ=WEEKLY;BYDAY=${s.days.map(i => D[i]).join(',')}`); }
    if (s.mode === 'everyDays') for (const hm of s.times) ev(t.id + hm.replace(':', ''), t, s.start, hm, `FREQ=DAILY;INTERVAL=${s.n}`);
    if (s.mode === 'weeks') for (const hm of s.times) ev(t.id + hm.replace(':', ''), t, weekAnchor(s), hm, `FREQ=WEEKLY;INTERVAL=${s.n};BYDAY=${D[s.day]}`);
    if (s.mode === 'monthly') { let d = today; while (+d.slice(8) !== Math.min(s.date, monthDays(d))) d = addDays(d, 1); const days = s.date <= 28 ? `BYMONTHDAY=${s.date}` : `BYMONTHDAY=${Array.from({ length: s.date - 27 }, (_, i) => 28 + i).join(',')};BYSETPOS=-1`; for (const hm of s.times) ev(t.id + hm.replace(':', ''), t, d, hm, `FREQ=MONTHLY;${days}`); }
    if (s.mode === 'hours') { const m = minuteOfDay(s.anchor, tz); ev(t.id, t, dayKey(s.anchor, tz), `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, `FREQ=HOURLY;INTERVAL=${s.n}`); }
  }
  return [...L, 'END:VCALENDAR', ''].join('\r\n');
}
