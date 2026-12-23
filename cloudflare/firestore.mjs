// The few Firestore calls the notification job needs, over its web API.
import { signJwt, unb64 } from './push.mjs';

const read = v => {
  if ('timestampValue' in v) return Date.parse(v.timestampValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(read);
  if ('mapValue' in v) return fields(v.mapValue.fields);
  return 'nullValue' in v ? null : Object.values(v)[0];
};
const fields = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, read(v)]));
const doc = d => { const path = d.name.split('/documents/')[1]; return { path, id: path.split('/').pop(), hid: path.split('/')[1], data: fields(d.fields) }; };
export const time = ms => ({ timestampValue: new Date(ms).toISOString() });
export const text = s => ({ stringValue: s });

let token = null;
// `spend` is called before every request, so the job stays inside the free plan's limit.
export async function firestore(sa, spend, now) {
  if (!token || token.exp < now + 300e3 || token.who !== sa.client_email) {
    const key = await crypto.subtle.importKey('pkcs8', unb64(sa.private_key.replace(/-----[^-]+-----|\s/g, '')), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    const iat = Math.floor(now / 1000), aud = 'https://oauth2.googleapis.com/token';
    const assertion = await signJwt('RSASSA-PKCS1-v1_5', key, { typ: 'JWT', alg: 'RS256' }, { iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud, iat, exp: iat + 3600 });
    spend(); const r = await fetch(aud, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
    if (!r.ok) throw new Error(`Google sign-in failed (${r.status})`);
    const j = await r.json(); token = { who: sa.client_email, value: j.access_token, exp: now + j.expires_in * 1000 };
  }
  const root = `projects/${sa.project_id}/databases/(default)/documents`, api = `https://firestore.googleapis.com/v1/${root}`;
  const call = async (path, body) => {
    spend(); const r = await fetch(api + path, { method: 'POST', body: JSON.stringify(body), headers: { Authorization: `Bearer ${token.value}`, 'Content-Type': 'application/json' } });
    if (!r.ok) { if (r.status === 401) token = null; throw new Error(`Database request failed (${r.status})`); } return r.json();
  };
  return {
    // Every document in a collection, or in all collections of that name with { everywhere: true }.
    async list(path, { where, everywhere = false } = {}) {
      const parts = path.split('/'), collectionId = parts.pop(), query = { from: [{ collectionId, allDescendants: everywhere }] };
      if (where) query.where = { fieldFilter: { field: { fieldPath: where[0] }, op: where[1], value: where[2] } };
      return (await call(`${parts.length ? '/' + parts.join('/') : ''}:runQuery`, { structuredQuery: query })).filter(x => x.document).map(x => doc(x.document));
    },
    async getMany(paths) { return paths.length ? (await call(':batchGet', { documents: paths.map(p => `${root}/${p}`) })).filter(x => x.found).map(x => doc(x.found)) : []; },
    // Writes many documents in one request. Returns true for each one that worked.
    async write(writes) {
      if (!writes.length) return [];
      const r = await call(':batchWrite', { writes: writes.map(w => w.delete ? { delete: `${root}/${w.delete}`, ...(w.mustExist ? { currentDocument: { exists: true } } : {}) } : { update: { name: `${root}/${w.set}`, fields: w.fields }, ...(w.onlyIfNew ? { currentDocument: { exists: false } } : {}) }) });
      return writes.map((_, i) => !r.status?.[i]?.code);
    }
  };
}
