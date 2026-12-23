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
export function toMs(day, hm, tz) {
  const want = Date.parse(`${day}T${hm}:00Z`); let t = want;
  for (let i = 0; i < 3; i++) { const p = parts(t, tz); t += want - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`); }
  return t;
}

// ---- Slots: one scheduled occurrence of a task, with one fixed ID ----
export function slotsFor(task, day, tz) {
  const s = task.sched, out = [];
  // A new task counts from the start of the day it was made, so a time that already passed today still shows up.
  const floor = task.from ?? (task.createdAt ? toMs(dayKey(task.createdAt, tz), '00:00', tz) : 0);
  const add = (id, due) => { if (due >= floor - MIN) out.push({ id: `${task.id}_${id}`, task, day, due }); };
  if (task.active === false) return out;
  if (s.mode === 'times' && s.days.includes(weekday(day))) for (const t of s.times) add(`${day}_${t.replace(':', '')}`, toMs(day, t, tz));
  const atTimes = () => { for (const t of s.times) add(`${day}_${t.replace(':', '')}`, toMs(day, t, tz)); };
  if (s.mode === 'everyDays') { const d = dayNum(day) - dayNum(s.start); if (d >= 0 && d % s.n === 0) atTimes(); }
  if (s.mode === 'weeks') { const d = dayNum(day) - dayNum(weekAnchor(s)); if (d >= 0 && d % (7 * s.n) === 0) atTimes(); }
  if (s.mode === 'monthly' && +day.slice(8) === Math.min(s.date, monthDays(day))) atTimes();
  if (s.mode === 'hours') {
    const step = s.n * HOUR, a = toMs(day, '00:00', tz), b = toMs(addDays(day, 1), '00:00', tz);
    for (let k = Math.max(0, Math.ceil((a - s.anchor) / step)); s.anchor + k * step < b; k++) add(`i${k}`, s.anchor + k * step);
  }
  return out;
}
// First chosen weekday on or after the start date, for "every few weeks".
export const weekAnchor = s => { let d = s.start; while (weekday(d) !== s.day) d = addDays(d, 1); return d; };
export const monthDays = day => new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7), 0)).getUTCDate();
const spaced = s => (s.mode === 'everyDays' && s.n > 1) || s.mode === 'weeks' || s.mode === 'monthly';
export const isDone = (done, id) => done.get(id)?.status === 'done';
// Today's slots, plus weekly or monthly jobs missed in the last few days so they don't vanish.
export function agenda(tasks, day, tz, done) {
  const out = [];
  for (const t of tasks) {
    out.push(...slotsFor(t, day, tz));
    if (spaced(t.sched))
      for (let i = 1; i < (t.sched.mode === 'everyDays' ? Math.min(t.sched.n, 7) : 7); i++) out.push(...slotsFor(t, addDays(day, -i), tz).filter(s => !isDone(done, s.id)));
  }
  return out.sort((a, b) => a.due - b.due);
}
// Slots passed over because a later time for the same task has already come round.
export function missedIds(slots, now) {
  const latest = {}; for (const s of slots) if (s.due <= now) latest[s.task.id] = Math.max(latest[s.task.id] ?? -Infinity, s.due);
  return new Set(slots.filter(s => s.due < (latest[s.task.id] ?? -Infinity)).map(s => s.id));
}
export function nextSlot(tasks, now, tz, done) {
  const day = dayKey(now, tz); let best = null;
  for (const t of tasks) for (let i = 0; i < 380; i++) {
    const s = slotsFor(t, addDays(day, i), tz).find(x => x.due > now && !isDone(done, x.id));
    if (s) { if (!best || s.due < best.due) best = s; break; }
  }
  return best;
}
export function assignee(task, day) {
  const a = task.assign || {}, ids = a.ids || [];
  if (!ids.length || a.mode === 'anyone' || !a.mode) return null;
  return a.mode === 'turns' ? ids[((dayNum(day) % ids.length) + ids.length) % ids.length] : ids[0];
}
export const earlyWindow = t => t.sched.mode === 'hours' ? Math.min(2 * HOUR, t.sched.n * HOUR / 2) : 2 * HOUR;

// ---- The smart part: what does this tap mean, right now, for this person? ----
export function resolveTap(tasks, { now, tz, done, uid }) {
  const day = dayKey(now, tz), live = tasks.filter(t => t.active !== false);
  const any = live.filter(t => t.sched.mode === 'anytime');
  const slots = agenda(live, day, tz, done);
  // A missed time is skipped once a later time for the same task has come round, so one tap never fills in an old feeding.
  const latest = {}; for (const s of slots) if (s.due <= now) latest[s.task.id] = Math.max(latest[s.task.id] ?? -Infinity, s.due);
  const open = slots.filter(s => !isDone(done, s.id) && s.due - now <= earlyWindow(s.task) && s.due >= (latest[s.task.id] ?? -Infinity)).map(s => {
    const who = assignee(s.task, s.day); let score = Math.abs(now - s.due) / MIN;
    if (who) score += who === uid ? -20 : 20;
    return { ...s, score };
  }).sort((a, b) => a.score - b.score);
  if (open.length) {
    const best = open[0], seen = new Set([best.task.id]), near = [best];
    for (const s of open.slice(1)) if (s.score <= best.score + 20 && !seen.has(s.task.id)) { seen.add(s.task.id); near.push(s); }
    if (near.length > 1) return { action: 'choose', slots: near, any };
    if (best.score > 180 && any.length) return { action: 'choose', slots: [best], any };
    return { action: 'log', slot: best };
  }
  if (any.length === 1 && live.length === 1) return { action: 'any', task: any[0] };
  const ids = new Set(live.map(t => t.id));
  const last = [...done.values()].filter(c => c.status === 'done' && c.day === day && ids.has(c.taskId)).sort((a, b) => b.at - a.at)[0];
  if (any.length) return any.length === 1 && !last ? { action: 'any', task: any[0] } : { action: 'choose', slots: [], any, last };
  if (last) return { action: 'done', entry: last };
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
