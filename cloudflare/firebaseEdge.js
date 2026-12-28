/**
 * Edge-compatible Firebase Auth + Firestore REST v1 client using Web Crypto API.
 * Replaces firebase-admin (which relies on gRPC/Node internals) for Cloudflare Workers/Pages.
 */

const GOOGLE_JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';

let _jwkCache = { keys: null, expiresAt: 0 };
let _oauthCache = new Map();

function b64UrlEncodeBytes(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64UrlEncodeText(str) {
  return b64UrlEncodeBytes(new TextEncoder().encode(str));
}

function b64UrlDecodeToBytes(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function pemToArrayBuffer(pem) {
  const cleaned = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const bin = atob(cleaned);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export class FirestoreTimestamp {
  constructor(dateOrMs) {
    const ms = dateOrMs instanceof Date ? dateOrMs.getTime() : Number(dateOrMs);
    this._seconds = Math.floor(ms / 1000);
    this._nanoseconds = Math.floor((ms % 1000) * 1e6);
  }
  static now() {
    return new FirestoreTimestamp(Date.now());
  }
  static fromDate(d) {
    return new FirestoreTimestamp(d.getTime());
  }
  static fromMillis(ms) {
    return new FirestoreTimestamp(ms);
  }
  toDate() {
    return new Date(this._seconds * 1000 + Math.floor(this._nanoseconds / 1e6));
  }
  toMillis() {
    return this._seconds * 1000 + Math.floor(this._nanoseconds / 1e6);
  }
  toJSON() {
    return { _seconds: this._seconds, _nanoseconds: this._nanoseconds };
  }
}

export function randomFirestoreId(length = 20) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let id = '';
  for (let i = 0; i < length; i++) id += chars[bytes[i] % chars.length];
  return id;
}

async function getGoogleJwks() {
  const now = Date.now();
  if (_jwkCache.keys && now < _jwkCache.expiresAt) return _jwkCache.keys;

  const res = await fetch(GOOGLE_JWK_URL);
  if (!res.ok) throw new Error('Failed to fetch Firebase JWK public keys.');
  const data = await res.json();
  const cc = res.headers.get('cache-control') || '';
  const m = cc.match(/max-age=(\d+)/i);
  const ttlMs = m ? Math.min(3600, Number(m[1])) * 1000 : 1800 * 1000;
  _jwkCache = { keys: data.keys || [], expiresAt: now + ttlMs };
  return _jwkCache.keys;
}

export async function verifyFirebaseIdToken(idToken, projectId) {
  if (!idToken || typeof idToken !== 'string') throw new Error('Missing ID token');
  if (!projectId) throw new Error('FIREBASE_PROJECT_ID is not configured.');

  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed Firebase ID token');

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(new TextDecoder().decode(b64UrlDecodeToBytes(headerB64)));
  const payload = JSON.parse(new TextDecoder().decode(b64UrlDecodeToBytes(payloadB64)));

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid token algorithm or missing key ID');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) throw new Error('Token expired');
  if (!payload.iat || payload.iat > nowSec + 300) throw new Error('Token issued in the future');
  if (payload.aud !== projectId) throw new Error('Token audience mismatch');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Token issuer mismatch');
  if (!payload.sub || typeof payload.sub !== 'string') throw new Error('Token missing subject');

  const keys = await getGoogleJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Public signing key not found');

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const verified = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    b64UrlDecodeToBytes(sigB64),
    new TextEncoder().encode(`${headerB64}.${payloadB64}`)
  );
  if (!verified) throw new Error('Invalid token signature');

  return { ...payload, uid: payload.user_id || payload.sub };
}

export async function getAdminAccessToken(env) {
  const clientEmail = (env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = (env.FIREBASE_PRIVATE_KEY || '').trim();
  if (!clientEmail || !privateKey) {
    throw new Error('FIREBASE_CLIENT_EMAIL or FIREBASE_PRIVATE_KEY is missing.');
  }

  const cacheKey = clientEmail;
  const cached = _oauthCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.token;

  const nowSec = Math.floor(Date.now() / 1000);
  const header = b64UrlEncodeText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64UrlEncodeText(JSON.stringify({
    iss: clientEmail,
    scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
    aud: OAUTH_TOKEN_URL,
    iat: nowSec,
    exp: nowSec + 3600,
  }));

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(privateKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(`${header}.${claim}`)
  );
  const assertion = `${header}.${claim}.${b64UrlEncodeBytes(new Uint8Array(sig))}`;

  const res = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google OAuth token exchange failed: ${errText}`);
  }
  const data = await res.json();
  const ttlMs = Math.max(60, (Number(data.expires_in) || 3600) - 90) * 1000;
  _oauthCache.set(cacheKey, { token: data.access_token, expiresAt: Date.now() + ttlMs });
  return data.access_token;
}

export async function getAuthUserByEmail(email, env) {
  const token = await getAdminAccessToken(env);
  const projectId = env.FIREBASE_PROJECT_ID;
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:lookup`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: [email] }),
  });
  if (!res.ok) throw new Error('Identity lookup failed.');
  const data = await res.json();
  const user = data.users?.[0];
  if (!user) return null;
  return {
    uid: user.localId,
    email: user.email,
    displayName: user.displayName || '',
    disabled: Boolean(user.disabled),
  };
}

