import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';

// ----- tokens (email links, session cookie): 256-bit random, only the SHA-256 is ever stored -----
export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (t) => createHash('sha256').update(String(t)).digest('hex');
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

// ----- passwords: scrypt (memory-hard, OWASP-approved) from node:crypto, random 128-bit salt, self-describing format -----
const N = 2 ** 16, R = 8, P = 1, KEYLEN = 64, MAXMEM = 256 * 1024 * 1024;

const derive = (password, salt, n, r, p, keylen) => new Promise((resolve, reject) =>
  scrypt(password.normalize('NFKC'), salt, keylen, { N: n, r, p, maxmem: MAXMEM }, (e, k) => (e ? reject(e) : resolve(k))));

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P, KEYLEN);
  return ['scrypt', N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(password, stored) {
  try {
    const [alg, n, r, p, salt, hash] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const want = Buffer.from(hash, 'base64url');
    const got = await derive(password, Buffer.from(salt, 'base64url'), +n, +r, +p, want.length);
    return want.length === got.length && timingSafeEqual(want, got);
  } catch { return false; }
}

// Burn the same CPU when the account does not exist, so response time does not reveal which emails are registered.
let dummy;
export async function dummyVerify(password) {
  dummy ??= await hashPassword('dekmns-dummy-password');
  await verifyPassword(password, dummy);
  return false;
}
