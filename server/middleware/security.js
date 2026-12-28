/**
 * Security headers & sliding-window rate limiter middleware.
 * Works cleanly in local Node, Electron, and Netlify Serverless Functions.
 */

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  res.setHeader('X-XSS-Protection', '0');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

function createRateLimiter({ windowMs = 60_000, max = 60, keyPrefix = 'global', message = 'Too many requests. Please try again later.' } = {}) {
  const buckets = new Map();

  return (req, res, next) => {
    const now = Date.now();
    const ip = (req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
    const key = `${keyPrefix}:${ip}`;

    let entry = buckets.get(key);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }

    entry.count += 1;
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));

    if (entry.count > max) {
      const retryAfterSec = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfterSec)));
      return res.status(429).json({ error: message });
    }

    // Periodic cleanup to keep memory bounded
    if (buckets.size > 2000) {
      for (const [k, v] of buckets.entries()) {
        if (now > v.resetAt) buckets.delete(k);
      }
    }

    next();
  };
}

function buildCorsOptions() {
  const configuredOrigins = `${process.env.APP_URL || ''},${process.env.CUSTOM_DOMAINS || ''}`
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const allowedOrigins = new Set([
    'https://stocksense-smart-inventory.netlify.app',
    ...configuredOrigins,
  ]);

  return {
    origin(origin, callback) {
      // Allow native mobile/desktop clients (Flutter, Electron file://, curl) that send no Origin
      if (!origin) return callback(null, true);
      if (
        allowedOrigins.has(origin) ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ||
        /^https:\/\/[a-z0-9-]+--stocksense-smart-inventory\.netlify\.app$/i.test(origin) ||
        /^capacitor:\/\/localhost$/i.test(origin)
      ) {
        return callback(null, true);
      }
      return callback(new Error('CORS policy: Origin not allowed'));
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  };
}

module.exports = { securityHeaders, createRateLimiter, buildCorsOptions };
