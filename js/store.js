// Everything that touches saved data goes through one small interface with two versions:
// Firebase (real use) and demo (this device only). The rest of the app can't tell them apart.
import { firebaseConfig } from './config.js';
export const isDemo = !firebaseConfig.apiKey;
export const SERVER = { server: true };          // "the server's clock, not this phone's"
export const at = ms => ({ stamp: ms });         // an exact moment the security rules can compare
const FB = 'https://www.gstatic.com/firebasejs/13.5.1/';

async function firebaseStore() {
  const [A, U, F] = await Promise.all([import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-firestore.js')]);
  const app = A.initializeApp(firebaseConfig);
  // The sign-in is kept on this phone until the person signs out.
  const auth = U.initializeAuth(app, { persistence: [U.indexedDBLocalPersistence, U.browserLocalPersistence], popupRedirectResolver: U.browserPopupRedirectResolver });
  const db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) });
  const enc = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v === SERVER ? F.serverTimestamp() : v && typeof v === 'object' && 'stamp' in v ? F.Timestamp.fromMillis(v.stamp) : v]));
  const dec = s => { if (!s.exists()) return null; const o = s.data({ serverTimestamps: 'estimate' }); for (const k in o) if (o[k] instanceof F.Timestamp) o[k] = o[k].toMillis(); return { ...o, id: s.id }; };
  const ref = p => F.doc(db, p);
  const q = (path, o = {}) => F.query(F.collection(db, path), ...(o.where || []).map(w => F.where(...w)), ...(o.order ? [F.orderBy(o.order, 'desc')] : []), ...(o.limit ? [F.limit(o.limit)] : []));
  return {
    onUser: cb => U.onAuthStateChanged(auth, u => cb(u && { uid: u.uid, name: u.displayName || '', email: u.email || '' })),
    google: () => U.signInWithPopup(auth, new U.GoogleAuthProvider()),
    signUp: async (name, email, pw) => { const c = await U.createUserWithEmailAndPassword(auth, email, pw); await U.updateProfile(c.user, { displayName: name }); },
    signIn: (email, pw) => U.signInWithEmailAndPassword(auth, email, pw),
    reset: email => U.sendPasswordResetEmail(auth, email),
    signOut: () => U.signOut(auth),
    get: async p => dec(await F.getDoc(ref(p))),
    list: async (p, o) => (await F.getDocs(q(p, o))).docs.map(dec),
    // "Missing" is only believed once the server says so, never from an empty offline cache.
    watchDoc: (p, cb, err) => F.onSnapshot(ref(p), { includeMetadataChanges: true }, s => { if (s.exists() || !s.metadata.fromCache) cb(dec(s)); }, err),
    watch: (p, o, cb, err) => F.onSnapshot(q(p, o), { includeMetadataChanges: true }, s => cb(s.docs.map(dec), s.metadata.fromCache), err),
    write: ops => { const b = F.writeBatch(db); for (const [op, p, d] of ops) op === 'set' ? b.set(ref(p), enc(d)) : op === 'update' ? b.update(ref(p), enc(d)) : b.delete(ref(p)); return b.commit(); },
    // Phones cut the live connection in the background without telling the app. This opens a new one, which brings in whatever was missed.
    reconnect: async () => { await F.disableNetwork(db); await F.enableNetwork(db); },
    tx: fn => F.runTransaction(db, t => fn({ get: async p => dec(await t.get(ref(p))), set: (p, d) => t.set(ref(p), enc(d)), update: (p, d) => t.update(ref(p), enc(d)) }))
  };
}

function demoStore() {
  const KEY = 'petsync.demo', subs = new Set(); let mem = '{}', userCb = () => {};
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return JSON.parse(mem); } };
  const save = d => { mem = JSON.stringify(d); try { localStorage.setItem(KEY, mem); } catch { /* private mode: memory only */ } };
  const ses = { get: () => { try { return sessionStorage.getItem('petsync.who') || localStorage.getItem('petsync.who'); } catch { return ses.v; } }, set: v => { ses.v = v; try { v ? (sessionStorage.setItem('petsync.who', v), localStorage.setItem('petsync.who', v)) : (sessionStorage.removeItem('petsync.who'), localStorage.removeItem('petsync.who')); } catch { /* ignore */ } } };
  const val = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v === SERVER ? Date.now() : v && typeof v === 'object' && 'stamp' in v ? v.stamp : v]));
  const one = (d, p) => d[p] ? { ...d[p], id: p.split('/').pop() } : null;
  const many = (d, path, o = {}) => {
    let r = Object.keys(d).filter(k => k.startsWith(path + '/') && !k.slice(path.length + 1).includes('/')).map(k => one(d, k));
    for (const [f, op, v] of o.where || []) r = r.filter(x => op === '==' ? x[f] === v : op === '>=' ? x[f] >= v : x[f] <= v);
    if (o.order) r.sort((a, b) => b[o.order] - a[o.order]); return o.limit ? r.slice(0, o.limit) : r;
  };
  const fire = () => { const d = load(); for (const s of subs) s(d); };
  addEventListener('storage', e => { if (e.key === KEY) fire(); });
  const sub = run => { let last; const f = d => { const v = run(d), j = JSON.stringify(v); if (j !== last) { last = j; return v; } }; return f; };
  const add = (run, cb) => { const f = sub(run), g = d => { const v = f(d); if (v !== undefined) cb(v, false); }; subs.add(g); queueMicrotask(() => g(load())); return () => subs.delete(g); };
  const apply = (d, ops) => { for (const [op, p, v] of ops) op === 'delete' ? delete d[p] : d[p] = op === 'set' ? val(v) : { ...d[p], ...val(v) }; };
  const lock = fn => navigator.locks ? navigator.locks.request(KEY, fn) : fn();
  const user = () => { const n = ses.get(); return n ? { uid: 'demo-' + n.toLowerCase().replace(/[^a-z0-9]/g, ''), name: n, email: '' } : null; };
  const enter = async n => { ses.set(n); userCb(user()); };
  return {
    onUser: cb => { userCb = cb; queueMicrotask(() => cb(user())); }, google: () => enter('Gabriel'), signUp: n => enter(n), signIn: e => enter(e.split('@')[0]), reset: async () => {}, signOut: async () => { ses.set(''); userCb(null); },
    get: async p => one(load(), p), list: async (p, o) => many(load(), p, o),
    watchDoc: (p, cb) => add(d => one(d, p), cb), watch: (p, o, cb) => add(d => many(d, p, o), cb),
    reconnect: async () => {},
    write: ops => lock(async () => { const d = load(); apply(d, ops); save(d); fire(); }),
    tx: fn => lock(async () => { const d = load(), ops = []; const r = await fn({ get: async p => one(d, p), set: (p, v) => ops.push(['set', p, v]), update: (p, v) => ops.push(['update', p, v]) }); apply(d, ops); save(d); fire(); return r; })
  };
}
export const openStore = () => isDemo ? Promise.resolve(demoStore()) : firebaseStore();
