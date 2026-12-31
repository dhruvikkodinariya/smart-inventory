/**
 * Complete Edge API Router for StockSense on Cloudflare Workers / Pages Functions.
 * Implements all routes, database security rules, PBKDF2 password hashing,
 * unit conversions, product images, audit logs, and scheduled alert digests.
 */
import {
  FirestoreRest,
  FirestoreTimestamp,
  getAuthUserByEmail,
  randomFirestoreId,
  updateAuthUserPassword,
  verifyFirebaseIdToken,
} from './firebaseEdge.js';
import { hashPassword, sanitizeUserForClient, timingSafeEqualBytes } from './passwordEdge.js';
import { convertMeasurement, normalizeUnit, roundMoney, roundQty } from './measurementsEdge.js';
import { sendOtpEmailEdge, sendStockAlertEmailEdge } from './emailEdge.js';

const rateBuckets = new Map();
const bizCache = new Map();

function getEdgeCache(businessId, key) {
  const fullKey = `${businessId}:${key}`;
  const entry = bizCache.get(fullKey);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    bizCache.delete(fullKey);
    return undefined;
  }
  return entry.value;
}

function setEdgeCache(businessId, key, value, ttlMs = 15_000) {
  if (bizCache.size >= 1000) {
    const firstKey = bizCache.keys().next().value;
    if (firstKey !== undefined) bizCache.delete(firstKey);
  }
  bizCache.set(`${businessId}:${key}`, { value, expiresAt: Date.now() + ttlMs });
}

function invalidateEdgeCache(businessId) {
  if (!businessId) return;
  const prefix = `${businessId}:`;
  for (const k of bizCache.keys()) {
    if (k.startsWith(prefix)) bizCache.delete(k);
  }
}

const ALLOWED_PAYMENT_METHODS = new Set(['Cash', 'UPI', 'Card', 'Credit']);

function calculateBillTotals({ lineTotals = [], discountType = 'amount', discountValue = 0, taxPercent = 0 }) {
  const subtotal = roundMoney(lineTotals.reduce((sum, x) => sum + Number(x || 0), 0));
  const rawDiscount = Math.max(0, Number(discountValue) || 0);
  const discountAmount = discountType === 'percent'
    ? roundMoney((subtotal * Math.min(100, rawDiscount)) / 100)
    : roundMoney(Math.min(subtotal, rawDiscount));
  const taxableAmount = roundMoney(Math.max(0, subtotal - discountAmount));
  const cleanTaxPct = Math.min(100, Math.max(0, Number(taxPercent) || 0));
  const taxAmount = roundMoney((taxableAmount * cleanTaxPct) / 100);
  const grandTotal = roundMoney(taxableAmount + taxAmount);

  return {
    subtotal,
    discountType: discountType === 'percent' ? 'percent' : 'amount',
    discountValue: roundQty(rawDiscount, 2),
    discountAmount,
    taxPercent: roundQty(cleanTaxPct, 2),
    taxAmount,
    grandTotal,
  };
}

function generateInvoiceNumber(now = new Date()) {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const bytes = crypto.getRandomValues(new Uint8Array(2));
  const suffix = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `INV-${yyyy}${mm}${dd}-${suffix}`;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function assertValidDocId(id, label = 'ID') {
  if (typeof id !== 'string') throw httpError(400, `Invalid ${label}`);
  const t = id.trim();
  if (!t || t.length > 128 || t.includes('/') || t === '.' || t === '..') {
    throw httpError(400, `Invalid ${label}`);
  }
  return t;
}

function sanitizeText(val, fieldName, { required = true, minLen = 1, maxLen = 160 } = {}) {
  if (val === undefined || val === null || val === '') {
    if (required) throw httpError(400, `${fieldName} is required.`);
    return '';
  }
  if (typeof val !== 'string') throw httpError(400, `${fieldName} must be text.`);
  const cleaned = val.replace(/[\u0000-\u001F\u007F]/g, '').replace(/[<>]/g, '').trim();
  if (required && cleaned.length < minLen) {
    throw httpError(400, `${fieldName} must be at least ${minLen} character(s).`);
  }
  if (cleaned.length > maxLen) {
    throw httpError(400, `${fieldName} cannot exceed ${maxLen} characters.`);
  }
  return cleaned;
}

function parseNumber(val, fieldName, { required = true, min = 0, max = 1e9, integer = false } = {}) {
  if (val === undefined || val === null || val === '') {
    if (required) throw httpError(400, `${fieldName} is required.`);
    return undefined;
  }
  const num = Number(val);
  if (!Number.isFinite(num)) throw httpError(400, `${fieldName} must be a valid number.`);
  if (integer && !Number.isInteger(num)) throw httpError(400, `${fieldName} must be a whole number.`);
  if (num < min || num > max) throw httpError(400, `${fieldName} must be between ${min} and ${max}.`);
  return num;
}

function parseOptionalDate(val, fieldName = 'date') {
  if (!val) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) throw httpError(400, `Invalid ${fieldName}.`);
  return d;
}

function sanitizeImageUrl(val, fieldName = 'Product image') {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val !== 'string') throw httpError(400, `${fieldName} must be a valid image URL or data URI.`);
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (/^https:\/\//i.test(trimmed)) {
    if (trimmed.length > 1000) throw httpError(400, `${fieldName} URL is too long.`);
    return trimmed;
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    if (trimmed.length > 360 * 1024) {
      throw httpError(400, `${fieldName} is too large. Please choose a smaller image (under 350 KB).`);
    }
    return trimmed;
  }
  throw httpError(400, `${fieldName} must be an HTTPS image URL or PNG/JPEG/WEBP/GIF data image.`);
}

function generateSecureOtp() {
  const arr = crypto.getRandomValues(new Uint32Array(1));
  return String(100000 + (arr[0] % 900000));
}

function generateJoinCode(businessName) {
  const prefix = (businessName || 'BZ').replace(/[^A-Za-z0-9]/g, '').substring(0, 2).toUpperCase() || 'BZ';
  const bytes = crypto.getRandomValues(new Uint8Array(2));
  const suffix = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `${prefix}-${suffix}`;
}

function constantTimeStringMatch(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const enc = new TextEncoder();
  return timingSafeEqualBytes(enc.encode(a), enc.encode(b));
}

function checkRateLimit(ip, keyPrefix, windowMs, max, message) {
  const now = Date.now();
  const key = `${keyPrefix}:${ip}`;
  let entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(key, entry);
  }
  entry.count += 1;
  if (rateBuckets.size > 1500) {
    for (const [k, v] of rateBuckets.entries()) {
      if (now > v.resetAt) rateBuckets.delete(k);
    }
  }
  if (entry.count > max) {
    throw httpError(429, message);
  }
}

function timestampToMs(ts, fallbackMs = Date.now()) {
  if (!ts) return fallbackMs;
  if (typeof ts._seconds === 'number') return ts._seconds * 1000;
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  const parsed = Date.parse(ts);
  return Number.isNaN(parsed) ? fallbackMs : parsed;
}

function buildSecurityHeaders(request, env) {
  const origin = request.headers.get('origin') || '';
  const requestOrigin = new URL(request.url).origin;
  const extraOrigins = new Set(
    `${env.APP_URL || ''},${env.CUSTOM_DOMAINS || ''}`
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
  const allowed = !origin ||
    origin === requestOrigin ||
    extraOrigins.has(origin) ||
    /^https:\/\/[a-z0-9-]+\.(pages\.dev|workers\.dev)$/i.test(origin) ||
    /^https:\/\/([a-z0-9-]+--)?stocksense-smart-inventory\.netlify\.app$/i.test(origin) ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);

  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  });

  if (allowed && origin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    headers.set('Vary', 'Origin');
  }
  return { headers, corsAllowed: allowed };
}

function jsonResp(data, status, headers) {
  return new Response(JSON.stringify(data), { status, headers });
}

async function readJsonBody(request) {
  const cl = Number(request.headers.get('content-length') || 0);
  if (cl > 5 * 1024 * 1024) throw httpError(413, 'Payload too large.');
  const txt = await request.text();
  if (txt.length > 5 * 1024 * 1024) throw httpError(413, 'Payload too large.');
  if (!txt) return {};
  try {
    return JSON.parse(txt);
  } catch {
    throw httpError(400, 'Invalid JSON body.');
  }
}

async function logAudit(db, businessId, { action, resourceType, resourceId = null, actor = {}, details = {}, ip = null }) {
  if (!businessId) return;
  try {
    await db.addDoc(`businesses/${businessId}/auditLogs`, {
      action,
      resourceType,
      resourceId,
      actorUid: actor.uid || 'system',
      actorEmail: actor.email || '',
      actorName: actor.name || '',
      actorRole: actor.role || 'System',
      details,
      ip: ip ? String(ip).slice(0, 64) : null,
      createdAt: FirestoreTimestamp.now(),
    });
  } catch (err) {
    console.warn(JSON.stringify({ event: 'audit_log_failed', error: err.message }));
  }
}

async function authenticateRequest(request, db, env) {
  const authHeader = request.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw httpError(401, 'Unauthorized: No token provided');
  }
  const token = authHeader.slice(7).trim();
  let decoded;
  try {
    decoded = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID);
  } catch (err) {
    throw httpError(403, 'Forbidden: Invalid or expired token');
  }

  const uid = decoded.uid;
  const cachedUser = getEdgeCache('__auth__', uid);
  if (cachedUser) return cachedUser;

  const userDoc = await db.getDoc(`users/${uid}`);
  if (!userDoc) {
    throw httpError(403, 'Forbidden: User not registered. Please register first.');
  }
  if (userDoc.disabled === true) {
    throw httpError(403, 'Forbidden: Account has been disabled by administrator.');
  }

  if (!userDoc.businessId) {
    const businessId = randomFirestoreId();
    const joinCode = generateJoinCode(userDoc.name || 'MY');
    const now = FirestoreTimestamp.now();
    await db.commitWrites([
      db.makeWrite({
        type: 'set',
        path: `businesses/${businessId}`,
        data: {
          businessName: `${userDoc.name || 'My'}'s Business`,
          ownerId: uid,
          joinCode,
          createdAt: now,
          autoMigrated: true,
        },
      }),
      db.makeWrite({
        type: 'update',
        path: `users/${uid}`,
        data: { businessId, role: userDoc.role || 'Admin' },
      }),
    ]);
    userDoc.businessId = businessId;
  }

  const resolvedUser = {
    uid,
    email: userDoc.email || decoded.email || '',
    role: userDoc.role || 'Manager',
    name: userDoc.name || '',
    businessId: userDoc.businessId,
  };
  setEdgeCache('__auth__', uid, resolvedUser, 45_000);
  return resolvedUser;
}

