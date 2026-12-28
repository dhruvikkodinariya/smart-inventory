const express = require('express');
const router  = express.Router();
const { db, Timestamp } = require('../firebase-admin');
const verifyToken = require('../middleware/verifyToken');

const bizCol = (businessId, col) =>
  db.collection('businesses').doc(businessId).collection(col);

/**
 * GET /api/reports/sales
 * Query params:
 *   range  = 'today' | 'week' | 'month' | 'quarter' | 'year' | 'custom'
 *   from   = ISO date string (for custom range)
 *   to     = ISO date string (for custom range)
 *   category = category name filter (optional)
 */
router.get('/sales', verifyToken, async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const { range = 'month', from, to, category } = req.query;

    // ── Compute date bounds ────────────────────────────────────────────────
    let startMs, endMs;
    const now = Date.now();

    if (range === 'today') {
      const d = new Date(); d.setHours(0, 0, 0, 0);
      startMs = d.getTime(); endMs = now;
    } else if (range === 'week') {
      const d = new Date(); d.setDate(d.getDate() - 6); d.setHours(0, 0, 0, 0);
      startMs = d.getTime(); endMs = now;
    } else if (range === 'month') {
      const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0);
      startMs = d.getTime(); endMs = now;
    } else if (range === 'quarter') {
      const d = new Date(); d.setMonth(d.getMonth() - 3); d.setHours(0, 0, 0, 0);
      startMs = d.getTime(); endMs = now;
    } else if (range === 'year') {
      const d = new Date(); d.setMonth(0, 1); d.setHours(0, 0, 0, 0);
      startMs = d.getTime(); endMs = now;
    } else if (range === 'custom' && from && to) {
      startMs = new Date(from).setHours(0, 0, 0, 0);
      endMs   = new Date(to).setHours(23, 59, 59, 999);
    } else {
      const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0);
      startMs = d.getTime(); endMs = now;
    }

    const startTs = Timestamp.fromMillis(startMs);
    const endTs   = Timestamp.fromMillis(endMs);

    // ── Fetch sales from Firestore ─────────────────────────────────────────
    const snapshot = await bizCol(businessId, 'sales')
      .where('transactionDate', '>=', startTs)
      .where('transactionDate', '<=', endTs)
      .orderBy('transactionDate', 'desc')
      .get();

    let sales = [];
    snapshot.forEach(doc => sales.push({ id: doc.id, ...doc.data() }));

    if (category) {
      sales = sales.filter(s => s.categoryName === category);
    }

    // ── Per-product summary ────────────────────────────────────────────────
    const productMap = {};
    sales.forEach(s => {
      const key = s.productId;
      if (!productMap[key]) {
        productMap[key] = {
          productId:    s.productId,
          productName:  s.productName  || 'Unknown',
          categoryName: s.categoryName || '—',
          unitPrice:    s.unitPrice    || 0,
          totalQty:     0,
          totalRevenue: 0,
          transactions: 0,
        };
      }
      productMap[key].totalQty      += s.baseQuantityDeducted ?? s.quantitySold ?? 0;
      productMap[key].unit          =  productMap[key].unit || s.baseUnit || s.saleUnit || 'pcs';
      productMap[key].totalRevenue  += s.totalAmount  || 0;
      productMap[key].transactions  += 1;
    });

    const productSummary = Object.values(productMap)
      .sort((a, b) => b.totalRevenue - a.totalRevenue);

    // ── Totals ─────────────────────────────────────────────────────────────
    const totalRevenue      = sales.reduce((s, x) => s + (x.totalAmount  || 0), 0);
    const totalUnitsSold    = Math.round(sales.reduce((s, x) => s + (x.baseQuantityDeducted ?? x.quantitySold ?? 0), 0) * 1000) / 1000;
    const totalTransactions = sales.length;

    // ── Daily breakdown ────────────────────────────────────────────────────
    const dailyMap = {};
    sales.forEach(s => {
      const ts  = s.transactionDate?._seconds
        ? new Date(s.transactionDate._seconds * 1000)
        : new Date();
      const day = ts.toISOString().slice(0, 10);
      if (!dailyMap[day]) dailyMap[day] = { revenue: 0, qty: 0 };
      dailyMap[day].revenue += s.totalAmount  || 0;
      dailyMap[day].qty     += s.quantitySold || 0;
    });

    const days         = Object.keys(dailyMap).sort();
    const dailyRevenue = days.map(d => Math.round(dailyMap[d].revenue));
    const dailyQty     = days.map(d => dailyMap[d].qty);

    res.json({
      sales,
      productSummary,
      totals: { totalRevenue, totalUnitsSold, totalTransactions },
      daily:  { days, dailyRevenue, dailyQty },
      range:  { startMs, endMs }
    });
  } catch (error) { next(error); }
});

module.exports = router;
