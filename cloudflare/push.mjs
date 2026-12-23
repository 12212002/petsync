// Encrypts and sends phone notifications (Web Push, RFC 8291 and RFC 8292) with the crypto built into Cloudflare Workers.
const enc = new TextEncoder(), S = crypto.subtle;
export const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const join = (...a) => { const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { out.set(x, i); i += x.length; } return out; };
export async function signJwt(alg, key, header, claims) {
  const text = `${b64u(enc.encode(JSON.stringify(header)))}.${b64u(enc.encode(JSON.stringify(claims)))}`;
  return `${text}.${b64u(await S.sign(alg, key, enc.encode(text)))}`;
}

// Must match vapidKeys() in notifier/keys.mjs, so phones that are already signed up keep working.
export async function vapidKeys(serviceAccountPrivateKey) {
  const mac = await S.importKey('raw', enc.encode(serviceAccountPrivateKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const d = new Uint8Array(await S.sign('HMAC', mac, enc.encode('petsync-vapid-v1')));
  // A P-256 private key in PKCS #8 form. The public half is worked out on import.
  const der = join(unb64('MEECAQAwEwYHKoZIzj0CAQYIKoZIzj0DAQcEJzAlAgEBBCA'), d);
  const jwk = await S.exportKey('jwk', await S.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']));
  return { publicKey: b64u(join(new Uint8Array([4]), unb64(jwk.x), unb64(jwk.y))), key: await S.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) };
}

async function hkdf(salt, ikm, info, bytes) {
  return new Uint8Array(await S.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await S.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), bytes * 8));
}
export async function encrypt(sub, text) {
  const theirs = unb64(sub.keys.p256dh), curve = { name: 'ECDH', namedCurve: 'P-256' }, pair = await S.generateKey(curve, true, ['deriveBits']);
  const ours = new Uint8Array(await S.exportKey('raw', pair.publicKey)), salt = crypto.getRandomValues(new Uint8Array(16));
  const shared = new Uint8Array(await S.deriveBits({ name: 'ECDH', public: await S.importKey('raw', theirs, curve, false, []) }, pair.privateKey, 256));
  const ikm = await hkdf(unb64(sub.keys.auth), shared, join(enc.encode('WebPush: info\0'), theirs, ours), 32);
  const [cek, nonce] = await Promise.all([hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12)]);
  const body = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv: nonce }, await S.importKey('raw', cek, 'AES-GCM', false, ['encrypt']), join(enc.encode(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, body);
}
const tokens = new Map();
export async function sendPush(sub, msg, { vapid, subject, now }) {
  const url = new URL(sub.endpoint); if (url.protocol !== 'https:') throw new Error('Bad notification address');
  let t = tokens.get(url.origin);
  if (!t || t.exp < now + 3600e3 || t.k !== vapid.publicKey) {
    const exp = now + 12 * 3600e3;
    t = { exp, k: vapid.publicKey, jwt: await signJwt({ name: 'ECDSA', hash: 'SHA-256' }, vapid.key, { typ: 'JWT', alg: 'ES256' }, { aud: url.origin, exp: Math.floor(exp / 1000), sub: subject }) };
    tokens.set(url.origin, t);
  }
  const r = await fetch(url, { method: 'POST', body: await encrypt(sub, JSON.stringify(msg)), headers: { Authorization: `vapid t=${t.jwt}, k=${vapid.publicKey}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '3600', Urgency: 'high' } });
  await r.body?.cancel(); return r.status;
}
