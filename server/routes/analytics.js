const express = require('express');
const router = express.Router();
const { db, Timestamp } = require('../firebase-admin');
const verifyToken = require('../middleware/verifyToken');
const { getCached, setCached } = require('../utils/bizCache');

const bizCol = (businessId, col) =>
  db.collection('businesses').doc(businessId).collection(col);

function tsToMs(ts, fallback = Date.now()) {
  if (!ts) return fallback;
  if (ts._seconds !== undefined) return ts._seconds * 1000;
  if (ts.seconds !== undefined) return ts.seconds * 1000;
  const parsed = new Date(ts).getTime();
  return Number.isNaN(parsed) ? fallback : parsed;
}

// GET /overview — single-pass combined dashboard payload (1 Firestore read instead of 5)
router.get('/overview', verifyToken, async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const cached = getCached(businessId, 'analytics:overview');
    if (cached) return res.json(cached);

    const nowMs = Date.now();
    const in90days = nowMs + 90 * 86400000;
    const sixMonthsAgo = Timestamp.fromMillis(nowMs - 180 * 86400000);

    const [invSnap, salesSnap] = await Promise.all([
      bizCol(businessId, 'inventory').get(),
      bizCol(businessId, 'sales').where('transactionDate', '>=', sixMonthsAgo).get(),
    ]);

    let totalProducts = 0;
    let totalInventoryValue = 0;
    let capitalLockedInDeadStock = 0;
    let lowStockCount = 0;
    const deadStock = [];
    const expiring = [];
    const catMap = {};

    invSnap.forEach(doc => {
      const item = { id: doc.id, ...doc.data() };
      const stock = Number(item.currentStock) || 0;
      const unitPrice = Number(item.unitPrice) || 0;
      const costPrice = Number(item.costPrice) || 0;
      const reorderLevel = Number(item.reorderLevel) || 0;
      const cat = item.categoryName || 'Uncategorized';
      catMap[cat] = (catMap[cat] || 0) + stock * unitPrice;

      if (stock > 0) {
        totalProducts++;
        totalInventoryValue += stock * unitPrice;

        const lastSaleMs = tsToMs(item.lastSaleAt, nowMs);
        const daysInactive = Math.floor((nowMs - lastSaleMs) / 86400000);
        if (daysInactive > 90) {
          const capitalLocked = stock * costPrice;
          capitalLockedInDeadStock += capitalLocked;
          deadStock.push({ ...item, daysInactive, capitalLocked });
        }
        if (stock <= reorderLevel) lowStockCount++;
      }

      if (item.expiryDate) {
        const expiryMs = tsToMs(item.expiryDate, NaN);
        if (!Number.isNaN(expiryMs) && expiryMs <= in90days) {
          const daysLeft = Math.ceil((expiryMs - nowMs) / 86400000);
          const urgency = daysLeft <= 0 ? 'expired' : daysLeft <= 7 ? 'critical' : daysLeft <= 30 ? 'warning' : 'soon';
          expiring.push({ ...item, expiryMs, daysLeft, urgency });
        }
      }
    });

    deadStock.sort((a, b) => b.daysInactive - a.daysInactive);
    expiring.sort((a, b) => a.expiryMs - b.expiryMs);

    const monthMap = {};
    salesSnap.forEach(doc => {
      const sale = doc.data();
      const date = new Date(tsToMs(sale.transactionDate, nowMs));
      const key = date.toLocaleString('en-US', { month: 'short', year: '2-digit' });
      if (!monthMap[key]) monthMap[key] = { total: 0, qty: 0 };
      monthMap[key].total += sale.totalAmount || 0;
      monthMap[key].qty += sale.baseQuantityDeducted ?? sale.quantitySold ?? 0;
    });

    const categories = Object.keys(catMap);
    const months = Object.keys(monthMap);

    const payload = {
      summary: { totalProducts, totalInventoryValue, capitalLockedInDeadStock, lowStockCount },
      deadStock: { deadStock: deadStock.slice(0, 10), totalCapitalLocked: capitalLockedInDeadStock, totalItems: deadStock.length },
      salesTrend: {
        months,
        totals: months.map(m => Math.round(monthMap[m].total)),
        quantities: months.map(m => monthMap[m].qty),
      },
      byCategory: { categories, values: categories.map(c => Math.round(catMap[c])) },
      expiringSoon: {
        expiring,
        counts: {
          expired: expiring.filter(i => i.urgency === 'expired').length,
          critical: expiring.filter(i => i.urgency === 'critical').length,
          warning: expiring.filter(i => i.urgency === 'warning').length,
          soon: expiring.filter(i => i.urgency === 'soon').length,
        },
      },
    };

    setCached(businessId, 'analytics:overview', payload, 15_000);
    res.json(payload);
  } catch (error) { next(error); }
});