export async function updateAuthUserPassword(uid, newPassword, env) {
  const token = await getAdminAccessToken(env);
  const projectId = env.FIREBASE_PROJECT_ID;
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:update`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ localId: uid, password: newPassword }),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Failed to update Firebase Auth password: ${txt}`);
  }
}

export function encodeFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (val instanceof FirestoreTimestamp) {
    return { timestampValue: val.toDate().toISOString() };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(encodeFsValue) } };
  }
  if (typeof val === 'object') {
    if (typeof val._seconds === 'number') {
      return { timestampValue: new Date(val._seconds * 1000).toISOString() };
    }
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = encodeFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function decodeFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) {
    const ms = Date.parse(v.timestampValue);
    return Number.isNaN(ms) ? v.timestampValue : new FirestoreTimestamp(ms).toJSON();
  }
  if ('arrayValue' in v) {
    return (v.arrayValue.values || []).map(decodeFsValue);
  }
  if ('mapValue' in v) {
    const obj = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) {
      obj[k] = decodeFsValue(val);
    }
    return obj;
  }
  return null;
}

export function encodeFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = encodeFsValue(v);
  }
  return fields;
}

export function decodeDoc(doc) {
  if (!doc || !doc.name) return null;
  const id = doc.name.split('/').pop();
  const data = {};
  for (const [k, val] of Object.entries(doc.fields || {})) {
    data[k] = decodeFsValue(val);
  }
  return { id, ...data };
}

export class FirestoreRest {
  constructor(env) {
    this.env = env;
    this.projectId = env.FIREBASE_PROJECT_ID;
    this.baseDocPrefix = `projects/${this.projectId}/databases/(default)/documents`;
    this.restRoot = `https://firestore.googleapis.com/v1/${this.baseDocPrefix}`;
  }

  fullName(relPath) {
    return `${this.baseDocPrefix}/${relPath.replace(/^\/+/, '')}`;
  }

  async _fetch(url, options = {}) {
    const token = await getAdminAccessToken(this.env);
    const res = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    return res;
  }

  async getDoc(relPath) {
    const res = await this._fetch(`${this.restRoot}/${relPath}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Firestore GET failed (${res.status}): ${await res.text()}`);
    return decodeDoc(await res.json());
  }

  async setDoc(relPath, data, { merge = false } = {}) {
    const fields = encodeFields(data);
    let url = `${this.restRoot}/${relPath}`;
    if (merge) {
      const params = Object.keys(fields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`);
      if (params.length > 0) url += `?${params.join('&')}`;
    }
    const res = await this._fetch(url, {
      method: 'PATCH',
      body: JSON.stringify({ fields }),
    });
    if (!res.ok) throw new Error(`Firestore SET failed (${res.status}): ${await res.text()}`);
    return decodeDoc(await res.json());
  }

  async addDoc(colPath, data) {
    const id = randomFirestoreId();
    await this.setDoc(`${colPath}/${id}`, data);
    return id;
  }

  async updateDoc(relPath, data) {
    const fields = encodeFields(data);
    const keys = Object.keys(fields);
    if (keys.length === 0) return null;
    const mask = keys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
    const url = `${this.restRoot}/${relPath}?${mask}&currentDocument.exists=true`;
    const res = await this._fetch(url, {
      method: 'PATCH',
      body: JSON.stringify({ fields }),
    });
    if (res.status === 404) {
      const err = new Error('Document not found');
      err.status = 404;
      throw err;
    }
    if (!res.ok) throw new Error(`Firestore UPDATE failed (${res.status}): ${await res.text()}`);
    return decodeDoc(await res.json());
  }

  async deleteDoc(relPath) {
    const res = await this._fetch(`${this.restRoot}/${relPath}`, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Firestore DELETE failed (${res.status}): ${await res.text()}`);
    }
  }

