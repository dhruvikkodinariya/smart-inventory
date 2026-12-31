const express = require('express');
const router = express.Router();
const { db, Timestamp } = require('../firebase-admin');
const verifyToken = require('../middleware/verifyToken');
const checkRole = require('../middleware/checkRole');
const { assertValidDocId, sanitizeText, parseNumber } = require('../utils/validators');
const { convertMeasurement, normalizeUnit, roundMoney, roundQty } = require('../utils/measurements');
const { ALLOWED_PAYMENT_METHODS, calculateBillTotals, generateInvoiceNumber } = require('../utils/billingCalc');
const { buildAuditEntry } = require('../utils/auditLog');
const { getCached, setCached, invalidateBusinessCache } = require('../utils/bizCache');

const bizCol = (businessId, col) =>
  db.collection('businesses').doc(businessId).collection(col);

// GET /api/bills — list recent bills for this business
router.get('/', verifyToken, async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const cached = getCached(businessId, 'bills:all');
    if (cached) return res.json(cached);

    const snap = await bizCol(businessId, 'bills')
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get();
    const bills = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    const payload = { bills };
    setCached(businessId, 'bills:all', payload, 15_000);
    res.json(payload);
  } catch (error) {
    next(error);
  }
});

// GET /api/bills/:id — get a single invoice
router.get('/:id', verifyToken, async (req, res, next) => {
  try {
    const id = assertValidDocId(req.params.id, 'bill ID');
    const { businessId } = req.user;
    const doc = await bizCol(businessId, 'bills').doc(id).get();
    if (!doc.exists) return res.status(404).json({ error: 'Bill not found' });
    res.json({ bill: { id: doc.id, ...doc.data() } });
  } catch (error) {
    next(error);
  }
});

