const express = require('express');
const router  = express.Router();
const { db, Timestamp } = require('../firebase-admin');
const verifyToken = require('../middleware/verifyToken');
const checkRole   = require('../middleware/checkRole');
const { assertValidDocId, sanitizeText, parseNumber, parseOptionalDate, sanitizeImageUrl } = require('../utils/validators');
const { normalizeUnit, roundQty } = require('../utils/measurements');
const { logAuditEvent } = require('../utils/auditLog');
const { getCached, setCached, invalidateBusinessCache } = require('../utils/bizCache');

router.use(verifyToken);

// Helper — business-scoped collection references
const bizCol = (businessId, col) =>
  db.collection('businesses').doc(businessId).collection(col);

// GET / — fetch all inventory for this business
router.get('/', async (req, res, next) => {
  try {
    const { search, category } = req.query;
    const { businessId } = req.user;

    let items = getCached(businessId, 'products:all');
    if (!items) {
      const snapshot = await bizCol(businessId, 'inventory').get();
      items = [];
      snapshot.forEach(doc => items.push({ id: doc.id, ...doc.data() }));
      setCached(businessId, 'products:all', items, 20_000);
    }

    if (category) {
      items = items.filter(i => i.categoryName === category);
    }
    if (search) {
      const s = search.toLowerCase();
      items = items.filter(i => (i.productName || '').toLowerCase().includes(s));
    }

    res.json(items);
  } catch (error) { next(error); }
});

// POST / — add product (creates both /products and /inventory docs)
router.post('/', checkRole(['Admin', 'Manager']), async (req, res, next) => {
  try {
    const { name, categoryId, categoryName, unitPrice, costPrice,
            reorderLevel, batchNumber, initialStock, expiryDate,
            unit, imageUrl } = req.body;
    const { businessId } = req.user;

    const cleanName     = sanitizeText(name, 'Product name', { maxLen: 120 });
    const cleanCatName  = sanitizeText(categoryName, 'Category name', { maxLen: 80 });
    const cleanCatId    = sanitizeText(categoryId || cleanCatName.toLowerCase().replace(/\s+/g, '-'), 'Category ID', { required: false, maxLen: 80 }) || 'general';
    const cleanBatch    = sanitizeText(batchNumber || 'BATCH-1', 'Batch number', { required: false, maxLen: 40 }) || 'BATCH-1';
    const validUnit     = normalizeUnit(unit, 'pcs');
    if (!validUnit) {
      return res.status(400).json({ error: 'Invalid measurement unit.' });
    }
    const cleanImageUrl     = sanitizeImageUrl(imageUrl, 'Product image');
    const validUnitPrice    = parseNumber(unitPrice, 'Unit price', { min: 0 });
    const validCostPrice    = parseNumber(costPrice, 'Cost price', { min: 0 });
    const validReorderLevel = roundQty(parseNumber(reorderLevel, 'Reorder level', { min: 0 }), 3);
    const validStock        = roundQty(parseNumber(initialStock ?? 0, 'Initial stock', { required: false, min: 0 }) ?? 0, 3);
    const parsedExpDate     = parseOptionalDate(expiryDate, 'expiry date');

    const newId      = db.collection('businesses').doc().id;
    const now        = Timestamp.now();
    const expDate    = parsedExpDate ? Timestamp.fromDate(parsedExpDate) : null;

    const productData = {
      name:         cleanName,
      categoryId:   cleanCatId,
      categoryName: cleanCatName,
      unit:         validUnit,
      imageUrl:     cleanImageUrl,
      unitPrice:    validUnitPrice,
      costPrice:    validCostPrice,
      reorderLevel: validReorderLevel,
      createdAt:    now,
      updatedAt:    now,
      status:       'active'
    };

    const inventoryData = {
      productId:    newId,
      productName:  cleanName,
      categoryId:   cleanCatId,
      categoryName: cleanCatName,
      unit:         validUnit,
      imageUrl:     cleanImageUrl,
      batchNumber:  cleanBatch,
      currentStock: validStock,
      dateAdded:    now,
      expiryDate:   expDate,
      lastSaleAt:   now,
      unitPrice:    validUnitPrice,
      costPrice:    validCostPrice,
      reorderLevel: validReorderLevel
    };

    const batch = db.batch();
    batch.set(bizCol(businessId, 'products').doc(newId),   productData);
    batch.set(bizCol(businessId, 'inventory').doc(newId),  inventoryData);
    await batch.commit();
    invalidateBusinessCache(businessId);

    await logAuditEvent(businessId, {
      action: 'PRODUCT_CREATED',
      resourceType: 'product',
      resourceId: newId,
      actor: req.user,
      details: { name: cleanName, categoryName: cleanCatName, unit: validUnit, initialStock: validStock, unitPrice: validUnitPrice },
      ip: req.ip,
    });

    res.json({ message: 'Product added', productId: newId });
  } catch (error) { next(error); }
});

