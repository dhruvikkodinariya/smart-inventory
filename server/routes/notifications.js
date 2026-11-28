/**
 * StockSense Notification System
 * ─────────────────────────────────────────────────────────────────────────────
 * GET  /api/notifications              — fetch all active smart alerts
 * POST /api/notifications/send-email  — send branded alert email to manager
 * POST /api/notifications/dismiss/:id — dismiss a single alert (24h)
 * POST /api/notifications/dismiss-all — dismiss all alerts (24h)
 *
 * Alert types: Expired · Expiring Critical (≤7d) · Expiring Warning (≤30d)
 *              Low Stock · Out of Stock · Dead Stock (90+ days inactive)
 */
const express = require('express');
const router  = express.Router();
const { db, Timestamp } = require('../firebase-admin');
const verifyToken = require('../middleware/verifyToken');
const { sendStockAlertEmail } = require('../emailService');

const bizCol = (businessId, col) =>
  db.collection('businesses').doc(businessId).collection(col);

// ── Helper: generate real-time alerts from inventory ────────────────────────
async function generateAlerts(businessId) {
  const snapshot = await bizCol(businessId, 'inventory').get();

  const nowMs    = Date.now();
  const in7days  = nowMs + 7  * 24 * 60 * 60 * 1000;
  const in30days = nowMs + 30 * 24 * 60 * 60 * 1000;
  const cutoff90 = nowMs - 90 * 24 * 60 * 60 * 1000;

  const alerts = [];

  snapshot.forEach(doc => {
    const item = { id: doc.id, ...doc.data() };
    const name = item.productName || 'Unknown Product';

    // ── Expiry alerts ───────────────────────────────────────────────────────
    if (item.expiryDate) {
      const expiryMs = item.expiryDate._seconds
        ? item.expiryDate._seconds * 1000
        : item.expiryDate.seconds
          ? item.expiryDate.seconds * 1000
          : new Date(item.expiryDate).getTime();

      if (!isNaN(expiryMs)) {
        const daysLeft = Math.ceil((expiryMs - nowMs) / (1000 * 60 * 60 * 24));

        if (expiryMs < nowMs) {
          alerts.push({
            id:          `expiry-expired-${doc.id}`,
            type:        'expiry',
            severity:    'expired',
            icon:        '⛔',
            title:       `Product Expired`,
            message:     `${name} expired ${Math.abs(daysLeft)} day(s) ago. Remove from shelf immediately.`,
            productId:   doc.id,
            productName: name,
            category:    item.categoryName || '—',
            stock:       item.currentStock,
            daysLeft,
            createdAt:   nowMs
          });
        } else if (expiryMs <= in7days) {
          alerts.push({
            id:          `expiry-critical-${doc.id}`,
            type:        'expiry',
            severity:    'critical',
            icon:        '🔴',
            title:       `Expiring Very Soon`,
            message:     `${name} expires in ${daysLeft} day(s). Take immediate action.`,
            productId:   doc.id,
            productName: name,
            category:    item.categoryName || '—',
            stock:       item.currentStock,
            daysLeft,
            createdAt:   nowMs
          });
        } else if (expiryMs <= in30days) {
          alerts.push({
            id:          `expiry-warning-${doc.id}`,
            type:        'expiry',
            severity:    'warning',
            icon:        '🟡',
            title:       `Expiring Soon`,
            message:     `${name} expires in ${daysLeft} day(s). Consider running a promotion.`,
            productId:   doc.id,
            productName: name,
            category:    item.categoryName || '—',
            stock:       item.currentStock,
            daysLeft,
            createdAt:   nowMs
          });
        }
      }
    }

    // ── Low stock alert ─────────────────────────────────────────────────────
    if (item.currentStock > 0 && item.currentStock <= item.reorderLevel) {
      alerts.push({
        id:          `lowstock-${doc.id}`,
        type:        'low_stock',
        severity:    'warning',
        icon:        '⚠️',
        title:       `Low Stock Alert`,
        message:     `${name} has only ${item.currentStock} unit(s) left (reorder level: ${item.reorderLevel}). Time to reorder.`,
        productId:   doc.id,
        productName: name,
        category:    item.categoryName || '—',
        stock:       item.currentStock,
        reorderLevel: item.reorderLevel,
        createdAt:   nowMs
      });
    }

    // ── Out of stock alert ──────────────────────────────────────────────────
    if (item.currentStock === 0) {
      alerts.push({
        id:          `outofstock-${doc.id}`,
        type:        'out_of_stock',
        severity:    'critical',
        icon:        '🚫',
        title:       `Out of Stock`,
        message:     `${name} is completely out of stock. Reorder immediately to avoid lost sales.`,
        productId:   doc.id,
        productName: name,
        category:    item.categoryName || '—',
        stock:       0,
        createdAt:   nowMs
      });
    }

    // ── Dead stock alert ────────────────────────────────────────────────────
    if (item.currentStock > 0) {
      const lastSaleMs = item.lastSaleAt?._seconds
        ? item.lastSaleAt._seconds * 1000
        : item.lastSaleAt?.seconds
          ? item.lastSaleAt.seconds * 1000
          : null;

      if (lastSaleMs && lastSaleMs < cutoff90) {
        const daysInactive = Math.floor((nowMs - lastSaleMs) / (1000 * 60 * 60 * 24));
        const capitalLocked = item.currentStock * (item.costPrice || 0);
        alerts.push({
          id:            `deadstock-${doc.id}`,
          type:          'dead_stock',
          severity:      'info',
          icon:          '📦',
          title:         `Dead Stock Detected`,
          message:       `${name} has not sold in ${daysInactive} days with ${item.currentStock} units sitting idle (₹${capitalLocked.toLocaleString('en-IN')} locked).`,
          productId:     doc.id,
          productName:   name,
          category:      item.categoryName || '—',
          stock:         item.currentStock,
          daysInactive,
          capitalLocked,
          createdAt:     nowMs
        });
      }
    }
  });

  // Sort: expired > critical > warning > info
  const severityOrder = { expired: 0, critical: 1, warning: 2, info: 3 };
  alerts.sort((a, b) => (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9));

  return alerts;
}