// POST /api/bills — create multi-item invoice & atomically deduct stock + log sales
router.post('/', verifyToken, async (req, res, next) => {
  try {
    const {
      items,
      customerName = 'Walk-in Customer',
      customerPhone = '',
      paymentMethod = 'Cash',
      discountType = 'amount',
      discountValue = 0,
      taxPercent = 0,
      notes = '',
    } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Add at least one product to create a bill.' });
    }
    if (items.length > 50) {
      return res.status(400).json({ error: 'Maximum 50 line items allowed per bill.' });
    }

    const cleanCustomer = sanitizeText(customerName || 'Walk-in Customer', 'Customer name', { required: false, maxLen: 100 }) || 'Walk-in Customer';
    const cleanPhone = sanitizeText(customerPhone || '', 'Customer phone', { required: false, maxLen: 24 });
    const cleanNotes = sanitizeText(notes || '', 'Notes', { required: false, maxLen: 300 });
    const cleanMethod = ALLOWED_PAYMENT_METHODS.has(paymentMethod) ? paymentMethod : 'Cash';
    const cleanDiscVal = parseNumber(discountValue ?? 0, 'Discount', { required: false, min: 0, max: 1e7 }) ?? 0;
    const cleanTaxPct = parseNumber(taxPercent ?? 0, 'Tax %', { required: false, min: 0, max: 100 }) ?? 0;

    const normalizedLines = items.map((line, idx) => {
      const productId = assertValidDocId(line.productId, `item[${idx}].productId`);
      const qty = parseNumber(line.quantitySold, `item[${idx}].quantitySold`, { min: 0.001, max: 100000 });
      const saleUnit = line.saleUnit ? normalizeUnit(line.saleUnit, null) : null;
      if (line.saleUnit && !saleUnit) {
        const err = new Error(`Invalid measurement unit: ${line.saleUnit}`);
        err.status = 400;
        throw err;
      }
      return { productId, qty, saleUnit };
    });

    const { businessId, uid, name: billedByName } = req.user;
    const uniqueProductIds = [...new Set(normalizedLines.map(l => l.productId))];
    const billRef = bizCol(businessId, 'bills').doc();
    const auditRef = bizCol(businessId, 'auditLogs').doc();
    const invoiceNumber = generateInvoiceNumber();

    let createdBill = null;

    await db.runTransaction(async (t) => {
      // Read all referenced inventory documents inside the transaction
      const invDocs = await Promise.all(
        uniqueProductIds.map(pid => t.get(bizCol(businessId, 'inventory').doc(pid)))
      );

      const invMap = new Map();
      invDocs.forEach((doc, idx) => {
        const pid = uniqueProductIds[idx];
        if (!doc.exists) {
          const err = new Error(`Product not found in inventory (${pid})`);
          err.status = 404;
          throw err;
        }
        invMap.set(pid, doc.data());
      });

      const deductedByProduct = new Map();
      const resolvedItems = [];

      for (const line of normalizedLines) {
        const inv = invMap.get(line.productId);
        const baseUnit = normalizeUnit(inv.unit, 'pcs') || 'pcs';
        const usedSaleUnit = line.saleUnit || baseUnit;
        const baseDeducted = convertMeasurement(line.qty, usedSaleUnit, baseUnit);
        if (baseDeducted <= 0) {
          const err = new Error(`Quantity too small for ${inv.productName}`);
          err.status = 400;
          throw err;
        }

        const totalDeductedSoFar = (deductedByProduct.get(line.productId) || 0) + baseDeducted;
        if ((inv.currentStock || 0) + 1e-9 < totalDeductedSoFar) {
          const err = new Error(
            `Insufficient stock for ${inv.productName}. Available: ${roundQty(inv.currentStock || 0, 3)} ${baseUnit}`
          );
          err.status = 400;
          throw err;
        }

        deductedByProduct.set(line.productId, roundQty(totalDeductedSoFar, 4));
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
        lineTotals: resolvedItems.map(r => r.lineTotal),
        discountType,
        discountValue: cleanDiscVal,
        taxPercent: cleanTaxPct,
      });

      const now = Timestamp.now();

      // Deduct inventory stocks
      for (const [pid, deducted] of deductedByProduct.entries()) {
        const inv = invMap.get(pid);
        const newStock = Math.max(0, roundQty((inv.currentStock || 0) - deducted, 3));
        t.update(bizCol(businessId, 'inventory').doc(pid), {
          currentStock: newStock,
          lastSaleAt: now,
        });
      }

      // Create corresponding sales entries so Reports & Analytics stay 100% synced
      for (const item of resolvedItems) {
        const saleRef = bizCol(businessId, 'sales').doc();
        t.set(saleRef, {
          billId: billRef.id,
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
          soldBy: uid,
          soldByName: billedByName || '',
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
        billedBy: uid,
        billedByName: billedByName || '',
        createdAt: now,
      };

      t.set(billRef, billData);
      t.set(auditRef, buildAuditEntry({
        action: 'BILL_CREATED',
        resourceType: 'bill',
        resourceId: billRef.id,
        actor: req.user,
        details: {
          invoiceNumber,
          customerName: cleanCustomer,
          paymentMethod: cleanMethod,
          itemCount: resolvedItems.length,
          grandTotal: totals.grandTotal,
        },
        ip: req.ip,
      }));

      createdBill = { id: billRef.id, ...billData };
    });

    invalidateBusinessCache(businessId);
    res.json({ message: 'Bill generated successfully', bill: createdBill });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/bills/:id — Admin voids bill & restores inventory stock
router.delete('/:id', verifyToken, checkRole(['Admin']), async (req, res, next) => {
  try {
    const id = assertValidDocId(req.params.id, 'bill ID');
    const { businessId } = req.user;
    const billRef = bizCol(businessId, 'bills').doc(id);
    const auditRef = bizCol(businessId, 'auditLogs').doc();

    await db.runTransaction(async (t) => {
      const billDoc = await t.get(billRef);
      if (!billDoc.exists) {
        const err = new Error('Bill not found');
        err.status = 404;
        throw err;
      }

      const bill = billDoc.data();
      if (bill.status === 'voided') {
        const err = new Error('Bill is already voided.');
        err.status = 400;
        throw err;
      }

      const restoreMap = new Map();
      (bill.items || []).forEach(item => {
        const qty = Number(item.baseQuantityDeducted ?? item.quantitySold ?? 0);
        if (item.productId && qty > 0) {
          restoreMap.set(item.productId, roundQty((restoreMap.get(item.productId) || 0) + qty, 4));
        }
      });

      const pids = Array.from(restoreMap.keys());
      const [invDocs, linkedSalesSnap] = await Promise.all([
        Promise.all(pids.map(pid => t.get(bizCol(businessId, 'inventory').doc(pid)))),
        t.get(bizCol(businessId, 'sales').where('billId', '==', id)),
      ]);

      const now = Timestamp.now();
      invDocs.forEach((doc, idx) => {
        if (!doc.exists) return;
        const pid = pids[idx];
        const current = Number(doc.data()?.currentStock || 0);
        t.update(bizCol(businessId, 'inventory').doc(pid), {
          currentStock: roundQty(current + restoreMap.get(pid), 3),
          updatedAt: now,
        });
      });

      // Remove linked sales records inside the same transaction so Reports & Analytics stay accurate
      linkedSalesSnap.docs.forEach((saleDoc) => {
        t.delete(saleDoc.ref);
      });

      t.update(billRef, { status: 'voided', voidedAt: now, voidedBy: req.user.uid });
      t.set(auditRef, buildAuditEntry({
        action: 'BILL_VOIDED',
        resourceType: 'bill',
        resourceId: id,
        actor: req.user,
        details: { invoiceNumber: bill.invoiceNumber, grandTotal: bill.grandTotal },
        ip: req.ip,
      }));
    });

    invalidateBusinessCache(businessId);
    res.json({ message: 'Bill voided and stock restored.' });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
