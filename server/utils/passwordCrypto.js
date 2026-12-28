/**
 * Cross-runtime PBKDF2-SHA256 password hashing (works identically in Node.js and Cloudflare Workers).
 * Stored format: pbkdf2_sha256$<iterations>$<base64Salt>$<base64DerivedKey>
 */
const ITERATIONS = 100000;
const KEY_LEN_BITS = 256;

function getSubtle() {
  if (globalThis.crypto && globalThis.crypto.subtle) return globalThis.crypto.subtle;
  const { webcrypto } = require('crypto');
  return webcrypto.subtle;
}

function getRandomBytes(len) {
  const buf = new Uint8Array(len);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(buf);
  } else {
    const { randomFillSync } = require('crypto');
    randomFillSync(buf);
  }
  return buf;
}

function toBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromBase64(b64) {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function timingSafeEqualBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 6) {
    const err = new Error('Password must be at least 6 characters.');
    err.status = 400;
    throw err;
  }
  const subtle = getSubtle();
  const salt = getRandomBytes(16);
  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    KEY_LEN_BITS
  );
  return `pbkdf2_sha256$${ITERATIONS}$${toBase64(salt)}$${toBase64(new Uint8Array(derived))}`;
}

async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = parseInt(parts[1], 10);
  if (!Number.isFinite(iterations) || iterations < 10000) return false;

  const salt = fromBase64(parts[2]);
  const expected = fromBase64(parts[3]);
  const subtle = getSubtle();

  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    expected.length * 8
  );
  return timingSafeEqualBytes(new Uint8Array(derived), expected);
}

function sanitizeUserForClient(userData) {
  if (!userData || typeof userData !== 'object') return userData;
  const { passwordHash, ...safeUser } = userData;
  return safeUser;
}

module.exports = {
  hashPassword,
  verifyPassword,
  sanitizeUserForClient,
};
