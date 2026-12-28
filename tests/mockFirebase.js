const crypto = require('crypto');

class MockTimestamp {
  constructor(ms) {
    const cleanMs = typeof ms === 'number' ? ms : Date.now();
    this._ms = cleanMs;
    this._seconds = Math.floor(cleanMs / 1000);
    this._nanoseconds = (cleanMs % 1000) * 1e6;
  }
  toDate() {
    return new Date(this._ms);
  }
  toMillis() {
    return this._ms;
  }
  static now() {
    return new MockTimestamp(Date.now());
  }
  static fromDate(d) {
    return new MockTimestamp(d instanceof Date ? d.getTime() : new Date(d).getTime());
  }
  static fromMillis(ms) {
    return new MockTimestamp(Number(ms));
  }
}

class IncrementSentinel {
  constructor(n) {
    this.n = Number(n);
  }
}

const FieldValue = {
  increment(n) {
    return new IncrementSentinel(n);
  },
  serverTimestamp() {
    return MockTimestamp.now();
  },
};

function cloneValue(v) {
  if (v instanceof MockTimestamp) return new MockTimestamp(v._ms);
  if (v instanceof Date) return new Date(v.getTime());
  if (Array.isArray(v)) return v.map(cloneValue);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = cloneValue(val);
    return out;
  }
  return v;
}

function applyPatch(existing, patch) {
  const next = cloneValue(existing || {});
  for (const [k, val] of Object.entries(patch || {})) {
    if (val instanceof IncrementSentinel) {
      next[k] = Number(next[k] || 0) + val.n;
    } else {
      next[k] = cloneValue(val);
    }
  }
  return next;
}

