const express = require('express');
const router = express.Router();
const { db } = require('../firebase-admin');
const verifyToken = require('../middleware/verifyToken');
const checkRole = require('../middleware/checkRole');

// GET /api/audit-logs — Read-only immutable audit log (Admin only)
router.get('/', verifyToken, checkRole(['Admin']), async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));

    const snap = await db
      .collection('businesses')
      .doc(businessId)
      .collection('auditLogs')
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();

    const logs = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json({ logs });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
