const express = require('express');
const router  = express.Router();
const { db, Timestamp } = require('../firebase-admin');
const verifyToken = require('../middleware/verifyToken');
const checkRole   = require('../middleware/checkRole');

const categoriesList = ['Electronics', 'Clothing', 'Food & Beverage', 'Stationery', 'Hardware'];

const bizCol = (businessId, col) =>
  db.collection('businesses').doc(businessId).collection(col);

const generateSeedData = () => {
  const now = Date.now();
  const D   = 24 * 60 * 60 * 1000; // 1 day in ms

  // expiry helpers — relative to today
  const daysFromNow  = (n) => new Date(now + n * D);
  const daysAgo      = (n) => new Date(now - n * D);

  const products = [
    // ── Electronics (12) ────────────────────────────────────────────────────
    { name: 'USB Cable',         cat: 'Electronics',     cp:   50, up:  150, expiry: null },
    { name: 'Wireless Mouse',    cat: 'Electronics',     cp:  300, up:  600, expiry: null },
    { name: 'Keyboard',          cat: 'Electronics',     cp:  400, up:  800, expiry: null },
    { name: 'Power Bank',        cat: 'Electronics',     cp:  800, up: 1500, expiry: null },
    { name: 'LED Bulb',          cat: 'Electronics',     cp:   80, up:  120, expiry: daysFromNow(5)  },  // 🔴 Critical
    { name: 'HDMI Cable',        cat: 'Electronics',     cp:  150, up:  350, expiry: null },
    { name: 'Earphones',         cat: 'Electronics',     cp:  200, up:  500, expiry: null },
    { name: 'Phone Stand',       cat: 'Electronics',     cp:   60, up:  150, expiry: null },
    { name: 'Webcam',            cat: 'Electronics',     cp: 1200, up: 2500, expiry: null },
    { name: 'Laptop Fan',        cat: 'Electronics',     cp:  450, up:  900, expiry: null },
    { name: 'Screen Protector',  cat: 'Electronics',     cp:   40, up:  200, expiry: daysFromNow(45) },  // 🔵 Soon
    { name: 'USB Hub',           cat: 'Electronics',     cp:  250, up:  500, expiry: null },

    // ── Clothing (10) ────────────────────────────────────────────────────────
    { name: 'Cotton T-Shirt',    cat: 'Clothing',        cp:  150, up:  400, expiry: null },
    { name: 'Denim Jeans',       cat: 'Clothing',        cp:  600, up: 1200, expiry: null },
    { name: 'Formal Shirt',      cat: 'Clothing',        cp:  450, up:  900, expiry: null },
    { name: 'Track Pants',       cat: 'Clothing',        cp:  350, up:  700, expiry: null },
    { name: 'Hoodie',            cat: 'Clothing',        cp:  700, up: 1500, expiry: null },
    { name: 'Socks (Pack)',      cat: 'Clothing',        cp:   80, up:  200, expiry: null },
    { name: 'Cap',               cat: 'Clothing',        cp:  100, up:  250, expiry: null },
    { name: 'Kurta',             cat: 'Clothing',        cp:  400, up:  850, expiry: null },
    { name: 'Saree',             cat: 'Clothing',        cp:  800, up: 2000, expiry: null },
    { name: 'Belt',              cat: 'Clothing',        cp:  150, up:  350, expiry: null },

    // ── Food & Beverage (10) ─────────────────────────────────────────────────
    { name: 'Basmati Rice 5kg',  cat: 'Food & Beverage', cp:  400, up:  550, expiry: daysAgo(3)      },  // ⛔ Expired 3 days ago
    { name: 'Wheat Flour 10kg',  cat: 'Food & Beverage', cp:  350, up:  420, expiry: daysFromNow(4)  },  // 🔴 Critical
    { name: 'Refined Oil 5L',    cat: 'Food & Beverage', cp:  600, up:  750, expiry: daysFromNow(18) },  // 🟡 Warning
    { name: 'Toor Dal 2kg',      cat: 'Food & Beverage', cp:  220, up:  280, expiry: daysFromNow(25) },  // 🟡 Warning
    { name: 'Sugar 5kg',         cat: 'Food & Beverage', cp:  180, up:  220, expiry: daysFromNow(60) },  // 🔵 Soon
    { name: 'Salt 1kg',          cat: 'Food & Beverage', cp:   15, up:   25, expiry: daysFromNow(80) },  // 🔵 Soon
    { name: 'Tea 500g',          cat: 'Food & Beverage', cp:  200, up:  260, expiry: daysAgo(8)      },  // ⛔ Expired 8 days ago
    { name: 'Coffee 200g',       cat: 'Food & Beverage', cp:  250, up:  350, expiry: daysFromNow(12) },  // 🟡 Warning
    { name: 'Biscuits (Pack)',   cat: 'Food & Beverage', cp:   40, up:   60, expiry: daysFromNow(6)  },  // 🔴 Critical
    { name: 'Instant Noodles',   cat: 'Food & Beverage', cp:   45, up:   60, expiry: daysFromNow(30) },  // 🟡 Warning

    // ── Stationery (10) ──────────────────────────────────────────────────────
    { name: 'Ballpoint Pens',    cat: 'Stationery',      cp:   30, up:   60, expiry: null },
    { name: 'Notebook A4',       cat: 'Stationery',      cp:   40, up:   80, expiry: null },
    { name: 'Stapler',           cat: 'Stationery',      cp:   80, up:  150, expiry: null },
    { name: 'Scissors',          cat: 'Stationery',      cp:   50, up:  100, expiry: null },
    { name: 'Marker Set',        cat: 'Stationery',      cp:   90, up:  150, expiry: daysFromNow(20) },  // 🟡 Warning
    { name: 'Glue Stick',        cat: 'Stationery',      cp:   20, up:   40, expiry: daysFromNow(3)  },  // 🔴 Critical
    { name: 'Ruler',             cat: 'Stationery',      cp:   10, up:   20, expiry: null },
    { name: 'Eraser Pack',       cat: 'Stationery',      cp:   15, up:   30, expiry: null },
    { name: 'File Folder',       cat: 'Stationery',      cp:   25, up:   50, expiry: null },
    { name: 'Tape Roll',         cat: 'Stationery',      cp:   15, up:   35, expiry: daysFromNow(55) },  // 🔵 Soon

    // ── Hardware (10) ────────────────────────────────────────────────────────
    { name: 'Hammer',            cat: 'Hardware',        cp:  120, up:  250, expiry: null },
    { name: 'Screwdriver Set',   cat: 'Hardware',        cp:  200, up:  400, expiry: null },
    { name: 'Electric Drill',    cat: 'Hardware',        cp: 1500, up: 2800, expiry: null },
    { name: 'Measuring Tape',    cat: 'Hardware',        cp:   80, up:  150, expiry: null },
    { name: 'Paint Brush Set',   cat: 'Hardware',        cp:  100, up:  220, expiry: daysAgo(1)      },  // ⛔ Expired yesterday
    { name: 'Nails (Box)',       cat: 'Hardware',        cp:   50, up:  120, expiry: null },
    { name: 'Wrench Set',        cat: 'Hardware',        cp:  400, up:  750, expiry: null },
    { name: 'Sandpaper Roll',    cat: 'Hardware',        cp:   60, up:  130, expiry: daysFromNow(70) },  // 🔵 Soon
    { name: 'PVC Pipe',          cat: 'Hardware',        cp:  150, up:  300, expiry: null },
    { name: 'Wire Reel',         cat: 'Hardware',        cp:  350, up:  600, expiry: null },
  ];

  const deadCutoff = now - (130 * D);
  const reorderLevel = 15;

  return products.map((p, index) => {
    let stock = Math.floor(Math.random() * 50) + 20;
    let lastSaleAtMillis = now - (Math.random() * 10 * D);

    if (index < 15) {
      // Dead stock items (first 15)
      lastSaleAtMillis = deadCutoff - (Math.random() * 20 * D);
      stock = Math.floor(Math.random() * 40) + 20;
    } else if (index >= 15 && index < 23) {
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
  } catch (error) {
    console.error('❌ Seed Error:', error.message);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
