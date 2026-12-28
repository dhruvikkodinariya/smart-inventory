const express = require('express');
const router  = express.Router();
const { db, Timestamp } = require('../firebase-admin');
const verifyToken = require('../middleware/verifyToken');
const checkRole   = require('../middleware/checkRole');
const { assertValidDocId, parseNumber } = require('../utils/validators');
const { roundQty } = require('../utils/measurements');
const { logAuditEvent } = require('../utils/auditLog');
const { getCached, setCached, invalidateBusinessCache } = require('../utils/bizCache');

const bizCol = (businessId, col) =>
  db.collection('businesses').doc(businessId).collection(col);

// GET / — list all inventory for this business
router.get('/', verifyToken, async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const cached = getCached(businessId, 'inventory:all');
    if (cached) return res.json(cached);

    const snapshot = await bizCol(businessId, 'inventory').orderBy('productName').get();
    const items = [];
    snapshot.forEach(doc => items.push({ id: doc.id, ...doc.data() }));
    setCached(businessId, 'inventory:all', items, 20_000);
    res.json(items);
  } catch (error) { next(error); }
});

// PUT /:id — update stock / reorder level
router.put('/:id', verifyToken, checkRole(['Admin', 'Manager']), async (req, res, next) => {
  try {
    const id = assertValidDocId(req.params.id, 'inventory ID');
    const { currentStock, reorderLevel } = req.body;
    const { businessId } = req.user;
    const now = Timestamp.now();

    const invRef = bizCol(businessId, 'inventory').doc(id);
    const invDoc = await invRef.get();
    if (!invDoc.exists) {
      return res.status(404).json({ error: 'Inventory item not found' });
    }

    const update = { updatedAt: now };
    if (currentStock !== undefined) {
      update.currentStock = roundQty(parseNumber(currentStock, 'Current stock', { min: 0 }), 3);
    }
    if (reorderLevel !== undefined) {
      update.reorderLevel = roundQty(parseNumber(reorderLevel, 'Reorder level', { min: 0 }), 3);
    }

    if (Object.keys(update).length === 1) {
      return res.status(400).json({ error: 'No valid fields provided for update' });
    }

    await invRef.update(update);
    if (update.reorderLevel !== undefined) {
      await bizCol(businessId, 'products').doc(id).update({ reorderLevel: update.reorderLevel, updatedAt: now }).catch(() => {});
    }
    invalidateBusinessCache(businessId);

    await logAuditEvent(businessId, {
      action: 'INVENTORY_UPDATED',
      resourceType: 'inventory',
      resourceId: id,
      actor: req.user,
      details: {
        productName: invDoc.data()?.productName || '',
        previousStock: invDoc.data()?.currentStock,
        ...update,
      },
      ip: req.ip,
    });

    res.json({ message: 'Inventory updated' });
  } catch (error) { next(error); }
});

module.exports = router;
