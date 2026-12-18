/** Dependency-free password hashing for Cloudflare Workers Web Crypto. */

// Cloudflare limits PBKDF2 to 100,000 iterations per call by default, so 600,000 are run as six chained calls.
const ITERATIONS = 100_000;
const ROUNDS = 6;
const SCHEME = 'pbkdf2-sha256-x6';
const enc = new TextEncoder();

function encode64(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decode64(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid password hash');
  const text = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4));
  return Uint8Array.from(text, character => character.charCodeAt(0));
}

export function validNewPassword(password) {
  if (typeof password !== 'string') return false;
  const length = [...password].length;
  return length >= 15 && length <= 128 && enc.encode(password).length <= 512;
}

async function derive(password, salt) {
  let secret = enc.encode(password);
  for (let round = 0; round < ROUNDS; round++) {
    const key = await crypto.subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveBits']);
    secret = new Uint8Array(await crypto.subtle.deriveBits({
      name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS,
    }, key, 256));
  }
  return secret;
}

export async function hashPassword(password) {
  if (!validNewPassword(password)) throw new Error('Password must be 15 to 128 characters');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const digest = await derive(password, salt);
  return `${SCHEME}$${ITERATIONS}$${encode64(salt)}$${encode64(digest)}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || enc.encode(password).length > 512) return false;
  const parts = typeof storedHash === 'string' ? storedHash.split('$') : [];
  if (parts.length !== 4 || parts[0] !== SCHEME || parts[1] !== String(ITERATIONS)) return false;
  let salt;
  let expected;
  try { salt = decode64(parts[2]); expected = decode64(parts[3]); } catch { return false; }
  if (salt.length !== 16 || expected.length !== 32) return false;
  const actual = await derive(password, salt);
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= actual[index] ^ expected[index];
  return difference === 0;
}

// A valid-format hash keeps unknown-account login work similar to known-account work.
export const DUMMY_PASSWORD_HASH =
  'pbkdf2-sha256-x6$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
