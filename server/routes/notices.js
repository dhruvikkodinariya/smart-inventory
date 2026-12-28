const express = require('express');
const router = express.Router();
const { db, Timestamp } = require('../firebase-admin');
const verifyToken = require('../middleware/verifyToken');
const { assertValidDocId, sanitizeText, parseNumber } = require('../utils/validators');
const { logAuditEvent } = require('../utils/auditLog');
const { getCached, setCached, invalidateCacheKey } = require('../utils/bizCache');

// ── GET /api/notices — Get all active notices for the business ────────────
router.get('/', verifyToken, async (req, res, next) => {
  try {
    const { businessId } = req.user;
    const cached = getCached(businessId, 'notices:all');
    if (cached) return res.json(cached);

    const now = Date.now();

    // NOTE: We do NOT use .orderBy() here to avoid requiring a composite
    // Firestore index on (businessId + createdAt). We sort in memory instead.
    const snap = await db.collection('notices')
      .where('businessId', '==', businessId)
      .limit(50)
      .get();

    const notices = snap.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      // Filter out expired notices
      .filter(n => !n.expiresAt || (n.expiresAt.toMillis ? n.expiresAt.toMillis() : n.expiresAt) > now)
      // Sort: pinned first, then newest first
      .sort((a, b) => {
        if (a.pinned && !b.pinned) return -1;
        if (!a.pinned && b.pinned) return 1;
        const aTime = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
        const bTime = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
        return bTime - aTime;
      });

    const payload = { notices };
    setCached(businessId, 'notices:all', payload, 20_000);
    return res.json(payload);
  } catch (error) {
    console.error('[notices GET error]', error.message);
    next(error);
  }
});

// ── POST /api/notices — Post a new notice (Admin/Manager only) ────────────
router.post('/', verifyToken, async (req, res, next) => {
  try {
    const { role, businessId, uid, name } = req.user;
    if (role !== 'Admin' && role !== 'Manager') {
      return res.status(403).json({ error: 'Only Admin or Manager can post notices.' });
    }

    const { title, body, pinned = false, expiryDays } = req.body;
    const cleanTitle = sanitizeText(title, 'Title', { maxLen: 120 });
    const cleanBody  = sanitizeText(body, 'Body', { maxLen: 1500 });

    const now = Timestamp.now();
    let expiresAt = null;
    if (expiryDays !== undefined && expiryDays !== null && expiryDays !== '') {
      const days = parseNumber(expiryDays, 'Expiry days', { min: 1, max: 365, integer: true });
      const expDate = new Date();
      expDate.setDate(expDate.getDate() + days);
      expiresAt = Timestamp.fromDate(expDate);
    }

    const noticeData = {
      businessId,
      title: cleanTitle,
      body: cleanBody,
      pinned: Boolean(pinned),
      postedBy: name || 'Admin',
      postedByRole: role,
      postedById: uid,
      createdAt: now,
      expiresAt,
    };

    const docRef = await db.collection('notices').add(noticeData);
    invalidateCacheKey(businessId, 'notices:all');

    await logAuditEvent(businessId, {
      action: 'NOTICE_POSTED',
      resourceType: 'notice',
      resourceId: docRef.id,
      actor: req.user,
      details: { title: cleanTitle, pinned: Boolean(pinned) },
      ip: req.ip,
    });

    return res.json({
      message: 'Notice posted successfully',
      notice: { id: docRef.id, ...noticeData }
    });
  } catch (error) {
    next(error);
  }
});

// ── DELETE /api/notices/:id — Delete a notice (Admin/Manager only) ────────
router.delete('/:id', verifyToken, async (req, res, next) => {
  try {
    const { role, businessId } = req.user;
    if (role !== 'Admin' && role !== 'Manager') {
      return res.status(403).json({ error: 'Only Admin or Manager can delete notices.' });
    }

    const noticeId = assertValidDocId(req.params.id, 'notice ID');
    const noticeDoc = await db.collection('notices').doc(noticeId).get();
    if (!noticeDoc.exists) return res.status(404).json({ error: 'Notice not found.' });
    if (noticeDoc.data().businessId !== businessId) return res.status(403).json({ error: 'Forbidden.' });

    await db.collection('notices').doc(noticeId).delete();
    invalidateCacheKey(businessId, 'notices:all');
    await logAuditEvent(businessId, {
      action: 'NOTICE_DELETED',
      resourceType: 'notice',
      resourceId: noticeId,
      actor: req.user,
      details: { title: noticeDoc.data()?.title || '' },
      ip: req.ip,
    });
    return res.json({ message: 'Notice deleted.' });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