// ── GET /api/notifications — live smart alerts for shop manager ──────────────
router.get('/', verifyToken, async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const alerts = await generateAlerts(businessId);

    // Fetch dismissed alert IDs from Firestore (manager can dismiss)
    let dismissed = new Set();
    try {
      const dismissedSnap = await db.collection('dismissedAlerts')
        .where('businessId', '==', businessId)
        .get();
      dismissedSnap.forEach(doc => dismissed.add(doc.data().alertId));
    } catch (_) { /* ignore if collection not created yet */ }

    const active = alerts.filter(a => !dismissed.has(a.id));

    const counts = {
      total:    active.length,
      expired:  active.filter(a => a.severity === 'expired').length,
      critical: active.filter(a => a.severity === 'critical').length,
      warning:  active.filter(a => a.severity === 'warning').length,
      info:     active.filter(a => a.severity === 'info').length,
    };

    res.json({ alerts: active, counts });
  } catch (error) {
    next(error);
  }
});

// ── POST /api/notifications/dismiss/:alertId — dismiss a single alert ────────
router.post('/dismiss/:alertId', verifyToken, async (req, res, next) => {
  try {
    const { businessId, role } = req.user;
    if (role !== 'Admin' && role !== 'Manager') {
      return res.status(403).json({ error: 'Only Admin or Manager can dismiss notifications.' });
    }

    const alertId = req.params.alertId;
    // Store dismissal with 24-hour TTL (auto-renews alerts daily)
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await db.collection('dismissedAlerts').add({
      businessId,
      alertId,
      dismissedAt: Timestamp.now(),
      expiresAt:   Timestamp.fromDate(expiresAt)
    });

    res.json({ message: 'Notification dismissed until tomorrow.' });
  } catch (error) {
    next(error);
  }
});

// ── POST /api/notifications/dismiss-all — dismiss all current alerts ─────────
router.post('/dismiss-all', verifyToken, async (req, res, next) => {
  try {
    const { businessId, role } = req.user;
    if (role !== 'Admin' && role !== 'Manager') {
      return res.status(403).json({ error: 'Only Admin or Manager can dismiss notifications.' });
    }

    const alerts = await generateAlerts(businessId);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const batch = db.batch();

    alerts.forEach(a => {
      const ref = db.collection('dismissedAlerts').doc();
      batch.set(ref, {
        businessId,
        alertId:     a.id,
        dismissedAt: Timestamp.now(),
        expiresAt:   Timestamp.fromDate(expiresAt)
      });
    });

    await batch.commit();
    res.json({ message: `All ${alerts.length} notifications dismissed until tomorrow.` });
  } catch (error) {
    next(error);
  }
});

// ── POST /api/notifications/send-email — send branded alert email to manager ─
router.post('/send-email', verifyToken, async (req, res, next) => {
  try {
    const { businessId, email, name, role } = req.user;
    if (role !== 'Admin' && role !== 'Manager') {
      return res.status(403).json({ error: 'Only Admin or Manager can send alert emails.' });
    }
    if (!email) {
      return res.status(400).json({ error: 'No email address found for your account.' });
    }

    const alerts = await generateAlerts(businessId);

    const mapAlertItem = (a) => ({
      productName:  a.productName,
      categoryName: a.category,
      currentStock: a.stock,
      daysLeft:     a.daysLeft,
      daysInactive: a.daysInactive
    });

    const alertSummary = {
      expired:   alerts.filter(a => a.severity === 'expired').map(mapAlertItem),
      critical:  alerts.filter(a => a.type === 'expiry' && a.severity === 'critical').map(mapAlertItem),
      lowStock:  alerts.filter(a => a.type === 'low_stock' || a.type === 'out_of_stock').map(mapAlertItem),
      deadStock: alerts.filter(a => a.type === 'dead_stock').map(mapAlertItem),
    };

    const totalAlerts =
      alertSummary.expired.length +
      alertSummary.critical.length +
      alertSummary.lowStock.length +
      alertSummary.deadStock.length;

    if (totalAlerts === 0) {
      return res.json({ sent: false, totalAlerts: 0, message: 'No active inventory alerts to email.' });
    }

    let businessName = 'Your Store';
    try {
      const bizDoc = await db.collection('businesses').doc(businessId).get();
      if (bizDoc.exists && bizDoc.data().businessName) {
        businessName = bizDoc.data().businessName;
      }
    } catch (_) { /* fallback to default */ }

    const result = await sendStockAlertEmail(email, name || 'Manager', alertSummary, businessName);

    res.json({
      sent:        true,
      to:          email,
      totalAlerts,
      previewUrl:  result?.previewUrl || null,
      message:     result?.previewUrl
        ? `Test alert email generated for ${email}`
        : `Alert email sent to ${email}`
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
