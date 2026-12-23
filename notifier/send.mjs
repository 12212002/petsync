// Runs every 10 minutes on GitHub Actions: sends test notifications and overdue reminders.
// Needs one secret, FIREBASE_SERVICE_ACCOUNT. Without it, it does nothing.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import webpush from 'web-push';
import { vapidKeys, reminders, firstDay } from './plan.mjs';

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log('FIREBASE_SERVICE_ACCOUNT is not set yet. Nothing to do.'); process.exit(0); }
const sa = JSON.parse(raw), keys = vapidKeys(sa.private_key);
const [owner, repo] = (process.env.GITHUB_REPOSITORY || '/').split('/');
const appUrl = process.env.APP_URL || `https://${owner}.github.io/${repo}/`;
webpush.setVapidDetails(appUrl, keys.publicKey, keys.privateKey);
initializeApp({ credential: cert(sa) });
const db = getFirestore(), now = Date.now();

// Phones read this public key to sign up for notifications.
await db.doc('config/push').set({ vapidPublicKey: keys.publicKey, updatedAt: FieldValue.serverTimestamp() });

let sent = 0, failed = 0;
for (const h of (await db.collection('households').get()).docs) {
  const H = h.ref, tz = h.data().tz || 'America/Toronto';
  const subs = (await H.collection('push').get()).docs;
  const outbox = (await H.collection('outbox').get()).docs;
  if (!subs.length) { for (const o of outbox) await o.ref.delete(); continue; }
  const members = new Map((await H.collection('members').get()).docs.filter(m => !m.data().accessUntil || m.data().accessUntil.toMillis() > now).map(m => [m.id, m.data()]));
  const live = subs.filter(s => members.has(s.data().uid));
  for (const s of subs) if (!members.has(s.data().uid)) await s.ref.delete(); // removed members stop getting notifications

  const push = async (msg, to) => {
    for (const s of live) {
      if (to && !to.includes(s.data().uid)) continue;
      try { await webpush.sendNotification(JSON.parse(s.data().sub), JSON.stringify({ ...msg, url: appUrl }), { TTL: 3600 }); sent++; }
      catch (e) { failed++; if ([403, 404, 410].includes(e.statusCode)) await s.ref.delete(); else console.log('Send failed', e.statusCode || e.message); }
    }
  };
  for (const o of outbox) { const d = o.data(); await push({ title: 'PetSync test', body: `${d.byName || 'Someone'} sent a test. Notifications are working on this phone.`, tag: 'test-' + o.id }); await o.ref.delete(); }

  const pets = new Map((await H.collection('pets').get()).docs.map(p => [p.id, p.data().name]));
  const tasks = (await H.collection('tasks').where('active', '==', true).get()).docs.map(t => ({ ...t.data(), id: t.id, createdAt: t.data().createdAt }));
  const done = new Map((await H.collection('completions').where('day', '>=', firstDay(now, tz)).get()).docs.map(c => [c.id, c.data()]));
  const notified = new Set((await H.collection('notified').where('at', '>=', new Date(now - 2 * 86400000)).get()).docs.map(n => n.id));
  const list = reminders({ tasks: tasks.map(t => ({ ...t, pet: pets.get(t.petId) })), done, now, tz, notified, members });
  for (const r of list) { await push(r.msg, r.to); await H.collection('notified').doc(r.slotId).set({ at: new Date(now) }); }
}
console.log(`Done. ${sent} sent, ${failed} failed.`);
