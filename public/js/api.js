const API_BASE = '';

// ─── Auth Ready Promise ────────────────────────────────────────────────────
// Firebase restores auth session asynchronously on page load (~200-500ms).
// We wait for it before making any API calls to guarantee a valid token.
let _authReadyPromise = null;
let _tokenInFlightPromise = null;
let _cachedToken = null;
let _cachedTokenAt = 0;

function waitForAuthReady() {
  if (_authReadyPromise) return _authReadyPromise;
  _authReadyPromise = new Promise((resolve) => {
    if (typeof firebase === 'undefined') {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (u) => {
      if (settled) return;
      settled = true;
      resolve(u);
    };
    const timer = setTimeout(() => finish(firebase.auth().currentUser || null), 4000);
    const unsubscribe = firebase.auth().onAuthStateChanged((user) => {
      clearTimeout(timer);
      unsubscribe();
      finish(user);
    });
  });
  return _authReadyPromise;
}

// ─── Token Getter (deduplicated & cached to avoid per-request STS round trips) ──
async function getToken(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && _cachedToken && now - _cachedTokenAt < 45 * 60 * 1000) {
    return _cachedToken;
  }
  if (_tokenInFlightPromise && !forceRefresh) {
    return _tokenInFlightPromise;
  }

  _tokenInFlightPromise = (async () => {
    try {
      const user = await waitForAuthReady();
      if (user) {
        // Only force-refresh when explicitly retrying after a 401/403
        const token = await user.getIdToken(forceRefresh);
        _cachedToken = token;
        _cachedTokenAt = Date.now();
        localStorage.setItem('stocksense_token', token);
        return token;
      }
    } catch (e) {
      console.warn('Token refresh failed:', e.message);
    }
    return localStorage.getItem('stocksense_token');
  })();

  try {
    return await _tokenInFlightPromise;
  } finally {
    _tokenInFlightPromise = null;
  }
}

// ─── Fetch Wrapper (GET coalescing + 8s read cache invalidated on writes) ───
const _inFlightGets = new Map();
const _getCache = new Map();
const GET_CACHE_TTL_MS = 8000;

async function apiFetch(endpoint, options = {}, _retried = false) {
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    _getCache.clear();
  } else if (!_retried) {
    const cached = _getCache.get(endpoint);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.data;
    }
    if (_inFlightGets.has(endpoint)) {
      return _inFlightGets.get(endpoint);
    }
  }

  const execRequest = async () => {
    const token = await getToken(_retried);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 25000) : null;

    try {
      const response = await fetch(API_BASE + endpoint, {
        ...options,
        signal: controller ? controller.signal : undefined,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': token ? `Bearer ${token}` : '',
          ...options.headers
        }
      });

      // Retry once with a forced Firebase token refresh if the cached token just expired
      if ((response.status === 401 || response.status === 403) && !_retried && typeof firebase !== 'undefined') {
        const currentUser = firebase.auth().currentUser;
        if (currentUser) {
          _cachedToken = null;
          return apiFetch(endpoint, options, true);
        }
      }

      if (!response.ok) {
        const err = await response.json().catch(() => ({ error: 'Request failed' }));
        const msg = err.error || `HTTP ${response.status}`;

        // If token is invalid/expired or user record is missing on a protected page, reset session cleanly
        const isAuthFailure =
          response.status === 401 ||
          (response.status === 403 && /invalid or expired token|not registered|disabled/i.test(msg));
        const onLoginPage = window.location.pathname.endsWith('index.html') || window.location.pathname === '/';
        if (isAuthFailure && !onLoginPage && !endpoint.startsWith('/api/auth/')) {
          localStorage.removeItem('stocksense_token');
          _cachedToken = null;
          _getCache.clear();
          setTimeout(() => window.location.replace('index.html'), 1200);
        }

        throw new Error(msg);
      }

      const data = await response.json();
      if (method === 'GET' && !endpoint.startsWith('/api/auth/')) {
        if (_getCache.size > 40) _getCache.clear();
        _getCache.set(endpoint, { data, expiresAt: Date.now() + GET_CACHE_TTL_MS });
      }
      return data;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  };

  if (method === 'GET' && !_retried) {
    const p = execRequest().finally(() => _inFlightGets.delete(endpoint));
    _inFlightGets.set(endpoint, p);
    return p;
  }
  return execRequest();
}

