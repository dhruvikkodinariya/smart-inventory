const express = require('express');
const router  = express.Router();
const { db, Timestamp } = require('../firebase-admin');
const verifyToken = require('../middleware/verifyToken');
const checkRole   = require('../middleware/checkRole');
const { sendAlertsForBusiness } = require('../scheduler');
const { logAuditEvent } = require('../utils/auditLog');
const { invalidateBusinessCache } = require('../utils/bizCache');

const categoriesList = [
  'Food & Beverage',
  'Pharmaceuticals & Healthcare',
  'Personal Care & Cosmetics'
];

const bizCol = (businessId, col) =>
  db.collection('businesses').doc(businessId).collection(col);

const generateSeedData = () => {
  const now = Date.now();
  const D   = 24 * 60 * 60 * 1000; // 1 day in ms

  // expiry helpers — relative to today
  const daysFromNow  = (n) => new Date(now + n * D);
  const daysAgo      = (n) => new Date(now - n * D);

  const products = [
    // ── 1. Food & Beverage (12 items with measurement units & expiry dates) ──
    { name: 'Sugar (Loose 20kg Bag)',      cat: 'Food & Beverage', unit: 'kg',  cp:  38, up:   46, stock: 20, reorder: 5,  expiry: daysFromNow(300) }, // Bulk 20kg loose measurement demo
    { name: 'Basmati Rice 5kg',            cat: 'Food & Beverage', unit: 'kg',  cp:  90, up:  120, stock: 40, reorder: 10, expiry: daysAgo(3)       }, // ⛔ Expired
    { name: 'Greek Yogurt 400g',           cat: 'Food & Beverage', unit: 'pack',cp:  90, up:  130, expiry: daysAgo(1)       }, // ⛔ Expired
    { name: 'Fresh Milk 1L',               cat: 'Food & Beverage', unit: 'L',   cp:  48, up:   65, expiry: daysFromNow(2)   }, // 🔴 Critical (≤7d)
    { name: 'Paneer 200g',                 cat: 'Food & Beverage', unit: 'pack',cp:  75, up:  105, expiry: daysFromNow(5)   }, // 🔴 Critical (≤7d)
    { name: 'Tea Leaves (Loose)',          cat: 'Food & Beverage', unit: 'kg',  cp: 360, up:  480, stock: 12, reorder: 3,  expiry: daysFromNow(6)   }, // 🔴 Critical (≤7d)
    { name: 'Refined Cooking Oil',         cat: 'Food & Beverage', unit: 'L',   cp: 120, up:  150, stock: 25, reorder: 5,  expiry: daysFromNow(18)  }, // 🟡 Warning (≤30d)
    { name: 'Toor Dal (Loose)',            cat: 'Food & Beverage', unit: 'kg',  cp: 110, up:  145, stock: 30, reorder: 8,  expiry: daysFromNow(25)  }, // 🟡 Warning (≤30d)
    { name: 'Coffee Powder 200g',          cat: 'Food & Beverage', unit: 'pack',cp: 250, up:  350, expiry: daysFromNow(12)  }, // 🟡 Warning (≤30d)
    { name: 'Butter 500g',                 cat: 'Food & Beverage', unit: 'pack',cp: 220, up:  275, expiry: daysFromNow(45)  }, // 🔵 Soon (≤90d)
    { name: 'Honey 500g',                  cat: 'Food & Beverage', unit: 'bottle',cp:190, up:  260, expiry: daysFromNow(180), isDead: true }, // ✅ Fresh, Dead stock
    { name: 'Olive Oil 1L',                cat: 'Food & Beverage', unit: 'L',   cp: 550, up:  750, expiry: daysFromNow(210), isLow: true  }, // ✅ Fresh, Low stock

    // ── 2. Pharmaceuticals & Healthcare (12 items with realistic expiry dates) ───
    { name: 'Paracetamol 650mg (15 Tabs)', cat: 'Pharmaceuticals & Healthcare', unit: 'pack',   cp:  30,  up:   45, expiry: daysAgo(5)       }, // ⛔ Expired
    { name: 'Cough Relief Syrup 100ml',    cat: 'Pharmaceuticals & Healthcare', unit: 'bottle', cp:  85,  up:  125, expiry: daysFromNow(3)   }, // 🔴 Critical (≤7d)
    { name: 'Vitamin C & Zinc Chewables',  cat: 'Pharmaceuticals & Healthcare', unit: 'pack',   cp: 120,  up:  175, expiry: daysFromNow(6)   }, // 🔴 Critical (≤7d)
    { name: 'Antiseptic Liquid 250ml',     cat: 'Pharmaceuticals & Healthcare', unit: 'bottle', cp:  95,  up:  140, expiry: daysFromNow(15)  }, // 🟡 Warning (≤30d)
    { name: 'Pain Relief Gel 30g',         cat: 'Pharmaceuticals & Healthcare', unit: 'pack',   cp: 110,  up:  160, expiry: daysFromNow(22)  }, // 🟡 Warning (≤30d)
    { name: 'Lubricant Eyedrops 10ml',     cat: 'Pharmaceuticals & Healthcare', unit: 'bottle', cp: 135,  up:  195, expiry: daysFromNow(10)  }, // 🟡 Warning (≤30d)
    { name: 'Calcium + D3 Tablets (30s)',  cat: 'Pharmaceuticals & Healthcare', unit: 'pack',   cp: 160,  up:  230, expiry: daysFromNow(50)  }, // 🔵 Soon (≤90d)
    { name: 'Digestive Enzyme Syrup 200ml',cat: 'Pharmaceuticals & Healthcare', unit: 'bottle', cp: 105,  up:  155, expiry: daysFromNow(75)  }, // 🔵 Soon (≤90d)
    { name: 'Multivitamin Softgels (60s)', cat: 'Pharmaceuticals & Healthcare', unit: 'pack',   cp: 280,  up:  390, expiry: daysFromNow(160) }, // ✅ Fresh
    { name: 'Hand Sanitizer 500ml',        cat: 'Pharmaceuticals & Healthcare', unit: 'bottle', cp: 140,  up:  210, expiry: daysFromNow(190), isDead: true }, // ✅ Fresh, Dead stock
    { name: 'Antacid Gel 170ml',           cat: 'Pharmaceuticals & Healthcare', unit: 'bottle', cp:  70,  up:  110, expiry: daysFromNow(220) }, // ✅ Fresh
    { name: 'Glucose Energy Drink 500g',   cat: 'Pharmaceuticals & Healthcare', unit: 'pack',   cp:  90,  up:  135, expiry: daysFromNow(240), isLow: true  }, // ✅ Fresh, Low stock

    // ── 3. Personal Care & Cosmetics (12 items with realistic expiry dates) ──────
    { name: 'Aloe Vera Soothing Gel 200g', cat: 'Personal Care & Cosmetics', unit: 'pack',   cp: 110, up: 165, expiry: daysAgo(2)       }, // ⛔ Expired
    { name: 'Sunscreen Lotion SPF 50 100ml',cat: 'Personal Care & Cosmetics',unit: 'bottle', cp: 290, up: 420, expiry: daysFromNow(4)   }, // 🔴 Critical (≤7d)
    { name: 'Vitamin E Face Cream 100g',   cat: 'Personal Care & Cosmetics', unit: 'pack',   cp: 180, up: 260, expiry: daysFromNow(7)   }, // 🔴 Critical (≤7d)
    { name: 'Herbal Shampoo 250ml',        cat: 'Personal Care & Cosmetics', unit: 'bottle', cp: 150, up: 225, expiry: daysFromNow(16)  }, // 🟡 Warning (≤30d)
    { name: 'Organic Face Wash 150ml',     cat: 'Personal Care & Cosmetics', unit: 'bottle', cp: 130, up: 195, expiry: daysFromNow(24)  }, // 🟡 Warning (≤30d)
    { name: 'Rose Water Toner 200ml',      cat: 'Personal Care & Cosmetics', unit: 'bottle', cp:  90, up: 140, expiry: daysFromNow(20)  }, // 🟡 Warning (≤30d)
    { name: 'Nourishing Body Lotion 400ml',cat: 'Personal Care & Cosmetics', unit: 'bottle', cp: 210, up: 310, expiry: daysFromNow(65)  }, // 🔵 Soon (≤90d)
    { name: 'Lip Balm with Shea Butter',   cat: 'Personal Care & Cosmetics', unit: 'pcs',    cp:  60, up:  95, expiry: daysFromNow(85)  }, // 🔵 Soon (≤90d)
    { name: 'Exfoliating Coffee Scrub 100g',cat: 'Personal Care & Cosmetics',unit: 'pack',   cp: 175, up: 250, expiry: daysFromNow(170) }, // ✅ Fresh
    { name: 'Herbal Hair Vitalizer Oil 200ml',cat: 'Personal Care & Cosmetics',unit:'bottle',cp: 230, up: 330, expiry: daysFromNow(200), isDead: true }, // ✅ Fresh, Dead stock
    { name: 'Hydrating Clay Face Mask 100g',cat: 'Personal Care & Cosmetics', unit: 'pack',   cp: 160, up: 240, expiry: daysFromNow(230) }, // ✅ Fresh
    { name: 'Tea Tree Blemish Serum 30ml', cat: 'Personal Care & Cosmetics', unit: 'bottle', cp: 320, up: 480, expiry: daysFromNow(250), isLow: true  }, // ✅ Fresh, Low stock
  ];

  const deadCutoff = now - (130 * D);
  const defaultReorder = 15;

  return products.map((p) => {
    const reorderLevel = p.reorder ?? defaultReorder;
    let stock = p.stock ?? (Math.floor(Math.random() * 50) + 20);
    let lastSaleAtMillis = now - (Math.random() * 10 * D);

    if (p.isDead) {
      // Dead stock items (no sales in >90 days)
      lastSaleAtMillis = deadCutoff - (Math.random() * 20 * D);
      stock = p.stock ?? (Math.floor(Math.random() * 40) + 20);
    } else if (p.isLow) {
      // Low stock items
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
      expiry: p.expiry || null   // Date object or null
    };
  });
};