// GET /dead-stock — items with stock > 0 and no sale in 90+ days
router.get('/dead-stock', verifyToken, async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const cutoff = Timestamp.fromMillis(Date.now() - 90 * 24 * 60 * 60 * 1000);

    // NOTE: This query requires a Firestore composite index on (currentStock, lastSaleAt).
    // If it fails, Firebase will log a link in the console — click it to create the index.
    let snapshot;
    try {
      snapshot = await bizCol(businessId, 'inventory')
        .where('currentStock', '>', 0)
        .where('lastSaleAt', '<=', cutoff)
        .orderBy('currentStock')
        .orderBy('lastSaleAt', 'asc')
        .get();
    } catch (indexErr) {
      // Fallback: fetch all and filter client-side if index not created yet
      console.warn('Composite index missing — falling back to client-side filter:', indexErr.message);
      snapshot = await bizCol(businessId, 'inventory').get();
    }

    const deadStock = [];
    let totalCapitalLocked = 0;

    snapshot.forEach(doc => {
      const item = { id: doc.id, ...doc.data() };
      const lastSaleMs = item.lastSaleAt?._seconds
        ? item.lastSaleAt._seconds * 1000
        : Date.now();
      const daysInactive = Math.floor((Date.now() - lastSaleMs) / (1000 * 60 * 60 * 24));

      if (item.currentStock > 0 && daysInactive > 90) {
        const capitalLocked = item.currentStock * (item.costPrice || 0);
        deadStock.push({ ...item, daysInactive, capitalLocked });
        totalCapitalLocked += capitalLocked;
      }
    });

    deadStock.sort((a, b) => b.daysInactive - a.daysInactive);

    res.json({ deadStock, totalCapitalLocked, totalItems: deadStock.length });
  } catch (error) { next(error); }
});

// GET /low-stock — items where currentStock <= reorderLevel
router.get('/low-stock', verifyToken, async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const snapshot = await bizCol(businessId, 'inventory').get();
    const lowStock = [];
    snapshot.forEach(doc => {
      const item = { id: doc.id, ...doc.data() };
      if (item.currentStock > 0 && item.currentStock <= item.reorderLevel) {
        lowStock.push(item);
      }
    });
    res.json({ lowStock, totalItems: lowStock.length });
  } catch (error) { next(error); }
});

// GET /summary — dashboard stat cards
router.get('/summary', verifyToken, async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const snapshot = await bizCol(businessId, 'inventory').get();
    const cutoffMs = Date.now() - 90 * 24 * 60 * 60 * 1000;

    let totalProducts = 0, totalInventoryValue = 0,
      capitalLockedInDeadStock = 0, lowStockCount = 0;

    snapshot.forEach(doc => {
      const item = doc.data();
      if (item.currentStock <= 0) return;
      totalProducts++;
      totalInventoryValue += item.currentStock * (item.unitPrice || 0);

      const lastSaleMs = item.lastSaleAt?._seconds
        ? item.lastSaleAt._seconds * 1000 : Date.now();
      const daysInactive = Math.floor((Date.now() - lastSaleMs) / (1000 * 60 * 60 * 24));

      if (daysInactive > 90) capitalLockedInDeadStock += item.currentStock * (item.costPrice || 0);
      if (item.currentStock <= item.reorderLevel) lowStockCount++;
    });

    res.json({ totalProducts, totalInventoryValue, capitalLockedInDeadStock, lowStockCount });
  } catch (error) { next(error); }
});