// ─── API Methods ───────────────────────────────────────────────────────────
const API = {
  auth: {
    register:            (data) => apiFetch('/api/auth/register',                 { method: 'POST', body: JSON.stringify(data) }),
    login:               (data) => apiFetch('/api/auth/login',                    { method: 'POST', body: JSON.stringify(data) }),
    updateProfile:       (data) => apiFetch('/api/auth/profile',                  { method: 'PUT',  body: JSON.stringify(data) }),
    sendResetOtp:        (data) => apiFetch('/api/auth/forgot-password/send-otp', { method: 'POST', body: JSON.stringify(data) }),
    resetPassword:       (data) => apiFetch('/api/auth/forgot-password/reset',    { method: 'POST', body: JSON.stringify(data) })
  },
  products: {
    getAll:  (params) => apiFetch('/api/products' + (params ? '?' + new URLSearchParams(params) : '')),
    add:     (data)   => apiFetch('/api/products',        { method: 'POST',   body: JSON.stringify(data) }),
    update:  (id, data)=> apiFetch(`/api/products/${id}`, { method: 'PUT',    body: JSON.stringify(data) }),
    delete:  (id)     => apiFetch(`/api/products/${id}`,  { method: 'DELETE' })
  },
  inventory: {
    getAll:  ()       => apiFetch('/api/inventory'),
    update:  (id, data)=> apiFetch(`/api/inventory/${id}`, { method: 'PUT', body: JSON.stringify(data) })
  },
  sales: {
    log:    (data) => apiFetch('/api/sales',   { method: 'POST', body: JSON.stringify(data) }),
    getAll: ()     => apiFetch('/api/sales')
  },
  analytics: {
    overview:     () => apiFetch('/api/analytics/overview'),
    deadStock:    () => apiFetch('/api/analytics/dead-stock'),
    lowStock:     () => apiFetch('/api/analytics/low-stock'),
    summary:      () => apiFetch('/api/analytics/summary'),
    salesTrend:   () => apiFetch('/api/analytics/sales-trend'),
    byCategory:   () => apiFetch('/api/analytics/by-category'),
    expiringSoon: () => apiFetch('/api/analytics/expiring-soon')
  },
  bills: {
    getAll: ()         => apiFetch('/api/bills'),
    getOne: (id)       => apiFetch(`/api/bills/${id}`),
    create: (data)     => apiFetch('/api/bills', { method: 'POST', body: JSON.stringify(data) }),
    voidBill: (id)     => apiFetch(`/api/bills/${id}`, { method: 'DELETE' })
  },
  notices: {
    getAll: () => apiFetch('/api/notices'),
    post:   (data) => apiFetch('/api/notices', { method: 'POST', body: JSON.stringify(data) }),
    delete: (id)  => apiFetch(`/api/notices/${id}`, { method: 'DELETE' })
  },
  otp: {
    send:   (data) => apiFetch('/api/auth/send-otp',   { method: 'POST', body: JSON.stringify(data) }),
    verify: (data) => apiFetch('/api/auth/verify-otp', { method: 'POST', body: JSON.stringify(data) })
  },
  reports: {
    sales: (params) => apiFetch('/api/reports/sales' + (params ? '?' + new URLSearchParams(params) : ''))
  },
  seed: () => apiFetch('/api/seed', { method: 'POST' }),
  notifications: {
    getAll:      ()        => apiFetch('/api/notifications'),
    sendEmail:   ()        => apiFetch('/api/notifications/send-email',          { method: 'POST' }),
    dismiss:     (alertId) => apiFetch(`/api/notifications/dismiss/${alertId}`,  { method: 'POST' }),
    dismissAll:  ()        => apiFetch('/api/notifications/dismiss-all',         { method: 'POST' })
  },
  auditLogs: {
    getAll:      (limit = 50) => apiFetch(`/api/audit-logs?limit=${encodeURIComponent(limit)}`)
  }
};