// POST / — seed demo data for this business
router.post('/', verifyToken, checkRole(['Admin']), async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const seedData = generateSeedData();
    let batchWriter = db.batch();
    let opCount = 0;
    const nowTimestamp = Timestamp.now();
    let productsCreated = 0;

    // Seed categories
    categoriesList.forEach(cat => {
      const id     = cat.toLowerCase().replace(/\s+/g, '-').replace('&', 'and');
      const catRef = bizCol(businessId, 'categories').doc(id);
      batchWriter.set(catRef, { name: cat, createdAt: nowTimestamp });
      opCount++;
    });

    for (const item of seedData) {
      if (opCount >= 490) {
        await batchWriter.commit();
        batchWriter = db.batch();
        opCount = 0;
      }

      const newId       = db.collection('businesses').doc().id;
      const productRef  = bizCol(businessId, 'products').doc(newId);
      const inventoryRef = bizCol(businessId, 'inventory').doc(newId);

      batchWriter.set(productRef, {
        name:         item.name,
        categoryId:   item.categoryId,
        categoryName: item.categoryName,
        unit:         item.unit || 'pcs',
        unitPrice:    item.unitPrice,
        costPrice:    item.costPrice,
        reorderLevel: item.reorderLevel,
        createdAt:    nowTimestamp,
        updatedAt:    nowTimestamp,
        status:       'active'
      });

      batchWriter.set(inventoryRef, {
        productId:    newId,
        productName:  item.name,
        categoryId:   item.categoryId,
        categoryName: item.categoryName,
        unit:         item.unit || 'pcs',
        batchNumber:  'SEED-BATCH-1',
        currentStock: item.initialStock,
        dateAdded:    nowTimestamp,
        expiryDate:   item.expiry ? Timestamp.fromDate(item.expiry) : null,
        lastSaleAt:   Timestamp.fromMillis(item.lastSaleAtMillis),
        unitPrice:    item.unitPrice,
        costPrice:    item.costPrice,
        reorderLevel: item.reorderLevel
      });

      opCount += 2;
      productsCreated++;
    }

    if (opCount > 0) await batchWriter.commit();
    invalidateBusinessCache(businessId);

    await logAuditEvent(businessId, {
      action: 'DEMO_DATA_SEEDED',
      resourceType: 'seed',
      resourceId: businessId,
      actor: req.user,
      details: { productsCreated },
      ip: req.ip,
    });

    res.json({ message: 'Demo data seeded successfully', productsCreated });
    sendAlertsForBusiness(businessId).catch(err =>
      console.error('[Seed] Background alert email error:', err.message)
    );
  } catch (error) {
    console.error('❌ Seed Error:', error.message);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