function requireRole(user, allowed) {
  if (!user?.role || !allowed.includes(user.role)) {
    throw httpError(403, `Forbidden: Requires one of these roles: ${allowed.join(', ')}`);
  }
}

async function generateAlerts(db, businessId) {
  const items = await db.query(`businesses/${businessId}/inventory`);
  const nowMs = Date.now();
  const in7days = nowMs + 7 * 86400000;
  const in30days = nowMs + 30 * 86400000;
  const cutoff90 = nowMs - 90 * 86400000;
  const alerts = [];

  for (const item of items) {
    const name = item.productName || 'Unknown Product';
    if (item.expiryDate) {
      const expiryMs = timestampToMs(item.expiryDate, NaN);
      if (!Number.isNaN(expiryMs)) {
        const daysLeft = Math.ceil((expiryMs - nowMs) / 86400000);
        if (expiryMs < nowMs) {
          alerts.push({
            id: `expiry-expired-${item.id}`,
            type: 'expiry',
            severity: 'expired',
            icon: '⛔',
            title: 'Product Expired',
            message: `${name} expired ${Math.abs(daysLeft)} day(s) ago. Remove from shelf immediately.`,
            productId: item.id,
            productName: name,
            category: item.categoryName || '—',
            stock: item.currentStock,
            daysLeft,
            createdAt: nowMs,
          });
        } else if (expiryMs <= in7days) {
          alerts.push({
            id: `expiry-critical-${item.id}`,
            type: 'expiry',
            severity: 'critical',
            icon: '🔴',
            title: 'Expiring Very Soon',
            message: `${name} expires in ${daysLeft} day(s). Take immediate action.`,
            productId: item.id,
            productName: name,
            category: item.categoryName || '—',
            stock: item.currentStock,
            daysLeft,
            createdAt: nowMs,
          });
        } else if (expiryMs <= in30days) {
          alerts.push({
            id: `expiry-warning-${item.id}`,
            type: 'expiry',
            severity: 'warning',
            icon: '🟡',
            title: 'Expiring Soon',
            message: `${name} expires in ${daysLeft} day(s). Consider running a promotion.`,
            productId: item.id,
            productName: name,
            category: item.categoryName || '—',
            stock: item.currentStock,
            daysLeft,
            createdAt: nowMs,
          });
        }
      }
    }

    if (item.currentStock > 0 && item.currentStock <= item.reorderLevel) {
      alerts.push({
        id: `lowstock-${item.id}`,
        type: 'low_stock',
        severity: 'warning',
        icon: '⚠️',
        title: 'Low Stock Alert',
        message: `${name} has only ${item.currentStock} ${item.unit || 'unit(s)'} left (reorder level: ${item.reorderLevel} ${item.unit || 'unit(s)'}). Time to reorder.`,
        productId: item.id,
        productName: name,
        category: item.categoryName || '—',
        stock: item.currentStock,
        reorderLevel: item.reorderLevel,
        createdAt: nowMs,
      });
    }

    if (item.currentStock === 0) {
      alerts.push({
        id: `outofstock-${item.id}`,
        type: 'out_of_stock',
        severity: 'critical',
        icon: '🚫',
        title: 'Out of Stock',
        message: `${name} is completely out of stock. Reorder immediately to avoid lost sales.`,
        productId: item.id,
        productName: name,
        category: item.categoryName || '—',
        stock: 0,
        createdAt: nowMs,
      });
    }

    if (item.currentStock > 0 && item.lastSaleAt) {
      const lastSaleMs = timestampToMs(item.lastSaleAt, nowMs);
      if (lastSaleMs < cutoff90) {
        const daysInactive = Math.floor((nowMs - lastSaleMs) / 86400000);
        const capitalLocked = item.currentStock * (item.costPrice || 0);
        alerts.push({
          id: `deadstock-${item.id}`,
          type: 'dead_stock',
          severity: 'info',
          icon: '📦',
          title: 'Dead Stock Detected',
          message: `${name} has not sold in ${daysInactive} days with ${item.currentStock} units sitting idle (₹${capitalLocked.toLocaleString('en-IN')} locked).`,
          productId: item.id,
          productName: name,
          category: item.categoryName || '—',
          stock: item.currentStock,
          daysInactive,
          capitalLocked,
          createdAt: nowMs,
        });
      }
    }
  }

  const order = { expired: 0, critical: 1, warning: 2, info: 3 };
  alerts.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
  return alerts;
}

function buildAlertSummary(alerts) {
  const mapItem = (a) => ({
    productName: a.productName,
    categoryName: a.category,
    currentStock: a.stock,
    daysLeft: a.daysLeft,
    daysInactive: a.daysInactive,
  });
  return {
    expired: alerts.filter((a) => a.severity === 'expired').map(mapItem),
    critical: alerts.filter((a) => a.type === 'expiry' && a.severity === 'critical').map(mapItem),
    lowStock: alerts.filter((a) => a.type === 'low_stock' || a.type === 'out_of_stock').map(mapItem),
    deadStock: alerts.filter((a) => a.type === 'dead_stock').map(mapItem),
  };
}

export async function runScheduledAlertEmails(env) {
  const db = new FirestoreRest(env);
  const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const summary = { date: todayKey, checked: 0, sent: 0, skipped: 0, failed: 0 };

  const businesses = await db.query('businesses');
  for (const biz of businesses) {
    summary.checked += 1;
    if (biz.lastAlertEmailSentDate === todayKey) {
      summary.skipped += 1;
      continue;
    }
    const alerts = await generateAlerts(db, biz.id);
    const alertSummary = buildAlertSummary(alerts);
    const total =
      alertSummary.expired.length +
      alertSummary.critical.length +
      alertSummary.lowStock.length +
      alertSummary.deadStock.length;
    if (total === 0) {
      summary.skipped += 1;
      continue;
    }

    const users = await db.query('users', { wheres: [['businessId', '==', biz.id]] });
    const recipients = users.filter((u) => u.email && (u.role === 'Admin' || u.role === 'Manager'));
    if (recipients.length === 0) {
      summary.skipped += 1;
      continue;
    }

    let sentReal = false;
    for (const r of recipients) {
      const res = await sendStockAlertEmailEdge(r.email, r.name || r.role, alertSummary, biz.businessName || 'Your Store', env);
      if (res?.usingReal) sentReal = true;
    }

    if (sentReal) {
      await db.updateDoc(`businesses/${biz.id}`, {
        lastAlertEmailSentDate: todayKey,
        lastAlertEmailSentAt: FirestoreTimestamp.now(),
      });
      summary.sent += 1;
    } else {
      summary.failed += 1;
    }
  }

  console.log(JSON.stringify({ event: 'scheduled_alerts_complete', ...summary }));
  return summary;
}

function buildSeedProducts() {
  const now = Date.now();
  const D = 86400000;
  const daysFromNow = (n) => new Date(now + n * D);
  const daysAgo = (n) => new Date(now - n * D);
  const deadCutoff = now - 130 * D;

  const list = [
    { name: 'Sugar (Loose 20kg Bag)', cat: 'Food & Beverage', unit: 'kg', cp: 38, up: 46, stock: 20, reorder: 5, expiry: daysFromNow(300) },
    { name: 'Basmati Rice 5kg', cat: 'Food & Beverage', unit: 'kg', cp: 90, up: 120, stock: 40, reorder: 10, expiry: daysAgo(3) },
    { name: 'Greek Yogurt 400g', cat: 'Food & Beverage', unit: 'pack', cp: 90, up: 130, expiry: daysAgo(1) },
    { name: 'Fresh Milk 1L', cat: 'Food & Beverage', unit: 'L', cp: 48, up: 65, expiry: daysFromNow(2) },
    { name: 'Paneer 200g', cat: 'Food & Beverage', unit: 'pack', cp: 75, up: 105, expiry: daysFromNow(5) },
    { name: 'Tea Leaves (Loose)', cat: 'Food & Beverage', unit: 'kg', cp: 360, up: 480, stock: 12, reorder: 3, expiry: daysFromNow(6) },
    { name: 'Refined Cooking Oil', cat: 'Food & Beverage', unit: 'L', cp: 120, up: 150, stock: 25, reorder: 5, expiry: daysFromNow(18) },
    { name: 'Toor Dal (Loose)', cat: 'Food & Beverage', unit: 'kg', cp: 110, up: 145, stock: 30, reorder: 8, expiry: daysFromNow(25) },
    { name: 'Coffee Powder 200g', cat: 'Food & Beverage', unit: 'pack', cp: 250, up: 350, expiry: daysFromNow(12) },
    { name: 'Butter 500g', cat: 'Food & Beverage', unit: 'pack', cp: 220, up: 275, expiry: daysFromNow(45) },
    { name: 'Honey 500g', cat: 'Food & Beverage', unit: 'bottle', cp: 190, up: 260, expiry: daysFromNow(180), isDead: true },
    { name: 'Olive Oil 1L', cat: 'Food & Beverage', unit: 'L', cp: 550, up: 750, expiry: daysFromNow(210), isLow: true },
    { name: 'Paracetamol 650mg (15 Tabs)', cat: 'Pharmaceuticals & Healthcare', unit: 'pack', cp: 30, up: 45, expiry: daysAgo(5) },
    { name: 'Cough Relief Syrup 100ml', cat: 'Pharmaceuticals & Healthcare', unit: 'bottle', cp: 85, up: 125, expiry: daysFromNow(3) },
    { name: 'Vitamin C & Zinc Chewables', cat: 'Pharmaceuticals & Healthcare', unit: 'pack', cp: 120, up: 175, expiry: daysFromNow(6) },
    { name: 'Antiseptic Liquid 250ml', cat: 'Pharmaceuticals & Healthcare', unit: 'bottle', cp: 95, up: 140, expiry: daysFromNow(15) },
    { name: 'Pain Relief Gel 30g', cat: 'Pharmaceuticals & Healthcare', unit: 'pack', cp: 110, up: 160, expiry: daysFromNow(22) },
    { name: 'Lubricant Eyedrops 10ml', cat: 'Pharmaceuticals & Healthcare', unit: 'bottle', cp: 135, up: 195, expiry: daysFromNow(10) },
    { name: 'Calcium + D3 Tablets (30s)', cat: 'Pharmaceuticals & Healthcare', unit: 'pack', cp: 160, up: 230, expiry: daysFromNow(50) },
    { name: 'Digestive Enzyme Syrup 200ml', cat: 'Pharmaceuticals & Healthcare', unit: 'bottle', cp: 105, up: 155, expiry: daysFromNow(75) },
    { name: 'Multivitamin Softgels (60s)', cat: 'Pharmaceuticals & Healthcare', unit: 'pack', cp: 280, up: 390, expiry: daysFromNow(160) },
    { name: 'Hand Sanitizer 500ml', cat: 'Pharmaceuticals & Healthcare', unit: 'bottle', cp: 140, up: 210, expiry: daysFromNow(190), isDead: true },
    { name: 'Antacid Gel 170ml', cat: 'Pharmaceuticals & Healthcare', unit: 'bottle', cp: 70, up: 110, expiry: daysFromNow(220) },
    { name: 'Glucose Energy Drink 500g', cat: 'Pharmaceuticals & Healthcare', unit: 'pack', cp: 90, up: 135, expiry: daysFromNow(240), isLow: true },
    { name: 'Aloe Vera Soothing Gel 200g', cat: 'Personal Care & Cosmetics', unit: 'pack', cp: 110, up: 165, expiry: daysAgo(2) },
    { name: 'Sunscreen Lotion SPF 50 100ml', cat: 'Personal Care & Cosmetics', unit: 'bottle', cp: 290, up: 420, expiry: daysFromNow(4) },
    { name: 'Vitamin E Face Cream 100g', cat: 'Personal Care & Cosmetics', unit: 'pack', cp: 180, up: 260, expiry: daysFromNow(7) },
    { name: 'Herbal Shampoo 250ml', cat: 'Personal Care & Cosmetics', unit: 'bottle', cp: 150, up: 225, expiry: daysFromNow(16) },
    { name: 'Organic Face Wash 150ml', cat: 'Personal Care & Cosmetics', unit: 'bottle', cp: 130, up: 195, expiry: daysFromNow(24) },
    { name: 'Rose Water Toner 200ml', cat: 'Personal Care & Cosmetics', unit: 'bottle', cp: 90, up: 140, expiry: daysFromNow(20) },
    { name: 'Nourishing Body Lotion 400ml', cat: 'Personal Care & Cosmetics', unit: 'bottle', cp: 210, up: 310, expiry: daysFromNow(65) },
    { name: 'Lip Balm with Shea Butter', cat: 'Personal Care & Cosmetics', unit: 'pcs', cp: 60, up: 95, expiry: daysFromNow(85) },
    { name: 'Exfoliating Coffee Scrub 100g', cat: 'Personal Care & Cosmetics', unit: 'pack', cp: 175, up: 250, expiry: daysFromNow(170) },
    { name: 'Herbal Hair Vitalizer Oil 200ml', cat: 'Personal Care & Cosmetics', unit: 'bottle', cp: 230, up: 330, expiry: daysFromNow(200), isDead: true },
    { name: 'Hydrating Clay Face Mask 100g', cat: 'Personal Care & Cosmetics', unit: 'pack', cp: 160, up: 240, expiry: daysFromNow(230) },
    { name: 'Tea Tree Blemish Serum 30ml', cat: 'Personal Care & Cosmetics', unit: 'bottle', cp: 320, up: 480, expiry: daysFromNow(250), isLow: true },
  ];

  return list.map((p) => {
    const reorderLevel = p.reorder ?? 15;
    let stock = p.stock ?? (Math.floor(Math.random() * 50) + 20);
    let lastSaleAtMillis = now - Math.random() * 10 * D;
    if (p.isDead) {
      lastSaleAtMillis = deadCutoff - Math.random() * 20 * D;
    } else if (p.isLow) {
      stock = Math.floor(Math.random() * reorderLevel) + 1;
    }
    return {
      name: p.name,
      categoryName: p.cat,
      categoryId: p.cat.toLowerCase().replace(/\s+/g, '-').replace('&', 'and'),
      unit: p.unit || 'pcs',
      costPrice: p.cp,
      unitPrice: p.up,
      reorderLevel,
      initialStock: stock,
      lastSaleAtMillis,
      expiry: p.expiry || null,
    };
  });
}

