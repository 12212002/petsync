// Decides which notifications to send. No network here, so it can be tested on its own.
import { agenda, dayKey, missedIds, addDays, turnIds } from '../js/logic.js';

// Checks run every 5 minutes, a few seconds past the mark, so 6.5 lands the heads-up at 5 minutes for times like 6:00 or 6:30.
export const SOON = 6.5 * 60000, DUE_NOW = 10 * 60000, OVERDUE_AFTER = 60 * 60000, GIVE_UP_AFTER = 6 * 3600000;
export const firstDay = (now, tz) => addDays(dayKey(now, tz), -6);

// Two notifications per scheduled task, each sent once:
//  - "soon": about 5 minutes before (or "due now" if the job ran a little late)
//  - "late": 1 hour after, only if nobody has logged it
// Who to tell: the person whose job it is, the people chosen to take turns, or everyone (null).
function responsible(a, members) {
  if (a?.mode === 'person') return members.has(a.ids?.[0]) ? [a.ids[0]] : null;
  if (a?.mode !== 'turns' || !a.chosen) return null;
  const ids = turnIds({ chosen: true, ids: a.ids || [] }, [...members].map(([id, m]) => ({ id, role: m.role }))); return ids.length ? ids : null;
}
export function reminders({ tasks, done, now, tz, notified, members }) {
  const today = dayKey(now, tz), live = tasks.filter(t => t.active !== false);
  const slots = [...agenda(live, today, tz, done, now), ...agenda(live, addDays(today, 1), tz, done).filter(s => s.due - now <= SOON)];
  const skip = missedIds(slots, now), out = [], seen = new Set();
  const time = ms => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(ms);
  for (const s of slots) {
    if (seen.has(s.id) || done.get(s.id)?.status === 'done') continue; seen.add(s.id);
    const pet = s.task.pet || 'Your pet', to = responsible(s.task.assign, members), left = s.due - now;
    if (left <= SOON && left > -DUE_NOW && !notified.has('soon_' + s.id)) {
      const mins = Math.max(1, Math.round(left / 60000));
      out.push({ id: 'soon_' + s.id, to, msg: left > 60000
        ? { title: `${pet}: ${s.task.name} in ${mins} minute${mins === 1 ? '' : 's'}`, body: `Due at ${time(s.due)}. Tap the tag when it's done.`, tag: s.id }
        : { title: `${pet}: ${s.task.name} is due now`, body: `It was due at ${time(s.due)}. Tap the tag when it's done.`, tag: s.id } });
    }
    if (-left >= OVERDUE_AFTER && -left <= GIVE_UP_AFTER && !skip.has(s.id) && !notified.has('late_' + s.id))
      out.push({ id: 'late_' + s.id, to, msg: { title: `${pet}: ${s.task.name} is overdue`, body: `It was due at ${time(s.due)} and nobody has logged it yet. Tap to log it.`, tag: s.id } });
  }
  return out;
}