// GET /sales-trend — last 6 months sales grouped by month
router.get('/sales-trend', verifyToken, async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const sixMonthsAgo = Timestamp.fromMillis(Date.now() - 180 * 24 * 60 * 60 * 1000);

    const snapshot = await bizCol(businessId, 'sales')
      .where('transactionDate', '>=', sixMonthsAgo)
      .get();

    const monthMap = {};
    snapshot.forEach(doc => {
      const sale = doc.data();
      const date = sale.transactionDate?._seconds
        ? new Date(sale.transactionDate._seconds * 1000)
        : new Date();
      const key = date.toLocaleString('default', { month: 'short', year: '2-digit' });
      if (!monthMap[key]) monthMap[key] = { total: 0, qty: 0 };
      monthMap[key].total += sale.totalAmount || 0;
      monthMap[key].qty += sale.baseQuantityDeducted ?? sale.quantitySold ?? 0;
    });

    const months = Object.keys(monthMap);
    const totals = months.map(m => Math.round(monthMap[m].total));
    const quantities = months.map(m => monthMap[m].qty);

    res.json({ months, totals, quantities });
  } catch (error) { next(error); }
});

// GET /by-category — inventory value grouped by category
router.get('/by-category', verifyToken, async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const snapshot = await bizCol(businessId, 'inventory').get();
    const catMap = {};

    snapshot.forEach(doc => {
      const item = doc.data();
      const cat = item.categoryName || 'Uncategorized';
      if (!catMap[cat]) catMap[cat] = 0;
      catMap[cat] += (item.currentStock || 0) * (item.unitPrice || 0);
    });

    const categories = Object.keys(catMap);
    const values = categories.map(c => Math.round(catMap[c]));

    res.json({ categories, values });
  } catch (error) { next(error); }
});

// GET /expiring-soon — items expiring within 90 days
router.get('/expiring-soon', verifyToken, async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const nowMs = Date.now();
    const in90days = nowMs + 90 * 24 * 60 * 60 * 1000;

    const snapshot = await bizCol(businessId, 'inventory').get();
    const expiring = [];

    snapshot.forEach(doc => {
      const item = { id: doc.id, ...doc.data() };
      if (!item.expiryDate) return;

      // Handle both Firestore Timestamp and raw date strings
      const expiryMs = item.expiryDate._seconds
        ? item.expiryDate._seconds * 1000
        : item.expiryDate.seconds
          ? item.expiryDate.seconds * 1000
          : new Date(item.expiryDate).getTime();

      if (isNaN(expiryMs) || expiryMs > in90days) return;

      const daysLeft = Math.ceil((expiryMs - nowMs) / (1000 * 60 * 60 * 24));

      let urgency = 'soon';               // 31–90 days
      if (daysLeft <= 0) urgency = 'expired';
      else if (daysLeft <= 7) urgency = 'critical';
      else if (daysLeft <= 30) urgency = 'warning';

      expiring.push({ ...item, expiryMs, daysLeft, urgency });
    });

    expiring.sort((a, b) => a.expiryMs - b.expiryMs);

    res.json({
      expiring,
      counts: {
        expired: expiring.filter(i => i.urgency === 'expired').length,
        critical: expiring.filter(i => i.urgency === 'critical').length,
        warning: expiring.filter(i => i.urgency === 'warning').length,
        soon: expiring.filter(i => i.urgency === 'soon').length,
      }
    });
  } catch (error) { next(error); }
});

module.exports = router;
