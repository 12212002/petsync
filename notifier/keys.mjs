import { createHmac, createECDH } from 'node:crypto';

const b64u = b => Buffer.from(b).toString('base64url');
// The notification key pair is worked out from the Firebase key, so only one secret is needed.
export function vapidKeys(serviceAccountPrivateKey) {
  const priv = createHmac('sha256', serviceAccountPrivateKey).update('petsync-vapid-v1').digest();
  const ecdh = createECDH('prime256v1'); ecdh.setPrivateKey(priv);
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(priv) };
}
