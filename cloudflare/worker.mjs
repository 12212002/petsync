// Runs every 5 minutes on Cloudflare: sends test notifications, heads-ups before tasks and overdue reminders.
// Needs one secret, FIREBASE_SERVICE_ACCOUNT. Without it, it does nothing. It has no public web address.
import { reminders, firstDay } from '../notifier/plan.mjs';
import { dayKey, addDays, slotsFor } from '../js/logic.js';
import { firestore, text, time } from './firestore.mjs';
import { sendPush, vapidKeys } from './push.mjs';

const LIMIT = 48; // the free plan allows 50 outside requests per run
let keys = null, keySaved = false;

export default {
  async scheduled(event, env) { console.log(await run(env, Date.now(), Math.floor((event.scheduledTime || Date.now()) / 300e3))); }
};

async function run(env, now, turn = 0) {
  if (!env.FIREBASE_SERVICE_ACCOUNT) return 'FIREBASE_SERVICE_ACCOUNT is not set yet. Nothing to do.';
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT), appUrl = env.APP_URL;
  let used = 0; const left = () => LIMIT - used, spend = () => { if (++used > LIMIT) throw new Error('Out of requests for this run'); };
  const n = { sent: 0, failed: 0, waiting: 0, skipped: 0 }, dead = new Set();
  const vapid = keys?.from === sa.private_key ? keys : (keys = { from: sa.private_key, ...await vapidKeys(sa.private_key) });
  const db = await firestore(sa, spend, now);

  // Phones read this public key to sign up for notifications.
  if (!keySaved) {
    const [cfg] = await db.getMany(['config/push']);
    if (cfg?.data.vapidPublicKey !== vapid.publicKey) await db.write([{ set: 'config/push', fields: { vapidPublicKey: text(vapid.publicKey), updatedAt: time(now) } }]);
    keySaved = true;
  }
  const [phones, outbox] = await Promise.all([db.list('push', { everywhere: true }), db.list('outbox', { everywhere: true })]);
  const byHouse = Map.groupBy(phones, p => p.hid), tests = Map.groupBy(outbox, o => o.hid);
  for (const o of outbox) if (!byHouse.has(o.hid)) dead.add(o.path); // nobody there has notifications on

  const send = async (to, msg) => Promise.all(to.map(async p => {
    try {
      spend(); const s = await sendPush(JSON.parse(p.data.sub), { ...msg, url: appUrl }, { vapid, subject: appUrl, now });
      if (s < 300) return n.sent++; n.failed++;
      if ([403, 404, 410].includes(s)) dead.add(p.path); else console.log('Send failed', s);
    } catch (e) { n.failed++; console.log('Send failed', e.message); }
  }));

  const houses = await db.getMany([...byHouse.keys()].sort().map(h => 'households/' + h));
  // Start with a different household each run, so a busy one can't keep the rest waiting.
  const order = houses.map((_, i) => houses[(i + turn) % houses.length]);
  for (const h of order) {
    if (left() < 8) { n.skipped++; continue; }
    // One household with bad data must not stop everyone else's notifications.
    try { await house(h); } catch (e) { n.skipped++; console.log('Skipped a household:', e.message); }
  }
  if (dead.size) await db.write([...dead].map(path => ({ delete: path })));
  return `Done. ${n.sent} sent, ${n.failed} failed, ${n.waiting} waiting for the next run, ${n.skipped} households skipped. ${used} requests.`;

  async function house(h) {
    const at = p => `households/${h.id}/${p}`, tz = h.data.tz || 'America/Toronto', today = dayKey(now, tz);
    const [memberDocs, taskDocs] = await Promise.all([db.list(at('members')), db.list(at('tasks'), { where: ['active', 'EQUAL', { booleanValue: true }] })]);
    const members = new Map(memberDocs.filter(m => !m.data.accessUntil || m.data.accessUntil > now).map(m => [m.id, m.data]));
    const mine = byHouse.get(h.id), live = mine.filter(p => members.has(p.data.uid));
    for (const p of mine) if (!members.has(p.data.uid)) dead.add(p.path); // removed members stop getting notifications
    if (!live.length) { for (const o of tests.get(h.id) || []) dead.add(o.path); return; }

    // Each entry is claimed before it is sent, so nothing goes out twice even if two jobs overlap.
    const claimed = async (writes, items) => { const ok = await db.write(writes); return items.filter((_, i) => ok[i]); };
    const waiting = tests.get(h.id) || [], fit = waiting.slice(0, Math.max(0, Math.floor((left() - 6) / live.length))); n.waiting += waiting.length - fit.length;
    for (const o of await claimed(fit.map(o => ({ delete: o.path, mustExist: true })), fit)) await send(live, { title: 'PetSync test', body: `${o.data.byName || 'Someone'} sent a test. Notifications are working on this phone.`, tag: 'test-' + o.id });

    const tasks = taskDocs.map(t => ({ ...t.data, id: t.id })).filter(t => { try { slotsFor(t, today, tz); return true; } catch (e) { console.log('Skipped a task:', e.message); return false; } });
    if (!tasks.length) return; if (left() < 6) { n.skipped++; return; }
    const spaced = tasks.some(t => ['weeks', 'monthly'].includes(t.sched.mode) || (t.sched.mode === 'everyDays' && t.sched.n > 1));
    const doneDocs = await db.list(at('completions'), { where: ['day', 'GREATER_THAN_OR_EQUAL', text(spaced ? firstDay(now, tz) : addDays(today, -1))] });
    const plan = notified => reminders({ tasks, done: new Map(doneDocs.map(c => [c.id, c.data])), now, tz, notified, members });
    if (!plan(new Set()).length) return; // most runs stop here
    const [notified, pets] = await Promise.all([db.list(at('notified'), { where: ['at', 'GREATER_THAN_OR_EQUAL', time(now - 8 * 3600e3)] }), db.list(at('pets'))]);
    const names = new Map(pets.map(p => [p.id, p.data.name])); for (const t of tasks) t.pet = names.get(t.petId);

    const go = []; let cost = 2; // saving the list, and clearing out old phones at the end
    for (const r of plan(new Set(notified.map(x => x.id)))) {
      let to = live.filter(p => !r.to || r.to.includes(p.data.uid)); if (!to.length) to = live; // nobody responsible has notifications on, so tell everyone
      if (cost + to.length > left()) { n.waiting++; continue; } cost += to.length; go.push({ r, to });
    }
    for (const { r, to } of await claimed(go.map(({ r }) => ({ set: at('notified/' + r.id), fields: { at: time(now) }, onlyIfNew: true })), go)) await send(to, r.msg);
  }
}