  async query(colPath, { wheres = [], orderBy = [], limit = null } = {}) {
    const parts = colPath.replace(/^\/+/, '').split('/');
    const collectionId = parts.pop();
    const parent = parts.length > 0 ? `${this.baseDocPrefix}/${parts.join('/')}` : this.baseDocPrefix;

    const opMap = {
      '==': 'EQUAL',
      '>': 'GREATER_THAN',
      '>=': 'GREATER_THAN_OR_EQUAL',
      '<': 'LESS_THAN',
      '<=': 'LESS_THAN_OR_EQUAL',
    };

    const structuredQuery = {
      from: [{ collectionId }],
    };

    if (wheres.length === 1) {
      const [fieldPath, op, value] = wheres[0];
      structuredQuery.where = {
        fieldFilter: {
          field: { fieldPath },
          op: opMap[op] || 'EQUAL',
          value: encodeFsValue(value),
        },
      };
    } else if (wheres.length > 1) {
      structuredQuery.where = {
        compositeFilter: {
          op: 'AND',
          filters: wheres.map(([fieldPath, op, value]) => ({
            fieldFilter: {
              field: { fieldPath },
              op: opMap[op] || 'EQUAL',
              value: encodeFsValue(value),
            },
          })),
        },
      };
    }

    if (orderBy.length > 0) {
      structuredQuery.orderBy = orderBy.map(([fieldPath, dir = 'ASCENDING']) => ({
        field: { fieldPath },
        direction: dir.toUpperCase().startsWith('DESC') ? 'DESCENDING' : 'ASCENDING',
      }));
    }

    if (limit) structuredQuery.limit = limit;

    const res = await this._fetch(`https://firestore.googleapis.com/v1/${parent}:runQuery`, {
      method: 'POST',
      body: JSON.stringify({ structuredQuery }),
    });
    if (!res.ok) {
      const txt = await res.text();
      const err = new Error(`Firestore QUERY failed (${res.status}): ${txt}`);
      err.status = res.status;
      throw err;
    }

    const rows = await res.json();
    const docs = [];
    for (const row of rows) {
      if (row.document) docs.push(decodeDoc(row.document));
    }
    return docs;
  }

  makeWrite({ type, path, data, merge = false }) {
    const name = this.fullName(path);
    if (type === 'delete') {
      return { delete: name };
    }
    const fields = encodeFields(data);
    const w = { update: { name, fields } };
    if (type === 'update' || merge) {
      w.updateMask = { fieldPaths: Object.keys(fields) };
    }
    if (type === 'update') {
      w.currentDocument = { exists: true };
    }
    return w;
  }

  async commitWrites(writes, transaction = undefined) {
    if (!writes || writes.length === 0) return;
    const chunkSize = 450;
    for (let i = 0; i < writes.length; i += chunkSize) {
      const chunk = writes.slice(i, i + chunkSize);
      const body = transaction ? { writes: chunk, transaction } : { writes: chunk };
      const res = await this._fetch(`https://firestore.googleapis.com/v1/${this.baseDocPrefix}:commit`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const txt = await res.text();
        const err = new Error(`Firestore COMMIT failed (${res.status}): ${txt}`);
        err.status = res.status === 409 ? 409 : 500;
        throw err;
      }
    }
  }

  async beginTransaction() {
    const res = await this._fetch(`https://firestore.googleapis.com/v1/${this.baseDocPrefix}:beginTransaction`, {
      method: 'POST',
      body: JSON.stringify({ options: { readWrite: {} } }),
    });
    if (!res.ok) throw new Error('Failed to start Firestore transaction.');
    const data = await res.json();
    return data.transaction;
  }

  async rollbackTransaction(transaction) {
    await this._fetch(`https://firestore.googleapis.com/v1/${this.baseDocPrefix}:rollback`, {
      method: 'POST',
      body: JSON.stringify({ transaction }),
    }).catch(() => {});
  }

  async getDocInTx(relPath, transaction) {
    const url = `${this.restRoot}/${relPath}?transaction=${encodeURIComponent(transaction)}`;
    const res = await this._fetch(url);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Firestore TX GET failed (${res.status})`);
    return decodeDoc(await res.json());
  }

  async runTransaction(fn) {
    const tx = await this.beginTransaction();
    try {
      const writes = [];
      const result = await fn({
        get: (relPath) => this.getDocInTx(relPath, tx),
        set: (relPath, data) => writes.push(this.makeWrite({ type: 'set', path: relPath, data })),
        update: (relPath, data) => writes.push(this.makeWrite({ type: 'update', path: relPath, data })),
        delete: (relPath) => writes.push(this.makeWrite({ type: 'delete', path: relPath })),
      });
      await this.commitWrites(writes, tx);
      return result;
    } catch (err) {
      await this.rollbackTransaction(tx);
      throw err;
    }
  }
}
