const express = require('express');
const router  = express.Router();
const { db, Timestamp } = require('../firebase-admin');
const verifyToken = require('../middleware/verifyToken');
const checkRole   = require('../middleware/checkRole');
const { sendAlertsForBusiness } = require('../scheduler');

const categoriesList = ['Food & Beverage'];

const bizCol = (businessId, col) =>
  db.collection('businesses').doc(businessId).collection(col);

const generateSeedData = () => {
  const now = Date.now();
  const D   = 24 * 60 * 60 * 1000; // 1 day in ms

  // expiry helpers — relative to today
  const daysFromNow  = (n) => new Date(now + n * D);
  const daysAgo      = (n) => new Date(now - n * D);

  const products = [
    // ── Food & Beverage (30 items with realistic expiry dates) ───────────────
    { name: 'Basmati Rice 5kg',        cat: 'Food & Beverage', cp:  400, up:  550, expiry: daysAgo(3)       }, // ⛔ Expired 3 days ago
    { name: 'Tea 500g',                cat: 'Food & Beverage', cp:  200, up:  260, expiry: daysAgo(8)       }, // ⛔ Expired 8 days ago
    { name: 'Greek Yogurt 400g',       cat: 'Food & Beverage', cp:   90, up:  130, expiry: daysAgo(1)       }, // ⛔ Expired yesterday
    { name: 'Wheat Flour 10kg',        cat: 'Food & Beverage', cp:  350, up:  420, expiry: daysFromNow(4)   }, // 🔴 Critical (≤7d)
    { name: 'Biscuits (Pack)',         cat: 'Food & Beverage', cp:   40, up:   60, expiry: daysFromNow(6)   }, // 🔴 Critical (≤7d)
    { name: 'Fresh Milk 1L',           cat: 'Food & Beverage', cp:   48, up:   65, expiry: daysFromNow(2)   }, // 🔴 Critical (≤7d)
    { name: 'Paneer 200g',             cat: 'Food & Beverage', cp:   75, up:  105, expiry: daysFromNow(5)   }, // 🔴 Critical (≤7d)
    { name: 'Refined Oil 5L',          cat: 'Food & Beverage', cp:  600, up:  750, expiry: daysFromNow(18)  }, // 🟡 Warning (≤30d)
    { name: 'Toor Dal 2kg',            cat: 'Food & Beverage', cp:  220, up:  280, expiry: daysFromNow(25)  }, // 🟡 Warning (≤30d)
    { name: 'Coffee 200g',             cat: 'Food & Beverage', cp:  250, up:  350, expiry: daysFromNow(12)  }, // 🟡 Warning (≤30d)
    { name: 'Instant Noodles (Pack)',  cat: 'Food & Beverage', cp:   45, up:   60, expiry: daysFromNow(28)  }, // 🟡 Warning (≤30d)
    { name: 'Mango Juice 1L',          cat: 'Food & Beverage', cp:   85, up:  120, expiry: daysFromNow(21)  }, // 🟡 Warning (≤30d)
    { name: 'Sugar 5kg',               cat: 'Food & Beverage', cp:  180, up:  220, expiry: daysFromNow(60)  }, // 🔵 Soon (≤90d)
    { name: 'Salt 1kg',                cat: 'Food & Beverage', cp:   15, up:   25, expiry: daysFromNow(80)  }, // 🔵 Soon (≤90d)
    { name: 'Butter 500g',             cat: 'Food & Beverage', cp:  220, up:  275, expiry: daysFromNow(45)  }, // 🔵 Soon (≤90d)
    { name: 'Tomato Ketchup 500g',     cat: 'Food & Beverage', cp:   80, up:  120, expiry: daysFromNow(70)  }, // 🔵 Soon (≤90d)
    { name: 'Oats 1kg',                cat: 'Food & Beverage', cp:  140, up:  195, expiry: daysFromNow(55)  }, // 🔵 Soon (≤90d)
    { name: 'Honey 500g',              cat: 'Food & Beverage', cp:  190, up:  260, expiry: daysFromNow(180) }, // ✅ Fresh
    { name: 'Olive Oil 1L',            cat: 'Food & Beverage', cp:  550, up:  750, expiry: daysFromNow(210) }, // ✅ Fresh
    { name: 'Almonds 500g',            cat: 'Food & Beverage', cp:  360, up:  480, expiry: daysFromNow(150) }, // ✅ Fresh
    { name: 'Cashews 500g',            cat: 'Food & Beverage', cp:  420, up:  560, expiry: daysFromNow(160) }, // ✅ Fresh
    { name: 'Green Tea (25 Bags)',     cat: 'Food & Beverage', cp:  110, up:  165, expiry: daysFromNow(240) }, // ✅ Fresh
    { name: 'Peanut Butter 500g',      cat: 'Food & Beverage', cp:  160, up:  230, expiry: daysFromNow(190) }, // ✅ Fresh
    { name: 'Cornflakes 500g',         cat: 'Food & Beverage', cp:  130, up:  185, expiry: daysFromNow(140) }, // ✅ Fresh
    { name: 'Pasta 500g',              cat: 'Food & Beverage', cp:   70, up:  110, expiry: daysFromNow(270) }, // ✅ Fresh
    { name: 'Apple Cider Vinegar',     cat: 'Food & Beverage', cp:  210, up:  310, expiry: daysFromNow(300) }, // ✅ Fresh
    { name: 'Dark Chocolate Bar',      cat: 'Food & Beverage', cp:   95, up:  145, expiry: daysFromNow(120) }, // ✅ Fresh
    { name: 'Sparkling Water (6-Pack)',cat: 'Food & Beverage', cp:  150, up:  220, expiry: daysFromNow(200) }, // ✅ Fresh
    { name: 'Soy Sauce 250ml',         cat: 'Food & Beverage', cp:   65, up:  105, expiry: daysFromNow(260) }, // ✅ Fresh
    { name: 'Mixed Fruit Jam 500g',    cat: 'Food & Beverage', cp:  115, up:  165, expiry: daysFromNow(175) }, // ✅ Fresh
  ];

  const deadCutoff = now - (130 * D);
  const reorderLevel = 15;

  return products.map((p, index) => {
    let stock = Math.floor(Math.random() * 50) + 20;
    let lastSaleAtMillis = now - (Math.random() * 10 * D);

    if (index >= 17 && index < 23) {
      // Dead stock items (no sales in >90 days)
      lastSaleAtMillis = deadCutoff - (Math.random() * 20 * D);
      stock = Math.floor(Math.random() * 40) + 20;
    } else if (index >= 23 && index < 28) {
      // Low stock items
      stock = Math.floor(Math.random() * reorderLevel) + 1;
    }

    return {
      name: p.name,
      categoryName: p.cat,
      categoryId: p.cat.toLowerCase().replace(/\s+/g, '-').replace('&', 'and'),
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
