const express = require('express');
const router  = express.Router();
const { db, FieldValue, Timestamp } = require('../firebase-admin');
const verifyToken = require('../middleware/verifyToken');
const { assertValidDocId, parseNumber } = require('../utils/validators');
const { convertMeasurement, normalizeUnit, roundQty, roundMoney } = require('../utils/measurements');
const { buildAuditEntry } = require('../utils/auditLog');
const { invalidateBusinessCache } = require('../utils/bizCache');

const bizCol = (businessId, col) =>
  db.collection('businesses').doc(businessId).collection(col);

// POST / — log a sale with unit conversion (atomic Firestore transaction)
router.post('/', verifyToken, async (req, res, next) => {
  try {
    const { productId, quantitySold, saleUnit } = req.body;
    const { businessId, uid, name: soldByName } = req.user;

    const cleanProductId = assertValidDocId(productId, 'productId');
    const billedQty = parseNumber(quantitySold, 'quantitySold', { min: 0.001, max: 100000 });

    const inventoryRef = bizCol(businessId, 'inventory').doc(cleanProductId);
    const saleRef      = bizCol(businessId, 'sales').doc();
    const auditRef     = bizCol(businessId, 'auditLogs').doc();

    let newStock, transactionId, totalAmount, baseDeducted, usedSaleUnit, baseUnit;

    await db.runTransaction(async (t) => {
      const invDoc = await t.get(inventoryRef);
      if (!invDoc.exists) {
        const err = new Error('Product not found in inventory');
        err.status = 404;
        throw err;
      }

      const inv = invDoc.data();
      baseUnit = normalizeUnit(inv.unit, 'pcs') || 'pcs';
      usedSaleUnit = saleUnit ? normalizeUnit(saleUnit, null) : baseUnit;
      if (!usedSaleUnit) {
        const err = new Error(`Invalid measurement unit: ${saleUnit}`);
        err.status = 400;
        throw err;
      }

      baseDeducted = convertMeasurement(billedQty, usedSaleUnit, baseUnit);
      if (baseDeducted <= 0) {
        const err = new Error('Sale quantity is too small to deduct.');
        err.status = 400;
        throw err;
      }

      if ((inv.currentStock || 0) + 1e-9 < baseDeducted) {
        const err = new Error(`Insufficient stock. Available: ${roundQty(inv.currentStock || 0, 3)} ${baseUnit}`);
        err.status = 400;
        throw err;
      }

      newStock      = Math.max(0, roundQty((inv.currentStock || 0) - baseDeducted, 3));
      transactionId = saleRef.id;
      const now     = Timestamp.now();
      totalAmount   = roundMoney(baseDeducted * (inv.unitPrice || 0));

      // Decrement stock + update lastSaleAt
      t.update(inventoryRef, {
        currentStock: newStock,
        lastSaleAt:   now
      });

      // Create sale record with measurement details
      t.set(saleRef, {
        productId:            cleanProductId,
        productName:          inv.productName,
        categoryName:         inv.categoryName,
        quantitySold:         roundQty(billedQty, 3),
        saleUnit:             usedSaleUnit,
        baseQuantityDeducted: baseDeducted,
        baseUnit,
        unitPrice:            inv.unitPrice,
        totalAmount,
        transactionDate:      now,
        soldBy:               uid,
        soldByName:           soldByName || ''
      });

      // Atomic immutable audit log entry
      t.set(auditRef, buildAuditEntry({
        action: 'SALE_LOGGED',
        resourceType: 'sale',
        resourceId: transactionId,
        actor: req.user,
        details: {
          productId: cleanProductId,
          productName: inv.productName,
          billed: `${roundQty(billedQty, 3)} ${usedSaleUnit}`,
          deducted: `${baseDeducted} ${baseUnit}`,
          totalAmount,
          newStock: `${newStock} ${baseUnit}`,
        },
        ip: req.ip,
      }));
    });

    invalidateBusinessCache(businessId);

    res.json({
      message: 'Sale logged',
      newStock,
      baseUnit,
      baseDeducted,
      saleUnit: usedSaleUnit,
      totalAmount,
      transactionId
    });
  } catch (error) {
    next(error);
  }
});

// GET / — last 100 sales for this business
router.get('/', verifyToken, async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const snapshot = await bizCol(businessId, 'sales')
      .orderBy('transactionDate', 'desc')
      .limit(100)
      .get();
    const sales = [];
    snapshot.forEach(doc => sales.push({ id: doc.id, ...doc.data() }));
    res.json(sales);
  } catch (error) { next(error); }
});

module.exports = router;