function createInMemoryFirebase() {
  const store = new Map(); // fullPath -> plain object
  const authUsers = new Map(); // email -> userRecord
  const tokens = new Map(); // token -> { uid, email }

  const makeSnap = (id, data, ref) => ({
    id,
    ref,
    exists: data !== undefined,
    data: () => (data !== undefined ? cloneValue(data) : undefined),
  });

  const makeDocRef = (path) => {
    const parts = path.split('/');
    const id = parts[parts.length - 1];
    return {
      id,
      path,
      collection(sub) {
        return makeColRef(`${path}/${sub}`);
      },
      async get() {
        return makeSnap(id, store.get(path), this);
      },
      async set(data, opts) {
        if (opts && opts.merge && store.has(path)) {
          store.set(path, applyPatch(store.get(path), data));
        } else {
          store.set(path, applyPatch({}, data));
        }
      },
      async update(patch) {
        if (!store.has(path)) {
          const err = new Error(`NOT_FOUND: ${path}`);
          err.code = 5;
          throw err;
        }
        store.set(path, applyPatch(store.get(path), patch));
      },
      async delete() {
        store.delete(path);
      },
    };
  };

  const toSortable = (v) => {
    if (v instanceof MockTimestamp) return v._ms;
    if (v instanceof Date) return v.getTime();
    if (v === undefined || v === null) return '';
    return v;
  };

  const makeQuery = (colPath, filters = [], orders = [], maxLimit = null) => ({
    where(field, op, val) {
      return makeQuery(colPath, [...filters, { field, op, val }], orders, maxLimit);
    },
    orderBy(field, dir = 'asc') {
      return makeQuery(colPath, filters, [...orders, { field, dir }], maxLimit);
    },
    limit(n) {
      return makeQuery(colPath, filters, orders, n);
    },
    async get() {
      const prefix = `${colPath}/`;
      let docs = [];
      for (const [k, v] of store.entries()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        if (rest.includes('/')) continue; // direct children only
        docs.push({ id: rest, path: k, data: cloneValue(v) });
      }
      for (const f of filters) {
        const cmpVal = toSortable(f.val);
        docs = docs.filter((d) => {
          const cur = toSortable(d.data[f.field]);
          if (f.op === '==') return cur === cmpVal;
          if (f.op === '>=') return cur >= cmpVal;
          if (f.op === '<=') return cur <= cmpVal;
          if (f.op === '>') return cur > cmpVal;
          if (f.op === '<') return cur < cmpVal;
          return true;
        });
      }
      if (orders.length > 0) {
        docs.sort((a, b) => {
          for (const o of orders) {
            const av = toSortable(a.data[o.field]);
            const bv = toSortable(b.data[o.field]);
            if (av < bv) return o.dir === 'desc' ? 1 : -1;
            if (av > bv) return o.dir === 'desc' ? -1 : 1;
          }
          return 0;
        });
      }
      if (typeof maxLimit === 'number') {
        docs = docs.slice(0, maxLimit);
      }
      const docSnaps = docs.map((d) => makeSnap(d.id, d.data, makeDocRef(d.path)));
      return {
        docs: docSnaps,
        empty: docSnaps.length === 0,
        size: docSnaps.length,
        forEach(fn) {
          docSnaps.forEach(fn);
        },
      };
    },
  });

  const makeColRef = (colPath) => ({
    ...makeQuery(colPath),
    doc(id) {
      const docId = id || crypto.randomBytes(10).toString('hex');
      return makeDocRef(`${colPath}/${docId}`);
    },
    async add(data) {
      const ref = this.doc();
      await ref.set(data);
      return ref;
    },
  });

  const db = {
    collection(name) {
      return makeColRef(name);
    },
    batch() {
      const ops = [];
      return {
        set(ref, data, opts) { ops.push(() => ref.set(data, opts)); return this; },
        update(ref, patch) { ops.push(() => ref.update(patch)); return this; },
        delete(ref) { ops.push(() => ref.delete()); return this; },
        async commit() {
          for (const op of ops) await op();
        },
      };
    },
    async runTransaction(fn) {
      const snapshotBackup = new Map();
      for (const [k, v] of store.entries()) snapshotBackup.set(k, cloneValue(v));
      const tx = {
        async get(ref) {
          return ref.get();
        },
        set(ref, data, opts) {
          if (opts && opts.merge && store.has(ref.path)) {
            store.set(ref.path, applyPatch(store.get(ref.path), data));
          } else {
            store.set(ref.path, applyPatch({}, data));
          }
          return tx;
        },
        update(ref, patch) {
          if (!store.has(ref.path)) throw new Error(`NOT_FOUND: ${ref.path}`);
          store.set(ref.path, applyPatch(store.get(ref.path), patch));
          return tx;
        },
        delete(ref) {
          store.delete(ref.path);
          return tx;
        },
      };
      try {
        return await fn(tx);
      } catch (err) {
        store.clear();
        for (const [k, v] of snapshotBackup.entries()) store.set(k, v);
        throw err;
      }
    },
  };

  const auth = {
    async verifyIdToken(token) {
      const rec = tokens.get(token);
      if (!rec) {
        const err = new Error('Invalid mock token');
        err.code = 'auth/argument-error';
        throw err;
      }
      return { uid: rec.uid, email: rec.email };
    },
    async getUserByEmail(email) {
      const u = authUsers.get(email.toLowerCase());
      if (!u) {
        const err = new Error('User not found');
        err.code = 'auth/user-not-found';
        throw err;
      }
      return u;
    },
    async updateUser(uid, patch) {
      for (const u of authUsers.values()) {
        if (u.uid === uid) {
          Object.assign(u, patch);
          return u;
        }
      }
      throw new Error('User not found');
    },
  };

  function seedUser({ uid, email, name, role, businessId, businessName, passwordHash = null }) {
    const token = `${uid}-token`;
    authUsers.set(email.toLowerCase(), { uid, email, displayName: name });
    tokens.set(token, { uid, email });
    store.set(`users/${uid}`, {
      uid,
      email,
      name,
      role,
      businessId,
      businessName,
      passwordHash,
      createdAt: MockTimestamp.now(),
    });
    if (!store.has(`businesses/${businessId}`)) {
      store.set(`businesses/${businessId}`, {
        businessName,
        ownerId: uid,
        joinCode: `${businessName.substring(0, 2).toUpperCase()}-1234`,
        createdAt: MockTimestamp.now(),
      });
    }
    return token;
  }

  return {
    db,
    auth,
    Timestamp: MockTimestamp,
    FieldValue,
    admin: { firestore: () => db, auth: () => auth },
    seedUser,
    store,
  };
}

module.exports = { createInMemoryFirebase };
