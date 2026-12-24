// Runs every 5 minutes on GitHub Actions: sends test notifications, heads-ups before tasks and overdue reminders.
// Needs one secret, FIREBASE_SERVICE_ACCOUNT. Without it, it does nothing.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import webpush from 'web-push';
import { vapidKeys } from './keys.mjs';
import { reminders, firstDay } from './plan.mjs';
import { dayKey, addDays, slotsFor } from '../js/logic.js';

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log('FIREBASE_SERVICE_ACCOUNT is not set yet. Nothing to do.'); process.exit(0); }
const sa = JSON.parse(raw), keys = vapidKeys(sa.private_key);
const [owner, repo] = (process.env.GITHUB_REPOSITORY || '/').split('/');
const appUrl = process.env.APP_URL || `https://${owner}.github.io/${repo}/`;
webpush.setVapidDetails(appUrl, keys.publicKey, keys.privateKey);
initializeApp({ credential: cert(sa) });
const db = getFirestore(), now = Date.now();

// Phones read this public key to sign up for notifications.
const cfg = await db.doc('config/push').get();
if (cfg.data()?.vapidPublicKey !== keys.publicKey) await db.doc('config/push').set({ vapidPublicKey: keys.publicKey, updatedAt: FieldValue.serverTimestamp() });

let sent = 0, failed = 0;
let broken = 0;
for (const h of (await db.collection('households').get()).docs) {
  // One household with bad data must not stop everyone else's notifications.
  try { await notifyHousehold(h); } catch (e) { broken++; console.log('Skipped a household:', e.message); }
}
console.log(`Done. ${sent} sent, ${failed} failed, ${broken} households skipped.`);

async function notifyHousehold(h) {
  const H = h.ref, tz = h.data().tz || 'America/Toronto';
  const subs = (await H.collection('push').get()).docs;
  const outbox = (await H.collection('outbox').get()).docs;
  if (!subs.length) { for (const o of outbox) await o.ref.delete(); return; }
  const members = new Map((await H.collection('members').get()).docs.filter(m => !m.data().accessUntil || m.data().accessUntil.toMillis() > now).map(m => [m.id, m.data()]));
  const live = subs.filter(s => members.has(s.data().uid));
  for (const s of subs) if (!members.has(s.data().uid)) await s.ref.delete(); // removed members stop getting notifications

  const push = async (msg, to) => {
    if (to && !live.some(s => to.includes(s.data().uid))) to = null; // nobody responsible has notifications on, so tell everyone
    for (const s of live) {
      if (to && !to.includes(s.data().uid)) continue;
      try { await webpush.sendNotification(JSON.parse(s.data().sub), JSON.stringify({ ...msg, url: appUrl }), { TTL: 3600 }); sent++; }
      catch (e) { failed++; if ([403, 404, 410].includes(e.statusCode)) await s.ref.delete(); else console.log('Send failed', e.statusCode || e.message); }
    }
  };
  for (const o of outbox) { const d = o.data(); await push({ title: 'PetSync test', body: `${d.byName || 'Someone'} sent a test. Notifications are working on this phone.`, tag: 'test-' + o.id }); await o.ref.delete(); }

  const pets = new Map((await H.collection('pets').get()).docs.map(p => [p.id, p.data().name]));
  const tasks = (await H.collection('tasks').where('active', '==', true).get()).docs.map(t => ({ ...t.data(), id: t.id, createdAt: t.data().createdAt }))
    .filter(t => { try { slotsFor(t, dayKey(now, tz), tz); return true; } catch (e) { console.log('Skipped a task:', e.message); return false; } });
  const spaced = tasks.some(t => ['weeks', 'monthly'].includes(t.sched.mode) || (t.sched.mode === 'everyDays' && t.sched.n > 1));
  const done = new Map((await H.collection('completions').where('day', '>=', spaced ? firstDay(now, tz) : addDays(dayKey(now, tz), -1)).get()).docs.map(c => [c.id, c.data()]));
  const notified = new Set((await H.collection('notified').where('at', '>=', new Date(now - 8 * 3600000)).get()).docs.map(n => n.id));
  const list = reminders({ tasks: tasks.map(t => ({ ...t, pet: pets.get(t.petId) })), done, now, tz, notified, members });
  for (const r of list) { await H.collection('notified').doc(r.id).set({ at: new Date(now) }); await push(r.msg, r.to); }
}