export async function handleApiRequest(request, env, ctx) {
  const { headers, corsAllowed } = buildSecurityHeaders(request, env);
  if (!corsAllowed) {
    return jsonResp({ error: 'CORS policy: Origin not allowed' }, 403, headers);
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method.toUpperCase();
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';
  const db = new FirestoreRest(env);

  try {
    checkRateLimit(ip, 'api', 60_000, 180, 'Too many requests. Please try again later.');

    // ── HEALTH ────────────────────────────────────────────────────────────
    if (path === '/api/health' && method === 'GET') {
      return jsonResp({ ok: true, runtime: 'cloudflare-workers' }, 200, headers);
    }

    // ── AUTH ROUTES ───────────────────────────────────────────────────────
    if (path === '/api/auth/send-otp' && method === 'POST') {
      checkRateLimit(ip, 'otp-send', 15 * 60_000, 10, 'Too many OTP requests. Wait 15 minutes.');
      const body = await readJsonBody(request);
      const normalizedEmail = (body.email || '').trim().toLowerCase();
      if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        throw httpError(400, 'A valid email address is required.');
      }

      const existing = await db.getDoc(`otpStore/${normalizedEmail}`);
      if (existing?.lastSentAt && Date.now() - existing.lastSentAt < 30_000) {
        const waitSec = Math.ceil((30_000 - (Date.now() - existing.lastSentAt)) / 1000);
        throw httpError(429, `Please wait ${waitSec}s before requesting another OTP.`);
      }

      const otp = generateSecureOtp();
      const nowMs = Date.now();
      const safeName = sanitizeText(body.name || 'User', 'Name', { required: false, maxLen: 80 }) || 'User';

      await db.setDoc(`otpStore/${normalizedEmail}`, {
        otp,
        expiresAt: nowMs + 10 * 60 * 1000,
        lastSentAt: nowMs,
        attempts: 0,
        verified: false,
        email: normalizedEmail,
        createdAt: FirestoreTimestamp.now(),
      });

      const result = await sendOtpEmailEdge(normalizedEmail, otp, safeName, 'register', env);
      return jsonResp({
        message: result.usingReal ? 'OTP sent to your email. Check your inbox!' : 'Real email delivery unavailable — see configuration notice.',
        previewUrl: result.previewUrl || null,
        testMode: !result.usingReal,
        smtpError: result.smtpError || null,
      }, 200, headers);
    }

    if (path === '/api/auth/verify-otp' && method === 'POST') {
      checkRateLimit(ip, 'otp-verify', 15 * 60_000, 20, 'Too many verification attempts.');
      const body = await readJsonBody(request);
      const normalizedEmail = (body.email || '').trim().toLowerCase();
      if (!normalizedEmail || !body.otp) throw httpError(400, 'Email and OTP are required.');

      const otpDoc = await db.getDoc(`otpStore/${normalizedEmail}`);
      if (!otpDoc) throw httpError(400, 'No OTP found for this email. Please request a new OTP.');
      if (Date.now() > otpDoc.expiresAt) {
        await db.deleteDoc(`otpStore/${normalizedEmail}`);
        throw httpError(400, 'OTP has expired. Please request a new one.');
      }
      if ((otpDoc.attempts || 0) >= 5) {
        await db.deleteDoc(`otpStore/${normalizedEmail}`);
        throw httpError(429, 'Too many invalid OTP attempts. Please request a new OTP.');
      }
      if (!constantTimeStringMatch(String(body.otp).trim(), String(otpDoc.otp || ''))) {
        await db.setDoc(`otpStore/${normalizedEmail}`, { attempts: (otpDoc.attempts || 0) + 1 }, { merge: true });
        throw httpError(400, `Invalid OTP. ${Math.max(0, 4 - (otpDoc.attempts || 0))} attempt(s) remaining.`);
      }

      await db.setDoc(`otpStore/${normalizedEmail}`, { verified: true, attempts: 0 }, { merge: true });
      return jsonResp({ message: 'Email verified successfully!', verified: true }, 200, headers);
    }

    if (path === '/api/auth/forgot-password/send-otp' && method === 'POST') {
      checkRateLimit(ip, 'otp-send', 15 * 60_000, 10, 'Too many OTP requests. Wait 15 minutes.');
      const body = await readJsonBody(request);
      const normalizedEmail = (body.email || '').trim().toLowerCase();
      if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        throw httpError(400, 'Please enter a valid email address.');
      }

      const fbUser = await getAuthUserByEmail(normalizedEmail, env);
      if (!fbUser) throw httpError(404, 'No account found with this email address.');
      const userDoc = await db.getDoc(`users/${fbUser.uid}`);
      if (userDoc?.disabled === true) throw httpError(403, 'Account has been disabled by administrator.');

      const resetDocPath = `otpStore/reset:${normalizedEmail}`;
      const existing = await db.getDoc(resetDocPath);
      if (existing?.lastSentAt && Date.now() - existing.lastSentAt < 30_000) {
        const waitSec = Math.ceil((30_000 - (Date.now() - existing.lastSentAt)) / 1000);
        throw httpError(429, `Please wait ${waitSec}s before requesting another OTP.`);
      }

      const otp = generateSecureOtp();
      const nowMs = Date.now();
      await db.setDoc(resetDocPath, {
        otp,
        expiresAt: nowMs + 10 * 60 * 1000,
        lastSentAt: nowMs,
        attempts: 0,
        purpose: 'password_reset',
        email: normalizedEmail,
        createdAt: FirestoreTimestamp.now(),
      });

      const userName = userDoc?.name || fbUser.displayName || 'User';
      const result = await sendOtpEmailEdge(normalizedEmail, otp, userName, 'password_reset', env);
      return jsonResp({
        message: result.usingReal ? 'Password reset OTP sent to your email.' : 'Real email delivery unavailable — see configuration notice.',
        previewUrl: result.previewUrl || null,
        testMode: !result.usingReal,
        smtpError: result.smtpError || null,
      }, 200, headers);
    }

    if (path === '/api/auth/forgot-password/reset' && method === 'POST') {
      checkRateLimit(ip, 'otp-verify', 15 * 60_000, 20, 'Too many attempts.');
      const body = await readJsonBody(request);
      const normalizedEmail = (body.email || '').trim().toLowerCase();
      const { otp, newPassword } = body;
      if (!normalizedEmail || !otp || !newPassword) {
        throw httpError(400, 'Email, OTP, and new password are required.');
      }
      if (typeof newPassword !== 'string' || newPassword.length < 6 || newPassword.length > 128) {
        throw httpError(400, 'New password must be between 6 and 128 characters.');
      }

      const resetDocPath = `otpStore/reset:${normalizedEmail}`;
      const otpDoc = await db.getDoc(resetDocPath);
      if (!otpDoc) throw httpError(400, 'No reset OTP found. Please request a new reset code.');
      if (Date.now() > otpDoc.expiresAt) {
        await db.deleteDoc(resetDocPath);
        throw httpError(400, 'Reset OTP has expired. Please request a new one.');
      }
      if ((otpDoc.attempts || 0) >= 5) {
        await db.deleteDoc(resetDocPath);
        throw httpError(429, 'Too many invalid attempts. Please request a new OTP.');
      }
      if (!constantTimeStringMatch(String(otp).trim(), String(otpDoc.otp || ''))) {
        await db.setDoc(resetDocPath, { attempts: (otpDoc.attempts || 0) + 1 }, { merge: true });
        throw httpError(400, `Invalid OTP. ${Math.max(0, 4 - (otpDoc.attempts || 0))} attempt(s) remaining.`);
      }

      const fbUser = await getAuthUserByEmail(normalizedEmail, env);
      if (!fbUser) throw httpError(404, 'Account not found.');

      const passwordHash = await hashPassword(newPassword);
      const now = FirestoreTimestamp.now();
      await updateAuthUserPassword(fbUser.uid, newPassword, env);

      const userDoc = await db.getDoc(`users/${fbUser.uid}`);
      if (userDoc) {
        await db.setDoc(`users/${fbUser.uid}`, { passwordHash, passwordUpdatedAt: now }, { merge: true });
        if (userDoc.businessId) {
          await logAudit(db, userDoc.businessId, {
            action: 'PASSWORD_RESET',
            resourceType: 'user',
            resourceId: fbUser.uid,
            actor: { uid: fbUser.uid, email: normalizedEmail, name: userDoc.name || '', role: userDoc.role || 'Manager' },
            details: { method: 'email_otp' },
            ip,
          });
        }
      }

      await db.deleteDoc(resetDocPath).catch(() => {});
      return jsonResp({ message: 'Password reset successfully! You can now sign in with your new password.' }, 200, headers);
    }

    if (path === '/api/auth/register' && method === 'POST') {
      checkRateLimit(ip, 'auth-action', 15 * 60_000, 30, 'Too many authentication attempts.');
      const body = await readJsonBody(request);
      const { idToken, name, email, password, role, adminCode, businessName, joinCode } = body;
      const normalizedEmail = (email || '').trim().toLowerCase();
      if (!idToken || !name || !normalizedEmail) throw httpError(400, 'Missing required fields');

      const cleanName = sanitizeText(name, 'Name', { maxLen: 80 });
      const passwordHash = password ? await hashPassword(password) : null;

      const otpDoc = await db.getDoc(`otpStore/${normalizedEmail}`);
      if (!otpDoc || !otpDoc.verified) {
        throw httpError(403, 'Email not verified. Please complete OTP verification first.');
      }

      const decoded = await verifyFirebaseIdToken(idToken, env.FIREBASE_PROJECT_ID);
      const uid = decoded.uid;
      if (decoded.email && decoded.email.trim().toLowerCase() !== normalizedEmail) {
        throw httpError(403, 'Authenticated email does not match OTP-verified email.');
      }

      const existingUser = await db.getDoc(`users/${uid}`);
      if (existingUser) throw httpError(409, 'Account is already registered. Please sign in instead.');

      if (role === 'Admin') {
        if (!adminCode || !constantTimeStringMatch(String(adminCode), String(env.ADMIN_SECRET_CODE || ''))) {
          throw httpError(403, 'Invalid Admin code. Contact your system administrator.');
        }
        const cleanBizName = sanitizeText(businessName, 'Business name', { maxLen: 100 });
        const businessId = randomFirestoreId();
        const code = generateJoinCode(cleanBizName);
        const now = FirestoreTimestamp.now();

        const userData = {
          uid,
          name: cleanName,
          email: normalizedEmail,
          role: 'Admin',
          businessId,
          ...(passwordHash ? { passwordHash, passwordUpdatedAt: now } : {}),
          createdAt: now,
        };

        await db.commitWrites([
          db.makeWrite({
            type: 'set',
            path: `businesses/${businessId}`,
            data: { businessName: cleanBizName, ownerId: uid, joinCode: code, createdAt: now },
          }),
          db.makeWrite({ type: 'set', path: `users/${uid}`, data: userData }),
        ]);
        await db.deleteDoc(`otpStore/${normalizedEmail}`).catch(() => {});
        await logAudit(db, businessId, {
          action: 'BUSINESS_CREATED',
          resourceType: 'business',
          resourceId: businessId,
          actor: userData,
          details: { businessName: cleanBizName },
          ip,
        });

        return jsonResp({
          message: 'Business created & Admin registered',
          user: sanitizeUserForClient(userData),
          businessId,
          businessName: cleanBizName,
          joinCode: code,
        }, 200, headers);
      }

      if (role === 'Manager') {
        if (!joinCode || !joinCode.trim()) throw httpError(400, 'Business Join Code is required to join a business.');
        const matches = await db.query('businesses', {
          wheres: [['joinCode', '==', joinCode.trim().toUpperCase()]],
          limit: 1,
        });
        if (matches.length === 0) throw httpError(404, 'Invalid Join Code. Ask your Admin for the correct code.');

        const biz = matches[0];
        const now = FirestoreTimestamp.now();
        const userData = {
          uid,
          name: cleanName,
          email: normalizedEmail,
          role,
          businessId: biz.id,
          ...(passwordHash ? { passwordHash, passwordUpdatedAt: now } : {}),
          createdAt: now,
        };

        await db.setDoc(`users/${uid}`, userData);
        await db.deleteDoc(`otpStore/${normalizedEmail}`).catch(() => {});
        await logAudit(db, biz.id, {
          action: 'MANAGER_JOINED',
          resourceType: 'user',
          resourceId: uid,
          actor: userData,
          details: { email: normalizedEmail },
          ip,
        });

        return jsonResp({
          message: `${role} registered & joined business`,
          user: sanitizeUserForClient(userData),
          businessId: biz.id,
          businessName: biz.businessName || '',
        }, 200, headers);
      }

      throw httpError(400, 'Role must be Admin or Manager.');
    }

    if (path === '/api/auth/login' && method === 'POST') {
      checkRateLimit(ip, 'auth-action', 15 * 60_000, 30, 'Too many login attempts.');
      const body = await readJsonBody(request);
      if (!body.idToken) throw httpError(400, 'Missing idToken');

      const decoded = await verifyFirebaseIdToken(body.idToken, env.FIREBASE_PROJECT_ID);
      const userDoc = await db.getDoc(`users/${decoded.uid}`);
      if (!userDoc) throw httpError(404, 'User not found. Please register first.');
      if (userDoc.disabled === true) throw httpError(403, 'Account has been disabled by administrator.');

      if (!userDoc.passwordHash && typeof body.password === 'string' && body.password.length >= 6) {
        const passwordHash = await hashPassword(body.password);
        await db.setDoc(`users/${decoded.uid}`, { passwordHash, passwordUpdatedAt: FirestoreTimestamp.now() }, { merge: true });
      }

      const bizDoc = await db.getDoc(`businesses/${userDoc.businessId}`);
      return jsonResp({
        message: 'Login successful',
        user: sanitizeUserForClient(userDoc),
        businessId: userDoc.businessId,
        businessName: bizDoc?.businessName || '',
        joinCode: userDoc.role === 'Admin' ? bizDoc?.joinCode : undefined,
      }, 200, headers);
    }

    if (path === '/api/auth/profile' && method === 'PUT') {
      const authHeader = request.headers.get('authorization') || '';
      if (!authHeader.startsWith('Bearer ')) throw httpError(401, 'Unauthorized');
      const decoded = await verifyFirebaseIdToken(authHeader.slice(7).trim(), env.FIREBASE_PROJECT_ID);
      const body = await readJsonBody(request);
      const { photoURL, name } = body;
      if (photoURL && photoURL.length > 4 * 1024 * 1024) {
        throw httpError(413, 'Image too large. Please use a smaller photo.');
      }
      const updates = {};
      if (photoURL !== undefined) {
        if (photoURL !== '' && photoURL !== null && !/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(photoURL) && !/^https:\/\//i.test(photoURL)) {
          throw httpError(400, 'Invalid profile image format.');
        }
        updates.photoURL = photoURL;
      }
      if (name && name.trim()) updates.name = sanitizeText(name, 'Name', { maxLen: 80 });
      if (Object.keys(updates).length === 0) throw httpError(400, 'Nothing to update.');

      await db.updateDoc(`users/${decoded.uid}`, updates);
      invalidateEdgeCache('__auth__');
      const freshUser = await db.getDoc(`users/${decoded.uid}`);
      return jsonResp({ message: 'Profile updated', user: sanitizeUserForClient(freshUser) }, 200, headers);
    }

    // ── AUTHENTICATED ROUTES BELOW ────────────────────────────────────────
    const user = await authenticateRequest(request, db, env);
    const { businessId } = user;

    // ── PRODUCTS ──────────────────────────────────────────────────────────
    if (path === '/api/products' && method === 'GET') {
      const category = url.searchParams.get('category');
      const search = url.searchParams.get('search');
      let items = getEdgeCache(businessId, 'products:all');
      if (!items) {
        items = await db.query(`businesses/${businessId}/inventory`);
        setEdgeCache(businessId, 'products:all', items, 20_000);
      }
      if (category) items = items.filter((i) => i.categoryName === category);
      if (search) {
        const s = search.toLowerCase();
        items = items.filter((i) => (i.productName || '').toLowerCase().includes(s));
      }
      return jsonResp(items, 200, headers);
    }

    if (path === '/api/products' && method === 'POST') {
      requireRole(user, ['Admin', 'Manager']);
      const body = await readJsonBody(request);
      const cleanName = sanitizeText(body.name, 'Product name', { maxLen: 120 });
      const cleanCatName = sanitizeText(body.categoryName, 'Category name', { maxLen: 80 });
      const cleanCatId = sanitizeText(body.categoryId || cleanCatName.toLowerCase().replace(/\s+/g, '-'), 'Category ID', { required: false, maxLen: 80 }) || 'general';
      const cleanBatch = sanitizeText(body.batchNumber || 'BATCH-1', 'Batch number', { required: false, maxLen: 40 }) || 'BATCH-1';
      const validUnit = normalizeUnit(body.unit, 'pcs');
      if (!validUnit) throw httpError(400, 'Invalid measurement unit.');
      const cleanImageUrl = sanitizeImageUrl(body.imageUrl, 'Product image');
      const validUnitPrice = parseNumber(body.unitPrice, 'Unit price', { min: 0 });
      const validCostPrice = parseNumber(body.costPrice, 'Cost price', { min: 0 });
      const validReorder = roundQty(parseNumber(body.reorderLevel, 'Reorder level', { min: 0 }), 3);
      const validStock = roundQty(parseNumber(body.initialStock ?? 0, 'Initial stock', { required: false, min: 0 }) ?? 0, 3);
      const parsedExp = parseOptionalDate(body.expiryDate, 'expiry date');

      const newId = randomFirestoreId();
      const now = FirestoreTimestamp.now();
      const expDate = parsedExp ? FirestoreTimestamp.fromDate(parsedExp) : null;

      await db.commitWrites([
        db.makeWrite({
          type: 'set',
          path: `businesses/${businessId}/products/${newId}`,
          data: {
            name: cleanName,
            categoryId: cleanCatId,
            categoryName: cleanCatName,
            unit: validUnit,
            imageUrl: cleanImageUrl,
            unitPrice: validUnitPrice,
            costPrice: validCostPrice,
            reorderLevel: validReorder,
            createdAt: now,
            updatedAt: now,
            status: 'active',
          },
        }),
        db.makeWrite({
          type: 'set',
          path: `businesses/${businessId}/inventory/${newId}`,
          data: {
            productId: newId,
            productName: cleanName,
            categoryId: cleanCatId,
            categoryName: cleanCatName,
            unit: validUnit,
            imageUrl: cleanImageUrl,
            batchNumber: cleanBatch,
            currentStock: validStock,
            dateAdded: now,
            expiryDate: expDate,
            lastSaleAt: now,
            unitPrice: validUnitPrice,
            costPrice: validCostPrice,
            reorderLevel: validReorder,
          },
        }),
      ]);
      invalidateEdgeCache(businessId);

      await logAudit(db, businessId, {
        action: 'PRODUCT_CREATED',
        resourceType: 'product',
        resourceId: newId,
        actor: user,
        details: { name: cleanName, categoryName: cleanCatName, unit: validUnit, initialStock: validStock, unitPrice: validUnitPrice },
        ip,
      });

      return jsonResp({ message: 'Product added', productId: newId }, 200, headers);
    }

    if (path.startsWith('/api/products/')) {
      const id = assertValidDocId(path.slice('/api/products/'.length), 'product ID');
      if (method === 'PUT') {
        requireRole(user, ['Admin', 'Manager']);
        const body = await readJsonBody(request);
        const existing = await db.getDoc(`businesses/${businessId}/products/${id}`);
        if (!existing) throw httpError(404, 'Product not found');

        const now = FirestoreTimestamp.now();
        const productUpdate = { updatedAt: now };
        const inventoryUpdate = { updatedAt: now };

        if (body.name !== undefined) {
          const v = sanitizeText(body.name, 'Product name', { maxLen: 120 });
          productUpdate.name = v;
          inventoryUpdate.productName = v;
        }
        if (body.categoryName !== undefined) {
          const v = sanitizeText(body.categoryName, 'Category name', { maxLen: 80 });
          productUpdate.categoryName = v;
          inventoryUpdate.categoryName = v;
        }
        if (body.unit !== undefined) {
          const v = normalizeUnit(body.unit, null);
          if (!v) throw httpError(400, 'Invalid measurement unit.');
          productUpdate.unit = v;
          inventoryUpdate.unit = v;
        }
        if (body.imageUrl !== undefined) {
          const v = sanitizeImageUrl(body.imageUrl, 'Product image');
          productUpdate.imageUrl = v;
          inventoryUpdate.imageUrl = v;
        }
        if (body.unitPrice !== undefined) {
          const v = parseNumber(body.unitPrice, 'Unit price', { min: 0 });
          productUpdate.unitPrice = v;
          inventoryUpdate.unitPrice = v;
        }
        if (body.costPrice !== undefined) {
          const v = parseNumber(body.costPrice, 'Cost price', { min: 0 });
          productUpdate.costPrice = v;
          inventoryUpdate.costPrice = v;
        }
        if (body.reorderLevel !== undefined) {
          const v = roundQty(parseNumber(body.reorderLevel, 'Reorder level', { min: 0 }), 3);
          productUpdate.reorderLevel = v;
          inventoryUpdate.reorderLevel = v;
        }

        await db.commitWrites([
          db.makeWrite({ type: 'update', path: `businesses/${businessId}/products/${id}`, data: productUpdate }),
          db.makeWrite({ type: 'update', path: `businesses/${businessId}/inventory/${id}`, data: inventoryUpdate }),
        ]);
        invalidateEdgeCache(businessId);

        const auditDetails = { ...productUpdate };
        if (auditDetails.imageUrl) {
          auditDetails.imageUpdated = true;
          delete auditDetails.imageUrl;
        }
        await logAudit(db, businessId, {
          action: 'PRODUCT_UPDATED',
          resourceType: 'product',
          resourceId: id,
          actor: user,
          details: auditDetails,
          ip,
        });
        return jsonResp({ message: 'Product updated' }, 200, headers);
      }

      if (method === 'DELETE') {
        requireRole(user, ['Admin']);
        const existing = await db.getDoc(`businesses/${businessId}/products/${id}`);
        if (!existing) throw httpError(404, 'Product not found');
        await db.commitWrites([
          db.makeWrite({ type: 'delete', path: `businesses/${businessId}/products/${id}` }),
          db.makeWrite({ type: 'delete', path: `businesses/${businessId}/inventory/${id}` }),
        ]);
        invalidateEdgeCache(businessId);
        await logAudit(db, businessId, {
          action: 'PRODUCT_DELETED',
          resourceType: 'product',
          resourceId: id,
          actor: user,
          details: { name: existing.name || '' },
          ip,
        });
        return jsonResp({ message: 'Product deleted' }, 200, headers);
      }
    }

    // ── INVENTORY ─────────────────────────────────────────────────────────
    if (path === '/api/inventory' && method === 'GET') {
      let items = getEdgeCache(businessId, 'inventory:all');
      if (!items) {
        items = await db.query(`businesses/${businessId}/inventory`, { orderBy: [['productName', 'ASC']] });
        setEdgeCache(businessId, 'inventory:all', items, 20_000);
      }
      return jsonResp(items, 200, headers);
    }

    if (path.startsWith('/api/inventory/') && method === 'PUT') {
      requireRole(user, ['Admin', 'Manager']);
      const id = assertValidDocId(path.slice('/api/inventory/'.length), 'inventory ID');
      const body = await readJsonBody(request);
      const existing = await db.getDoc(`businesses/${businessId}/inventory/${id}`);
      if (!existing) throw httpError(404, 'Inventory item not found');

      const now = FirestoreTimestamp.now();
      const update = { updatedAt: now };
      if (body.currentStock !== undefined) {
        update.currentStock = roundQty(parseNumber(body.currentStock, 'Current stock', { min: 0 }), 3);
      }
      if (body.reorderLevel !== undefined) {
        update.reorderLevel = roundQty(parseNumber(body.reorderLevel, 'Reorder level', { min: 0 }), 3);
      }
      if (Object.keys(update).length === 1) throw httpError(400, 'No valid fields provided for update');

      await db.updateDoc(`businesses/${businessId}/inventory/${id}`, update);
      if (update.reorderLevel !== undefined) {
        await db.updateDoc(`businesses/${businessId}/products/${id}`, { reorderLevel: update.reorderLevel, updatedAt: now }).catch(() => {});
      }
      invalidateEdgeCache(businessId);

      await logAudit(db, businessId, {
        action: 'INVENTORY_UPDATED',
        resourceType: 'inventory',
        resourceId: id,
        actor: user,
        details: { productName: existing.productName || '', previousStock: existing.currentStock, ...update },
        ip,
      });
      return jsonResp({ message: 'Inventory updated' }, 200, headers);
    }

    // ── SALES ─────────────────────────────────────────────────────────────
    if (path === '/api/sales' && method === 'POST') {
      const body = await readJsonBody(request);
      const cleanProductId = assertValidDocId(body.productId, 'productId');
      const billedQty = parseNumber(body.quantitySold, 'quantitySold', { min: 0.001, max: 100000 });

      const saleId = randomFirestoreId();
      const auditId = randomFirestoreId();
      const invPath = `businesses/${businessId}/inventory/${cleanProductId}`;
      const salePath = `businesses/${businessId}/sales/${saleId}`;
      const auditPath = `businesses/${businessId}/auditLogs/${auditId}`;

      const result = await db.runTransaction(async (tx) => {
        const inv = await tx.get(invPath);
        if (!inv) throw httpError(404, 'Product not found in inventory');

        const baseUnit = normalizeUnit(inv.unit, 'pcs') || 'pcs';
        const usedSaleUnit = body.saleUnit ? normalizeUnit(body.saleUnit, null) : baseUnit;
        if (!usedSaleUnit) throw httpError(400, `Invalid measurement unit: ${body.saleUnit}`);

        const baseDeducted = convertMeasurement(billedQty, usedSaleUnit, baseUnit);
        if (baseDeducted <= 0) throw httpError(400, 'Sale quantity is too small to deduct.');
        if ((inv.currentStock || 0) + 1e-9 < baseDeducted) {
          throw httpError(400, `Insufficient stock. Available: ${roundQty(inv.currentStock || 0, 3)} ${baseUnit}`);
        }

        const newStock = Math.max(0, roundQty((inv.currentStock || 0) - baseDeducted, 3));
        const now = FirestoreTimestamp.now();
        const totalAmount = roundMoney(baseDeducted * (inv.unitPrice || 0));

        tx.update(invPath, { currentStock: newStock, lastSaleAt: now });
        tx.set(salePath, {
          productId: cleanProductId,
          productName: inv.productName,
          categoryName: inv.categoryName,
          quantitySold: roundQty(billedQty, 3),
          saleUnit: usedSaleUnit,
          baseQuantityDeducted: baseDeducted,
          baseUnit,
          unitPrice: inv.unitPrice,
          totalAmount,
          transactionDate: now,
          soldBy: user.uid,
          soldByName: user.name || '',
        });
        tx.set(auditPath, {
          action: 'SALE_LOGGED',
          resourceType: 'sale',
          resourceId: saleId,
          actorUid: user.uid,
          actorEmail: user.email,
          actorName: user.name,
          actorRole: user.role,
          details: {
            productId: cleanProductId,
            productName: inv.productName,
            billed: `${roundQty(billedQty, 3)} ${usedSaleUnit}`,
            deducted: `${baseDeducted} ${baseUnit}`,
            totalAmount,
            newStock: `${newStock} ${baseUnit}`,
          },
          ip,
          createdAt: now,
        });

        return { newStock, baseUnit, baseDeducted, saleUnit: usedSaleUnit, totalAmount, transactionId: saleId };
      });

      invalidateEdgeCache(businessId);
      return jsonResp({ message: 'Sale logged', ...result }, 200, headers);
    }

    if (path === '/api/sales' && method === 'GET') {
      const sales = await db.query(`businesses/${businessId}/sales`, {
        orderBy: [['transactionDate', 'DESC']],
        limit: 100,
      });
      return jsonResp(sales, 200, headers);
    }

    // ── BILLING / INVOICES ────────────────────────────────────────────────
    if (path === '/api/bills' && method === 'GET') {
      const cachedBills = getEdgeCache(businessId, 'bills:all');
      if (cachedBills) return jsonResp(cachedBills, 200, headers);

      const bills = await db.query(`businesses/${businessId}/bills`, {
        orderBy: [['createdAt', 'DESC']],
        limit: 100,
      });
      const payload = { bills };
      setEdgeCache(businessId, 'bills:all', payload, 15_000);
      return jsonResp(payload, 200, headers);
    }

    if (path === '/api/bills' && method === 'POST') {
      const body = await readJsonBody(request);
      const items = body.items;
      if (!Array.isArray(items) || items.length === 0) {
        throw httpError(400, 'Add at least one product to create a bill.');
      }
      if (items.length > 50) throw httpError(400, 'Maximum 50 line items allowed per bill.');

      const cleanCustomer = sanitizeText(body.customerName || 'Walk-in Customer', 'Customer name', { required: false, maxLen: 100 }) || 'Walk-in Customer';
      const cleanPhone = sanitizeText(body.customerPhone || '', 'Customer phone', { required: false, maxLen: 24 });
      const cleanNotes = sanitizeText(body.notes || '', 'Notes', { required: false, maxLen: 300 });
      const cleanMethod = ALLOWED_PAYMENT_METHODS.has(body.paymentMethod) ? body.paymentMethod : 'Cash';
      const cleanDiscVal = parseNumber(body.discountValue ?? 0, 'Discount', { required: false, min: 0, max: 1e7 }) ?? 0;
      const cleanTaxPct = parseNumber(body.taxPercent ?? 0, 'Tax %', { required: false, min: 0, max: 100 }) ?? 0;

      const normalizedLines = items.map((line, idx) => {
        const productId = assertValidDocId(line.productId, `item[${idx}].productId`);
        const qty = parseNumber(line.quantitySold, `item[${idx}].quantitySold`, { min: 0.001, max: 100000 });
        const saleUnit = line.saleUnit ? normalizeUnit(line.saleUnit, null) : null;
        if (line.saleUnit && !saleUnit) throw httpError(400, `Invalid measurement unit: ${line.saleUnit}`);
        return { productId, qty, saleUnit };
      });

      const uniquePids = [...new Set(normalizedLines.map((l) => l.productId))];
      const billId = randomFirestoreId();
      const auditId = randomFirestoreId();
      const invoiceNumber = generateInvoiceNumber();

      const createdBill = await db.runTransaction(async (tx) => {
        const invDocs = await Promise.all(uniquePids.map((pid) => tx.get(`businesses/${businessId}/inventory/${pid}`)));
        const invMap = new Map();
        invDocs.forEach((doc, idx) => {
          const pid = uniquePids[idx];
          if (!doc) throw httpError(404, `Product not found in inventory (${pid})`);
          invMap.set(pid, doc);
        });

        const deductedByProduct = new Map();
        const resolvedItems = [];
        for (const line of normalizedLines) {
          const inv = invMap.get(line.productId);
          const baseUnit = normalizeUnit(inv.unit, 'pcs') || 'pcs';
          const usedSaleUnit = line.saleUnit || baseUnit;
          const baseDeducted = convertMeasurement(line.qty, usedSaleUnit, baseUnit);
          if (baseDeducted <= 0) throw httpError(400, `Quantity too small for ${inv.productName}`);

          const totalDeducted = (deductedByProduct.get(line.productId) || 0) + baseDeducted;
          if ((inv.currentStock || 0) + 1e-9 < totalDeducted) {
            throw httpError(400, `Insufficient stock for ${inv.productName}. Available: ${roundQty(inv.currentStock || 0, 3)} ${baseUnit}`);
          }
          deductedByProduct.set(line.productId, roundQty(totalDeducted, 4));
          const lineTotal = roundMoney(baseDeducted * (inv.unitPrice || 0));

          resolvedItems.push({
            productId: line.productId,
            productName: inv.productName || 'Unknown',
            categoryName: inv.categoryName || '—',
            quantitySold: roundQty(line.qty, 3),
            saleUnit: usedSaleUnit,
            baseQuantityDeducted: baseDeducted,
            baseUnit,
            unitPrice: inv.unitPrice || 0,
            lineTotal,
          });
        }

        const totals = calculateBillTotals({
          lineTotals: resolvedItems.map((r) => r.lineTotal),
          discountType: body.discountType,
          discountValue: cleanDiscVal,
          taxPercent: cleanTaxPct,
        });
        const now = FirestoreTimestamp.now();

        for (const [pid, deducted] of deductedByProduct.entries()) {
          const inv = invMap.get(pid);
          const newStock = Math.max(0, roundQty((inv.currentStock || 0) - deducted, 3));
          tx.update(`businesses/${businessId}/inventory/${pid}`, { currentStock: newStock, lastSaleAt: now });
        }

        for (const item of resolvedItems) {
          tx.set(`businesses/${businessId}/sales/${randomFirestoreId()}`, {
            billId,
            invoiceNumber,
            productId: item.productId,
            productName: item.productName,
            categoryName: item.categoryName,
            quantitySold: item.quantitySold,
            saleUnit: item.saleUnit,
            baseQuantityDeducted: item.baseQuantityDeducted,
            baseUnit: item.baseUnit,
            unitPrice: item.unitPrice,
            totalAmount: item.lineTotal,
            transactionDate: now,
            soldBy: user.uid,
            soldByName: user.name || '',
          });
        }

        const billData = {
          invoiceNumber,
          customerName: cleanCustomer,
          customerPhone: cleanPhone,
          paymentMethod: cleanMethod,
          status: cleanMethod === 'Credit' ? 'pending' : 'paid',
          items: resolvedItems,
          itemCount: resolvedItems.length,
          ...totals,
          notes: cleanNotes,
          billedBy: user.uid,
          billedByName: user.name || '',
          createdAt: now,
        };
        tx.set(`businesses/${businessId}/bills/${billId}`, billData);
        tx.set(`businesses/${businessId}/auditLogs/${auditId}`, {
          action: 'BILL_CREATED',
          resourceType: 'bill',
          resourceId: billId,
          actorUid: user.uid,
          actorEmail: user.email,
          actorName: user.name,
          actorRole: user.role,
          details: { invoiceNumber, customerName: cleanCustomer, paymentMethod: cleanMethod, itemCount: resolvedItems.length, grandTotal: totals.grandTotal },
          ip,
          createdAt: now,
        });

        return { id: billId, ...billData };
      });

      invalidateEdgeCache(businessId);
      return jsonResp({ message: 'Bill generated successfully', bill: createdBill }, 200, headers);
    }

    if (path.startsWith('/api/bills/')) {
      const id = assertValidDocId(path.slice('/api/bills/'.length), 'bill ID');
      if (method === 'GET') {
        const bill = await db.getDoc(`businesses/${businessId}/bills/${id}`);
        if (!bill) throw httpError(404, 'Bill not found');
        return jsonResp({ bill }, 200, headers);
      }
      if (method === 'DELETE') {
        requireRole(user, ['Admin']);
        const linkedSales = await db.query(`businesses/${businessId}/sales`, {
          wheres: [['billId', '==', id]],
        }).catch(() => []);

        await db.runTransaction(async (tx) => {
          const bill = await tx.get(`businesses/${businessId}/bills/${id}`);
          if (!bill) throw httpError(404, 'Bill not found');
          if (bill.status === 'voided') throw httpError(400, 'Bill is already voided.');

          const restoreMap = new Map();
          (bill.items || []).forEach((item) => {
            const q = Number(item.baseQuantityDeducted ?? item.quantitySold ?? 0);
            if (item.productId && q > 0) restoreMap.set(item.productId, roundQty((restoreMap.get(item.productId) || 0) + q, 4));
          });
          const pids = Array.from(restoreMap.keys());
          const invDocs = await Promise.all(pids.map((pid) => tx.get(`businesses/${businessId}/inventory/${pid}`)));
          const now = FirestoreTimestamp.now();
          invDocs.forEach((doc, idx) => {
            if (!doc) return;
            const pid = pids[idx];
            tx.update(`businesses/${businessId}/inventory/${pid}`, {
              currentStock: roundQty(Number(doc.currentStock || 0) + restoreMap.get(pid), 3),
              updatedAt: now,
            });
          });
          for (const sale of linkedSales) {
            tx.delete(`businesses/${businessId}/sales/${sale.id}`);
          }
          tx.update(`businesses/${businessId}/bills/${id}`, { status: 'voided', voidedAt: now, voidedBy: user.uid });
          tx.set(`businesses/${businessId}/auditLogs/${randomFirestoreId()}`, {
            action: 'BILL_VOIDED',
            resourceType: 'bill',
            resourceId: id,
            actorUid: user.uid,
            actorEmail: user.email,
            actorName: user.name,
            actorRole: user.role,
            details: { invoiceNumber: bill.invoiceNumber, grandTotal: bill.grandTotal },
            ip,
            createdAt: now,
          });
        });
        invalidateEdgeCache(businessId);
        return jsonResp({ message: 'Bill voided and stock restored.' }, 200, headers);
      }
    }

    // ── ANALYTICS OVERVIEW (combined single-pass payload) ─────────────────
    if (path === '/api/analytics/overview' && method === 'GET') {
      const cached = getEdgeCache(businessId, 'analytics:overview');
      if (cached) return jsonResp(cached, 200, headers);

      const nowMs = Date.now();
      const in90 = nowMs + 90 * 86400000;
      const sixMonthsAgo = FirestoreTimestamp.fromMillis(nowMs - 180 * 86400000);
      const [items, sales] = await Promise.all([
        db.query(`businesses/${businessId}/inventory`),
        db.query(`businesses/${businessId}/sales`, { wheres: [['transactionDate', '>=', sixMonthsAgo]] }),
      ]);

      let totalProducts = 0, totalInventoryValue = 0, capitalLockedInDeadStock = 0, lowStockCount = 0;
      const deadStock = [];
      const expiring = [];
      const catMap = {};

      for (const item of items) {
        const stock = Number(item.currentStock) || 0;
        const unitPrice = Number(item.unitPrice) || 0;
        const costPrice = Number(item.costPrice) || 0;
        const reorderLevel = Number(item.reorderLevel) || 0;
        const cat = item.categoryName || 'Uncategorized';
        catMap[cat] = (catMap[cat] || 0) + stock * unitPrice;
        if (stock > 0) {
          totalProducts += 1;
          totalInventoryValue += stock * unitPrice;
          const daysInactive = Math.floor((nowMs - timestampToMs(item.lastSaleAt, nowMs)) / 86400000);
          if (daysInactive > 90) {
            const capitalLocked = stock * costPrice;
            capitalLockedInDeadStock += capitalLocked;
            deadStock.push({ ...item, daysInactive, capitalLocked });
          }
          if (stock <= reorderLevel) lowStockCount += 1;
        }
        if (item.expiryDate) {
          const expiryMs = timestampToMs(item.expiryDate, NaN);
          if (!Number.isNaN(expiryMs) && expiryMs <= in90) {
            const daysLeft = Math.ceil((expiryMs - nowMs) / 86400000);
            const urgency = daysLeft <= 0 ? 'expired' : daysLeft <= 7 ? 'critical' : daysLeft <= 30 ? 'warning' : 'soon';
            expiring.push({ ...item, expiryMs, daysLeft, urgency });
          }
        }
      }
      deadStock.sort((a, b) => b.daysInactive - a.daysInactive);
      expiring.sort((a, b) => a.expiryMs - b.expiryMs);

      const monthMap = {};
      for (const sale of sales) {
        const date = new Date(timestampToMs(sale.transactionDate, nowMs));
        const key = date.toLocaleString('en-US', { month: 'short', year: '2-digit' });
        if (!monthMap[key]) monthMap[key] = { total: 0, qty: 0 };
        monthMap[key].total += sale.totalAmount || 0;
        monthMap[key].qty += sale.baseQuantityDeducted ?? sale.quantitySold ?? 0;
      }
      const categories = Object.keys(catMap);
      const months = Object.keys(monthMap);
      const payload = {
        summary: { totalProducts, totalInventoryValue, capitalLockedInDeadStock, lowStockCount },
        deadStock: { deadStock: deadStock.slice(0, 10), totalCapitalLocked: capitalLockedInDeadStock, totalItems: deadStock.length },
        salesTrend: { months, totals: months.map((m) => Math.round(monthMap[m].total)), quantities: months.map((m) => monthMap[m].qty) },
        byCategory: { categories, values: categories.map((c) => Math.round(catMap[c])) },
        expiringSoon: {
          expiring,
          counts: {
            expired: expiring.filter((e) => e.urgency === 'expired').length,
            critical: expiring.filter((e) => e.urgency === 'critical').length,
            warning: expiring.filter((e) => e.urgency === 'warning').length,
            soon: expiring.filter((e) => e.urgency === 'soon').length,
          },
        },
      };
      setEdgeCache(businessId, 'analytics:overview', payload, 15_000);
      return jsonResp(payload, 200, headers);
    }

    // ── ANALYTICS ─────────────────────────────────────────────────────────
    if (path === '/api/analytics/dead-stock' && method === 'GET') {
      const items = await db.query(`businesses/${businessId}/inventory`);
      const deadStock = [];
      let totalCapitalLocked = 0;
      for (const item of items) {
        const lastSaleMs = timestampToMs(item.lastSaleAt, Date.now());
        const daysInactive = Math.floor((Date.now() - lastSaleMs) / 86400000);
        if (item.currentStock > 0 && daysInactive > 90) {
          const capitalLocked = item.currentStock * (item.costPrice || 0);
          deadStock.push({ ...item, daysInactive, capitalLocked });
          totalCapitalLocked += capitalLocked;
        }
      }
      deadStock.sort((a, b) => b.daysInactive - a.daysInactive);
      return jsonResp({ deadStock, totalCapitalLocked, totalItems: deadStock.length }, 200, headers);
    }

    if (path === '/api/analytics/low-stock' && method === 'GET') {
      const items = await db.query(`businesses/${businessId}/inventory`);
      const lowStock = items.filter((i) => i.currentStock > 0 && i.currentStock <= i.reorderLevel);
      return jsonResp({ lowStock, totalItems: lowStock.length }, 200, headers);
    }

    if (path === '/api/analytics/summary' && method === 'GET') {
      const items = await db.query(`businesses/${businessId}/inventory`);
      let totalProducts = 0, totalInventoryValue = 0, capitalLockedInDeadStock = 0, lowStockCount = 0;
      for (const item of items) {
        if ((item.currentStock || 0) <= 0) continue;
        totalProducts += 1;
        totalInventoryValue += item.currentStock * (item.unitPrice || 0);
        const daysInactive = Math.floor((Date.now() - timestampToMs(item.lastSaleAt, Date.now())) / 86400000);
        if (daysInactive > 90) capitalLockedInDeadStock += item.currentStock * (item.costPrice || 0);
        if (item.currentStock <= item.reorderLevel) lowStockCount += 1;
      }
      return jsonResp({ totalProducts, totalInventoryValue, capitalLockedInDeadStock, lowStockCount }, 200, headers);
    }

    if (path === '/api/analytics/sales-trend' && method === 'GET') {
      const sixMonthsAgo = FirestoreTimestamp.fromMillis(Date.now() - 180 * 86400000);
      const sales = await db.query(`businesses/${businessId}/sales`, {
        wheres: [['transactionDate', '>=', sixMonthsAgo]],
      });
      const monthMap = {};
      for (const sale of sales) {
        const date = new Date(timestampToMs(sale.transactionDate, Date.now()));
        const key = date.toLocaleString('en-US', { month: 'short', year: '2-digit' });
        if (!monthMap[key]) monthMap[key] = { total: 0, qty: 0 };
        monthMap[key].total += sale.totalAmount || 0;
        monthMap[key].qty += sale.baseQuantityDeducted ?? sale.quantitySold ?? 0;
      }
      const months = Object.keys(monthMap);
      return jsonResp({
        months,
        totals: months.map((m) => Math.round(monthMap[m].total)),
        quantities: months.map((m) => monthMap[m].qty),
      }, 200, headers);
    }

    if (path === '/api/analytics/by-category' && method === 'GET') {
      const items = await db.query(`businesses/${businessId}/inventory`);
      const catMap = {};
      for (const item of items) {
        const cat = item.categoryName || 'Uncategorized';
        catMap[cat] = (catMap[cat] || 0) + (item.currentStock || 0) * (item.unitPrice || 0);
      }
      const categories = Object.keys(catMap);
      return jsonResp({ categories, values: categories.map((c) => Math.round(catMap[c])) }, 200, headers);
    }

    if (path === '/api/analytics/expiring-soon' && method === 'GET') {
      const items = await db.query(`businesses/${businessId}/inventory`);
      const nowMs = Date.now();
      const in90 = nowMs + 90 * 86400000;
      const expiring = [];
      for (const item of items) {
        if (!item.expiryDate) continue;
        const expiryMs = timestampToMs(item.expiryDate, NaN);
        if (Number.isNaN(expiryMs) || expiryMs > in90) continue;
        const daysLeft = Math.ceil((expiryMs - nowMs) / 86400000);
        const urgency = daysLeft < 0 ? 'expired' : daysLeft <= 7 ? 'critical' : daysLeft <= 30 ? 'warning' : 'soon';
        expiring.push({ ...item, expiryMs, daysLeft, urgency });
      }
      expiring.sort((a, b) => a.expiryMs - b.expiryMs);
      return jsonResp({
        expiring,
        counts: {
          expired: expiring.filter((e) => e.urgency === 'expired').length,
          critical: expiring.filter((e) => e.urgency === 'critical').length,
          warning: expiring.filter((e) => e.urgency === 'warning').length,
          soon: expiring.filter((e) => e.urgency === 'soon').length,
          total: expiring.length,
        },
      }, 200, headers);
    }

    // ── REPORTS ───────────────────────────────────────────────────────────
    if (path === '/api/reports/sales' && method === 'GET') {
      const range = url.searchParams.get('range') || 'month';
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      const category = url.searchParams.get('category');

      const now = Date.now();
      let startMs;
      let endMs = now;
      const d = new Date();
      if (range === 'today') {
        d.setHours(0, 0, 0, 0);
        startMs = d.getTime();
      } else if (range === 'week') {
        d.setDate(d.getDate() - 6);
        d.setHours(0, 0, 0, 0);
        startMs = d.getTime();
      } else if (range === 'quarter') {
        d.setMonth(d.getMonth() - 3);
        d.setHours(0, 0, 0, 0);
        startMs = d.getTime();
      } else if (range === 'year') {
        d.setMonth(0, 1);
        d.setHours(0, 0, 0, 0);
        startMs = d.getTime();
      } else if (range === 'custom' && from && to) {
        startMs = new Date(from).setHours(0, 0, 0, 0);
        endMs = new Date(to).setHours(23, 59, 59, 999);
      } else {
        d.setDate(1);
        d.setHours(0, 0, 0, 0);
        startMs = d.getTime();
      }

      let sales = await db.query(`businesses/${businessId}/sales`, {
        wheres: [
          ['transactionDate', '>=', FirestoreTimestamp.fromMillis(startMs)],
          ['transactionDate', '<=', FirestoreTimestamp.fromMillis(endMs)],
        ],
        orderBy: [['transactionDate', 'DESC']],
      });
      if (category) sales = sales.filter((s) => s.categoryName === category);

      const productMap = {};
      for (const s of sales) {
        const key = s.productId;
        if (!productMap[key]) {
          productMap[key] = {
            productId: s.productId,
            productName: s.productName || 'Unknown',
            categoryName: s.categoryName || '—',
            unitPrice: s.unitPrice || 0,
            unit: s.baseUnit || s.saleUnit || 'pcs',
            totalQty: 0,
            totalRevenue: 0,
            transactions: 0,
          };
        }
        productMap[key].totalQty += s.baseQuantityDeducted ?? s.quantitySold ?? 0;
        productMap[key].totalRevenue += s.totalAmount || 0;
        productMap[key].transactions += 1;
      }

      const productSummary = Object.values(productMap).sort((a, b) => b.totalRevenue - a.totalRevenue);
      const totalRevenue = sales.reduce((sum, x) => sum + (x.totalAmount || 0), 0);
      const totalUnitsSold = Math.round(sales.reduce((sum, x) => sum + (x.baseQuantityDeducted ?? x.quantitySold ?? 0), 0) * 1000) / 1000;
      const totalTransactions = sales.length;

      const dailyMap = {};
      for (const s of sales) {
        const day = new Date(timestampToMs(s.transactionDate, Date.now())).toISOString().slice(0, 10);
        if (!dailyMap[day]) dailyMap[day] = { revenue: 0, qty: 0 };
        dailyMap[day].revenue += s.totalAmount || 0;
        dailyMap[day].qty += s.quantitySold || 0;
      }
      const days = Object.keys(dailyMap).sort();

      return jsonResp({
        sales,
        productSummary,
        totals: { totalRevenue, totalUnitsSold, totalTransactions },
        daily: {
          days,
          dailyRevenue: days.map((k) => Math.round(dailyMap[k].revenue)),
          dailyQty: days.map((k) => dailyMap[k].qty),
        },
        range: { startMs, endMs },
      }, 200, headers);
    }

    // ── NOTICES ───────────────────────────────────────────────────────────
    if (path === '/api/notices' && method === 'GET') {
      const cachedNotices = getEdgeCache(businessId, 'notices:all');
      if (cachedNotices) return jsonResp(cachedNotices, 200, headers);

      const now = Date.now();
      const rows = await db.query('notices', { wheres: [['businessId', '==', businessId]], limit: 50 });
      const notices = rows
        .filter((n) => !n.expiresAt || timestampToMs(n.expiresAt, 0) > now)
        .sort((a, b) => {
          if (a.pinned && !b.pinned) return -1;
          if (!a.pinned && b.pinned) return 1;
          return timestampToMs(b.createdAt, 0) - timestampToMs(a.createdAt, 0);
        });
      const payload = { notices };
      setEdgeCache(businessId, 'notices:all', payload, 20_000);
      return jsonResp(payload, 200, headers);
    }

    if (path === '/api/notices' && method === 'POST') {
      requireRole(user, ['Admin', 'Manager']);
      const body = await readJsonBody(request);
      const cleanTitle = sanitizeText(body.title, 'Title', { maxLen: 120 });
      const cleanBody = sanitizeText(body.body, 'Body', { maxLen: 1500 });
      const now = FirestoreTimestamp.now();
      let expiresAt = null;
      if (body.expiryDays !== undefined && body.expiryDays !== null && body.expiryDays !== '') {
        const days = parseNumber(body.expiryDays, 'Expiry days', { min: 1, max: 365, integer: true });
        expiresAt = FirestoreTimestamp.fromMillis(Date.now() + days * 86400000);
      }
      const noticeData = {
        businessId,
        title: cleanTitle,
        body: cleanBody,
        pinned: Boolean(body.pinned),
        postedBy: user.name || 'Admin',
        postedByRole: user.role,
        postedById: user.uid,
        createdAt: now,
        expiresAt,
      };
      const id = await db.addDoc('notices', noticeData);
      invalidateEdgeCache(businessId);
      await logAudit(db, businessId, {
        action: 'NOTICE_POSTED',
        resourceType: 'notice',
        resourceId: id,
        actor: user,
        details: { title: cleanTitle, pinned: Boolean(body.pinned) },
        ip,
      });
      return jsonResp({ message: 'Notice posted successfully', notice: { id, ...noticeData } }, 200, headers);
    }

    if (path.startsWith('/api/notices/') && method === 'DELETE') {
      requireRole(user, ['Admin', 'Manager']);
      const noticeId = assertValidDocId(path.slice('/api/notices/'.length), 'notice ID');
      const notice = await db.getDoc(`notices/${noticeId}`);
      if (!notice) throw httpError(404, 'Notice not found.');
      if (notice.businessId !== businessId) throw httpError(403, 'Forbidden.');
      await db.deleteDoc(`notices/${noticeId}`);
      invalidateEdgeCache(businessId);
      await logAudit(db, businessId, {
        action: 'NOTICE_DELETED',
        resourceType: 'notice',
        resourceId: noticeId,
        actor: user,
        details: { title: notice.title || '' },
        ip,
      });
      return jsonResp({ message: 'Notice deleted.' }, 200, headers);
    }

    // ── NOTIFICATIONS ─────────────────────────────────────────────────────
    if (path === '/api/notifications' && method === 'GET') {
      const cachedNotifs = getEdgeCache(businessId, 'notifications:all');
      if (cachedNotifs) return jsonResp(cachedNotifs, 200, headers);

      const alerts = await generateAlerts(db, businessId);
      const dismissedSet = new Set();
      try {
        const dis = await db.query('dismissedAlerts', { wheres: [['businessId', '==', businessId]] });
        dis.forEach((d) => dismissedSet.add(d.alertId));
      } catch (_) {}
      const active = alerts.filter((a) => !dismissedSet.has(a.id));
      const payload = {
        alerts: active,
        counts: {
          total: active.length,
          expired: active.filter((a) => a.severity === 'expired').length,
          critical: active.filter((a) => a.severity === 'critical').length,
          warning: active.filter((a) => a.severity === 'warning').length,
          info: active.filter((a) => a.severity === 'info').length,
        },
      };
      setEdgeCache(businessId, 'notifications:all', payload, 15_000);
      return jsonResp(payload, 200, headers);
    }

    if (path.startsWith('/api/notifications/dismiss/') && method === 'POST') {
      requireRole(user, ['Admin', 'Manager']);
      const alertId = assertValidDocId(path.slice('/api/notifications/dismiss/'.length), 'alert ID');
      await db.addDoc('dismissedAlerts', {
        businessId,
        alertId,
        dismissedAt: FirestoreTimestamp.now(),
        expiresAt: FirestoreTimestamp.fromMillis(Date.now() + 86400000),
      });
      invalidateEdgeCache(businessId);
      return jsonResp({ message: 'Notification dismissed until tomorrow.' }, 200, headers);
    }

    if (path === '/api/notifications/dismiss-all' && method === 'POST') {
      requireRole(user, ['Admin', 'Manager']);
      const alerts = await generateAlerts(db, businessId);
      const expiresAt = FirestoreTimestamp.fromMillis(Date.now() + 86400000);
      const now = FirestoreTimestamp.now();
      await db.commitWrites(
        alerts.map((a) =>
          db.makeWrite({
            type: 'set',
            path: `dismissedAlerts/${randomFirestoreId()}`,
            data: { businessId, alertId: a.id, dismissedAt: now, expiresAt },
          })
        )
      );
      invalidateEdgeCache(businessId);
      return jsonResp({ message: `All ${alerts.length} notifications dismissed until tomorrow.` }, 200, headers);
    }

    if (path === '/api/notifications/send-email' && method === 'POST') {
      requireRole(user, ['Admin', 'Manager']);
      const alerts = await generateAlerts(db, businessId);
      const alertSummary = buildAlertSummary(alerts);
      const total =
        alertSummary.expired.length +
        alertSummary.critical.length +
        alertSummary.lowStock.length +
        alertSummary.deadStock.length;
      if (total === 0) {
        return jsonResp({ message: 'No critical/low-stock/dead-stock alerts to email right now.', sentCount: 0, testMode: false }, 200, headers);
      }

      const bizDoc = await db.getDoc(`businesses/${businessId}`);
      const businessName = bizDoc?.businessName || 'Your Store';
      const users = await db.query('users', { wheres: [['businessId', '==', businessId]] });
      const recMap = new Map();
      users.forEach((u) => {
        if (u.email && (u.role === 'Admin' || u.role === 'Manager')) {
          recMap.set(u.email.toLowerCase(), { email: u.email, name: u.name || u.role });
        }
      });
      if (user.email && !recMap.has(user.email.toLowerCase())) {
        recMap.set(user.email.toLowerCase(), { email: user.email, name: user.name || user.role });
      }
      const recipients = Array.from(recMap.values());
      let realSent = 0;
      let lastError = null;
      for (const r of recipients) {
        const res = await sendStockAlertEmailEdge(r.email, r.name, alertSummary, businessName, env);
        if (res?.usingReal) realSent += 1;
        else if (res?.smtpError) lastError = res.smtpError;
      }

      return jsonResp({
        message: realSent > 0 ? `Alert email sent to ${realSent} recipient(s) (${total} alert items).` : 'Real email delivery unavailable on edge — see configuration notice.',
        sentCount: recipients.length,
        realSent,
        testMode: realSent === 0,
        previewUrl: null,
        smtpError: lastError,
      }, 200, headers);
    }

    // ── SEED ──────────────────────────────────────────────────────────────
    if (path === '/api/seed' && method === 'POST') {
      requireRole(user, ['Admin']);
      const seedItems = buildSeedProducts();
      const nowTs = FirestoreTimestamp.now();
      const categoriesList = ['Food & Beverage', 'Pharmaceuticals & Healthcare', 'Personal Care & Cosmetics'];
      const writes = [];

      for (const cat of categoriesList) {
        const cid = cat.toLowerCase().replace(/\s+/g, '-').replace('&', 'and');
        writes.push(db.makeWrite({ type: 'set', path: `businesses/${businessId}/categories/${cid}`, data: { name: cat, createdAt: nowTs } }));
      }
      for (const item of seedItems) {
        const newId = randomFirestoreId();
        writes.push(
          db.makeWrite({
            type: 'set',
            path: `businesses/${businessId}/products/${newId}`,
            data: {
              name: item.name,
              categoryId: item.categoryId,
              categoryName: item.categoryName,
              unit: item.unit,
              unitPrice: item.unitPrice,
              costPrice: item.costPrice,
              reorderLevel: item.reorderLevel,
              createdAt: nowTs,
              updatedAt: nowTs,
              status: 'active',
            },
          }),
          db.makeWrite({
            type: 'set',
            path: `businesses/${businessId}/inventory/${newId}`,
            data: {
              productId: newId,
              productName: item.name,
              categoryId: item.categoryId,
              categoryName: item.categoryName,
              unit: item.unit,
              batchNumber: 'SEED-BATCH-1',
              currentStock: item.initialStock,
              dateAdded: nowTs,
              expiryDate: item.expiry ? FirestoreTimestamp.fromDate(item.expiry) : null,
              lastSaleAt: FirestoreTimestamp.fromMillis(item.lastSaleAtMillis),
              unitPrice: item.unitPrice,
              costPrice: item.costPrice,
              reorderLevel: item.reorderLevel,
            },
          })
        );
      }

      await db.commitWrites(writes);
      invalidateEdgeCache(businessId);
      await logAudit(db, businessId, {
        action: 'DEMO_DATA_SEEDED',
        resourceType: 'seed',
        resourceId: businessId,
        actor: user,
        details: { productsCreated: seedItems.length },
        ip,
      });

      if (ctx?.waitUntil) {
        ctx.waitUntil(runScheduledAlertEmails(env).catch(() => {}));
      }
      return jsonResp({ message: 'Demo data seeded successfully', productsCreated: seedItems.length }, 200, headers);
    }

    // ── AUDIT LOGS ────────────────────────────────────────────────────────
    if (path === '/api/audit-logs' && method === 'GET') {
      requireRole(user, ['Admin']);
      const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit') || '50', 10) || 50));
      const logs = await db.query(`businesses/${businessId}/auditLogs`, {
        orderBy: [['createdAt', 'DESC']],
        limit,
      });
      return jsonResp({ logs }, 200, headers);
    }

    return jsonResp({ error: `Not found: ${method} ${path}` }, 404, headers);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) {
      console.error(JSON.stringify({ event: 'api_error', path, method, error: err.message }));
    }
    return jsonResp({ error: err.message || 'Internal Server Error' }, status, headers);
  }
}