// PUT /:id — update product
router.put('/:id', checkRole(['Admin', 'Manager']), async (req, res, next) => {
  try {
    const id = assertValidDocId(req.params.id, 'product ID');
    const { name, categoryName, unitPrice, costPrice, reorderLevel, unit, imageUrl } = req.body;
    const { businessId } = req.user;
    const now = Timestamp.now();

    const prodRef = bizCol(businessId, 'products').doc(id);
    const invRef  = bizCol(businessId, 'inventory').doc(id);
    const prodDoc = await prodRef.get();
    if (!prodDoc.exists) {
      return res.status(404).json({ error: 'Product not found' });
    }

    const productUpdate   = { updatedAt: now };
    const inventoryUpdate = { updatedAt: now };

    if (name !== undefined) {
      const cleanName = sanitizeText(name, 'Product name', { maxLen: 120 });
      productUpdate.name = cleanName;
      inventoryUpdate.productName = cleanName;
    }
    if (categoryName !== undefined) {
      const cleanCat = sanitizeText(categoryName, 'Category name', { maxLen: 80 });
      productUpdate.categoryName = cleanCat;
      inventoryUpdate.categoryName = cleanCat;
    }
    if (unit !== undefined) {
      const validUnit = normalizeUnit(unit, null);
      if (!validUnit) return res.status(400).json({ error: 'Invalid measurement unit.' });
      productUpdate.unit = validUnit;
      inventoryUpdate.unit = validUnit;
    }
    if (imageUrl !== undefined) {
      const cleanImageUrl = sanitizeImageUrl(imageUrl, 'Product image');
      productUpdate.imageUrl = cleanImageUrl;
      inventoryUpdate.imageUrl = cleanImageUrl;
    }
    if (unitPrice !== undefined) {
      const validUp = parseNumber(unitPrice, 'Unit price', { min: 0 });
      productUpdate.unitPrice = validUp;
      inventoryUpdate.unitPrice = validUp;
    }
    if (costPrice !== undefined) {
      const validCp = parseNumber(costPrice, 'Cost price', { min: 0 });
      productUpdate.costPrice = validCp;
      inventoryUpdate.costPrice = validCp;
    }
    if (reorderLevel !== undefined) {
      const validRl = roundQty(parseNumber(reorderLevel, 'Reorder level', { min: 0 }), 3);
      productUpdate.reorderLevel = validRl;
      inventoryUpdate.reorderLevel = validRl;
    }

    const batch = db.batch();
    batch.update(prodRef, productUpdate);
    batch.update(invRef,  inventoryUpdate);
    await batch.commit();
    invalidateBusinessCache(businessId);

    const auditDetails = { ...productUpdate };
    if (auditDetails.imageUrl) {
      auditDetails.imageUpdated = true;
      delete auditDetails.imageUrl;
    }
    await logAuditEvent(businessId, {
      action: 'PRODUCT_UPDATED',
      resourceType: 'product',
      resourceId: id,
      actor: req.user,
      details: auditDetails,
      ip: req.ip,
    });

    res.json({ message: 'Product updated' });
  } catch (error) { next(error); }
});

// DELETE /:id — delete product (Admin only)
router.delete('/:id', checkRole(['Admin']), async (req, res, next) => {
  try {
    const id = assertValidDocId(req.params.id, 'product ID');
    const { businessId } = req.user;

    const prodRef = bizCol(businessId, 'products').doc(id);
    const prodDoc = await prodRef.get();
    if (!prodDoc.exists) {
      return res.status(404).json({ error: 'Product not found' });
    }

    const batch = db.batch();
    batch.delete(prodRef);
    batch.delete(bizCol(businessId, 'inventory').doc(id));
    await batch.commit();
    invalidateBusinessCache(businessId);

    await logAuditEvent(businessId, {
      action: 'PRODUCT_DELETED',
      resourceType: 'product',
      resourceId: id,
      actor: req.user,
      details: { name: prodDoc.data()?.name || '' },
      ip: req.ip,
    });

    res.json({ message: 'Product deleted' });
  } catch (error) { next(error); }
});

module.exports = router;
