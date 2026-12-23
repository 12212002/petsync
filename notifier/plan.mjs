// Decides which notifications to send. No network here, so it can be tested on its own.
import { createHmac, createECDH } from 'node:crypto';
import { agenda, dayKey, missedIds, addDays } from '../js/logic.js';

const b64u = b => Buffer.from(b).toString('base64url');
// The notification key pair is worked out from the Firebase key, so only one secret is needed.
export function vapidKeys(serviceAccountPrivateKey) {
  const priv = createHmac('sha256', serviceAccountPrivateKey).update('petsync-vapid-v1').digest();
  const ecdh = createECDH('prime256v1'); ecdh.setPrivateKey(priv);
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(priv) };
}
export const OVERDUE_AFTER = 30 * 60000, GIVE_UP_AFTER = 6 * 3600000;
export const firstDay = (now, tz) => addDays(dayKey(now, tz), -6);

// Overdue scheduled tasks that nobody has done and nobody has been reminded about yet.
export function reminders({ tasks, done, now, tz, notified, members }) {
  const today = dayKey(now, tz), slots = agenda(tasks.filter(t => t.active !== false), today, tz, done), skip = missedIds(slots, now), out = [];
  const time = ms => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(ms);
  for (const s of slots) {
    if (done.get(s.id)?.status === 'done' || skip.has(s.id) || notified.has(s.id)) continue;
    const late = now - s.due; if (late < OVERDUE_AFTER || late > GIVE_UP_AFTER) continue;
    const pet = s.task.pet || 'Your pet', a = s.task.assign || {}, to = a.mode === 'person' && members.has(a.ids?.[0]) ? [a.ids[0]] : null;
    out.push({ slotId: s.id, to, msg: { title: `${pet}: ${s.task.name} is overdue`, body: `It was due at ${time(s.due)} and nobody has logged it yet. Tap to log it.`, tag: s.id } });
  }
  return out;
}
