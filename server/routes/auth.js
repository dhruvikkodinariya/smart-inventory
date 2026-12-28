const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const { auth, db, Timestamp } = require('../firebase-admin');
const { sendOtpEmail } = require('../emailService');
const { createRateLimiter } = require('../middleware/security');
const { sanitizeText } = require('../utils/validators');
const { logAuditEvent } = require('../utils/auditLog');
const { hashPassword, sanitizeUserForClient } = require('../utils/passwordCrypto');
const { invalidateCacheKey } = require('../utils/bizCache');

const otpSendLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 10,
  keyPrefix: 'otp-send',
  message: 'Too many OTP requests. Please wait 15 minutes before trying again.',
});
const otpVerifyLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 20,
  keyPrefix: 'otp-verify',
  message: 'Too many verification attempts. Please wait 15 minutes.',
});
const authActionLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 30,
  keyPrefix: 'auth-action',
  message: 'Too many authentication attempts. Please try again later.',
});

// ── Helper: Generate a short unique Join Code ─────────────────────────────
function generateJoinCode(businessName) {
  const prefix = businessName.replace(/[^A-Za-z0-9]/g, '').substring(0, 2).toUpperCase() || 'BZ';
  const suffix = crypto.randomBytes(3).toString('hex').substring(0, 4).toUpperCase();
  return `${prefix}-${suffix}`;
}

// ── Helper: Cryptographically random 6-digit OTP ──────────────────────────
function generateOtp() {
  return crypto.randomInt(100000, 1000000).toString();
}

// ── POST /send-otp — Send OTP to email ────────────────────────────────────
router.post('/send-otp', otpSendLimiter, async (req, res, next) => {
  try {
    const { email, name } = req.body;
    const normalizedEmail = (email || '').trim().toLowerCase();
    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return res.status(400).json({ error: 'A valid email address is required.' });
    }

    const existingOtp = await db.collection('otpStore').doc(normalizedEmail).get();
    if (existingOtp.exists) {
      const prev = existingOtp.data();
      if (prev.lastSentAt && Date.now() - prev.lastSentAt < 30_000) {
        const waitSec = Math.ceil((30_000 - (Date.now() - prev.lastSentAt)) / 1000);
        return res.status(429).json({ error: `Please wait ${waitSec}s before requesting another OTP.` });
      }
    }

    const otp = generateOtp();
    const nowMs = Date.now();
    const expiresAt = nowMs + 10 * 60 * 1000; // 10 minutes
    const safeName = sanitizeText(name || 'User', 'Name', { required: false, maxLen: 80 }) || 'User';

    // Store OTP in Firestore (keyed by normalized email) with brute-force counter
    await db.collection('otpStore').doc(normalizedEmail).set({
      otp,
      expiresAt,
      lastSentAt: nowMs,
      attempts: 0,
      verified: false,
      email: normalizedEmail,
      createdAt: Timestamp.now(),
    });

    // Send OTP email (real or Ethereal test)
    const result = await sendOtpEmail(normalizedEmail, otp, safeName);

    return res.json({
      message: result.usingReal
        ? 'OTP sent to your email. Check your inbox!'
        : 'Real email failed — OTP sent to Ethereal test inbox.',
      // In test mode, return the Ethereal preview URL and reason so client can show it
      previewUrl: result.previewUrl || null,
      testMode: !result.usingReal,
      smtpError: result.smtpError || null,
    });
  } catch (error) {
    console.error('[send-otp error]', error.message);
    next(error);
  }
});

// ── POST /verify-otp — Verify OTP ─────────────────────────────────────────
router.post('/verify-otp', otpVerifyLimiter, async (req, res, next) => {
  try {
    const { email, otp } = req.body;
    const normalizedEmail = (email || '').trim().toLowerCase();
    if (!normalizedEmail || !otp) return res.status(400).json({ error: 'Email and OTP are required.' });

    const otpRef = db.collection('otpStore').doc(normalizedEmail);
    const otpDoc = await otpRef.get();
    if (!otpDoc.exists) {
      return res.status(400).json({ error: 'No OTP found for this email. Please request a new OTP.' });
    }

    const { otp: storedOtp, expiresAt, attempts = 0 } = otpDoc.data();

    if (Date.now() > expiresAt) {
      await otpRef.delete();
      return res.status(400).json({ error: 'OTP has expired. Please request a new one.' });
    }

    if (attempts >= 5) {
      await otpRef.delete();
      return res.status(429).json({ error: 'Too many invalid OTP attempts. Please request a new OTP.' });
    }

    if (String(otp).trim() !== storedOtp) {
      await otpRef.set({ attempts: attempts + 1 }, { merge: true });
      const remaining = Math.max(0, 4 - attempts);
      return res.status(400).json({ error: `Invalid OTP. ${remaining} attempt(s) remaining.` });
    }

    // Mark as verified
    await otpRef.set({ verified: true, attempts: 0 }, { merge: true });

    return res.json({ message: 'Email verified successfully!', verified: true });
  } catch (error) {
    next(error);
  }
});

// ── POST /register ────────────────────────────────────────────────────────
router.post('/register', authActionLimiter, async (req, res, next) => {
  try {
    const { idToken, name, email, password, role, adminCode, businessName, joinCode } = req.body;
    const normalizedEmail = (email || '').trim().toLowerCase();
    if (!idToken || !name || !normalizedEmail) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    const cleanName = sanitizeText(name, 'Name', { maxLen: 80 });
    const passwordHash = password ? await hashPassword(password) : null;

    // ── OTP Verification Check ─────────────────────────────────────────────
    const otpDoc = await db.collection('otpStore').doc(normalizedEmail).get();
    if (!otpDoc.exists || !otpDoc.data().verified) {
      return res.status(403).json({ error: 'Email not verified. Please complete OTP verification first.' });
    }

    const decodedToken = await auth.verifyIdToken(idToken);
    const uid = decodedToken.uid;

    // Bind OTP-verified email strictly to the authenticated Firebase token's email
    if (decodedToken.email && decodedToken.email.trim().toLowerCase() !== normalizedEmail) {
      return res.status(403).json({ error: 'Authenticated email does not match OTP-verified email.' });
    }

    // Prevent overwriting an already-registered user profile
    const existingUser = await db.collection('users').doc(uid).get();
    if (existingUser.exists) {
      return res.status(409).json({ error: 'Account is already registered. Please sign in instead.' });
    }

    // ── ADMIN: Creates a new business ─────────────────────────────────────
    if (role === 'Admin') {
      const secretCode = process.env.ADMIN_SECRET_CODE;
      if (!adminCode || adminCode !== secretCode) {
        return res.status(403).json({ error: 'Invalid Admin code. Contact your system administrator.' });
      }
      const cleanBizName = sanitizeText(businessName, 'Business name', { maxLen: 100 });

      const businessRef = db.collection('businesses').doc();
      const businessId  = businessRef.id;
      const code        = generateJoinCode(cleanBizName);
      const now         = Timestamp.now();

      const businessData = {
        businessName: cleanBizName,
        ownerId:  uid,
        joinCode: code,
        createdAt: now
      };

      const userData = {
        uid,
        name: cleanName,
        email: normalizedEmail,
        role: 'Admin',
        businessId,
        ...(passwordHash ? { passwordHash, passwordUpdatedAt: now } : {}),
        createdAt: now
      };

      const batch = db.batch();
      batch.set(businessRef, businessData);
      batch.set(db.collection('users').doc(uid), userData);
      await batch.commit();

      // Clean up OTP record & log business creation
      await db.collection('otpStore').doc(normalizedEmail).delete().catch(() => {});
      await logAuditEvent(businessId, {
        action: 'BUSINESS_CREATED',
        resourceType: 'business',
        resourceId: businessId,
        actor: userData,
        details: { businessName: cleanBizName },
        ip: req.ip,
      });

      return res.json({
        message: 'Business created & Admin registered',
        user: sanitizeUserForClient(userData),
        businessId,
        businessName: cleanBizName,
        joinCode: code   // ← Admin shares this with their Managers/Staff
      });
    }

    // ── MANAGER: Joins existing business using Join Code ─────────────────
    if (role === 'Manager') {
      if (!joinCode || !joinCode.trim()) {
        return res.status(400).json({ error: 'Business Join Code is required to join a business.' });
      }

      // Find business by joinCode
      const bizSnap = await db.collection('businesses')
        .where('joinCode', '==', joinCode.trim().toUpperCase())
        .limit(1)
        .get();

      if (bizSnap.empty) {
        return res.status(404).json({ error: 'Invalid Join Code. Ask your Admin for the correct code.' });
      }

      const bizDoc     = bizSnap.docs[0];
      const businessId = bizDoc.id;
      const businessData = bizDoc.data();
      const now = Timestamp.now();

      const userData = {
        uid,
        name: cleanName,
        email: normalizedEmail,
        role,
        businessId,
        ...(passwordHash ? { passwordHash, passwordUpdatedAt: now } : {}),
        createdAt: now
      };

      await db.collection('users').doc(uid).set(userData);

      // Clean up OTP record & log manager join
      await db.collection('otpStore').doc(normalizedEmail).delete().catch(() => {});
      await logAuditEvent(businessId, {
        action: 'MANAGER_JOINED',
        resourceType: 'user',
        resourceId: uid,
        actor: userData,
        details: { email: normalizedEmail },
        ip: req.ip,
      });

      return res.json({
        message: `${role} registered & joined business`,
        user: sanitizeUserForClient(userData),
        businessId,
        businessName: businessData.businessName
      });
    }

    return res.status(400).json({ error: 'Role must be Admin or Manager.' });

  } catch (error) {
    next(error);
  }
});

// ── POST /forgot-password/send-otp — Send reset OTP to registered email ───
router.post('/forgot-password/send-otp', otpSendLimiter, async (req, res, next) => {
  try {
    const normalizedEmail = (req.body.email || '').trim().toLowerCase();
    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    let fbUser;
    try {
      fbUser = await auth.getUserByEmail(normalizedEmail);
    } catch (_) {
      return res.status(404).json({ error: 'No account found with this email address.' });
    }

    const userDoc = await db.collection('users').doc(fbUser.uid).get();
    if (userDoc.exists && userDoc.data()?.disabled === true) {
      return res.status(403).json({ error: 'Account has been disabled by administrator.' });
    }

    const resetRef = db.collection('otpStore').doc(`reset:${normalizedEmail}`);
    const existingOtp = await resetRef.get();
    if (existingOtp.exists) {
      const prev = existingOtp.data();
      if (prev.lastSentAt && Date.now() - prev.lastSentAt < 30_000) {
        const waitSec = Math.ceil((30_000 - (Date.now() - prev.lastSentAt)) / 1000);
        return res.status(429).json({ error: `Please wait ${waitSec}s before requesting another OTP.` });
      }
    }

    const otp = generateOtp();
    const nowMs = Date.now();
    await resetRef.set({
      otp,
      expiresAt: nowMs + 10 * 60 * 1000,
      lastSentAt: nowMs,
      attempts: 0,
      purpose: 'password_reset',
      email: normalizedEmail,
      createdAt: Timestamp.now(),
    });

    const userName = userDoc.exists ? (userDoc.data()?.name || 'User') : (fbUser.displayName || 'User');
    const result = await sendOtpEmail(normalizedEmail, otp, userName, 'password_reset');

    return res.json({
      message: result.usingReal
        ? 'Password reset OTP sent to your email.'
        : 'Real email failed — Reset OTP sent to Ethereal test inbox.',
      previewUrl: result.previewUrl || null,
      testMode: !result.usingReal,
      smtpError: result.smtpError || null,
    });
  } catch (error) {
    next(error);
  }
});

// ── POST /forgot-password/reset — Verify OTP and update password + DB hash ─
router.post('/forgot-password/reset', otpVerifyLimiter, async (req, res, next) => {
  try {
    const { email, otp, newPassword } = req.body;
    const normalizedEmail = (email || '').trim().toLowerCase();
    if (!normalizedEmail || !otp || !newPassword) {
      return res.status(400).json({ error: 'Email, OTP, and new password are required.' });
    }
    if (typeof newPassword !== 'string' || newPassword.length < 6 || newPassword.length > 128) {
      return res.status(400).json({ error: 'New password must be between 6 and 128 characters.' });
    }

    const resetRef = db.collection('otpStore').doc(`reset:${normalizedEmail}`);
    const otpDoc = await resetRef.get();
    if (!otpDoc.exists) {
      return res.status(400).json({ error: 'No reset OTP found. Please request a new reset code.' });
    }

    const { otp: storedOtp, expiresAt, attempts = 0 } = otpDoc.data();
    if (Date.now() > expiresAt) {
      await resetRef.delete();
      return res.status(400).json({ error: 'Reset OTP has expired. Please request a new one.' });
    }
    if (attempts >= 5) {
      await resetRef.delete();
      return res.status(429).json({ error: 'Too many invalid attempts. Please request a new OTP.' });
    }
    if (String(otp).trim() !== storedOtp) {
      await resetRef.set({ attempts: attempts + 1 }, { merge: true });
      const remaining = Math.max(0, 4 - attempts);
      return res.status(400).json({ error: `Invalid OTP. ${remaining} attempt(s) remaining.` });
    }

    const fbUser = await auth.getUserByEmail(normalizedEmail);
    const passwordHash = await hashPassword(newPassword);
    const now = Timestamp.now();

    // Update password in Firebase Auth and encrypted/salted hash in Firestore users doc
    await auth.updateUser(fbUser.uid, { password: newPassword });
    const userRef = db.collection('users').doc(fbUser.uid);
    const userDoc = await userRef.get();
    if (userDoc.exists) {
      await userRef.set({ passwordHash, passwordUpdatedAt: now }, { merge: true });
      invalidateCacheKey('__auth__', fbUser.uid);
      const u = userDoc.data();
      if (u.businessId) {
        await logAuditEvent(u.businessId, {
          action: 'PASSWORD_RESET',
          resourceType: 'user',
          resourceId: fbUser.uid,
          actor: { uid: fbUser.uid, email: normalizedEmail, name: u.name || '', role: u.role || 'Manager' },
          details: { method: 'email_otp' },
          ip: req.ip,
        });
      }
    }

    await resetRef.delete().catch(() => {});
    return res.json({ message: 'Password reset successfully! You can now sign in with your new password.' });
  } catch (error) {
    next(error);
  }
});

// ── POST /login ───────────────────────────────────────────────────────────
router.post('/login', authActionLimiter, async (req, res, next) => {
  try {
    const { idToken, password } = req.body;
    if (!idToken) return res.status(400).json({ error: 'Missing idToken' });

    const decodedToken = await auth.verifyIdToken(idToken);
    const uid = decodedToken.uid;

    const userDoc = await db.collection('users').doc(uid).get();
    if (!userDoc.exists) {
      return res.status(404).json({ error: 'User not found. Please register first.' });
    }

    const userData   = userDoc.data();
    if (userData.disabled === true) {
      return res.status(403).json({ error: 'Account has been disabled by administrator.' });
    }
    if (!userData.passwordHash && typeof password === 'string' && password.length >= 6) {
      const passwordHash = await hashPassword(password);
      await db.collection('users').doc(uid).set({ passwordHash, passwordUpdatedAt: Timestamp.now() }, { merge: true });
    }
    const businessId = userData.businessId;

    // Fetch business info
    const bizDoc = await db.collection('businesses').doc(businessId).get();
    const bizData = bizDoc.exists ? bizDoc.data() : {};

    return res.json({
      message: 'Login successful',
      user: sanitizeUserForClient(userData),
      businessId,
      businessName: bizData.businessName || '',
      joinCode: userData.role === 'Admin' ? bizData.joinCode : undefined
    });
  } catch (error) {
    next(error);
  }
});

// ── PUT /profile — Update user profile (name, photoURL) ──────────────────
router.put('/profile', async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const token = authHeader.split(' ')[1];
    const decoded = await auth.verifyIdToken(token);
    const uid = decoded.uid;

    const { photoURL, name } = req.body;

    // Validate base64 image size (max ~3MB after decoding)
    if (photoURL && photoURL.length > 4 * 1024 * 1024) {
      return res.status(413).json({ error: 'Image too large. Please use a smaller photo.' });
    }

    const updates = {};
    if (photoURL !== undefined) {
      if (photoURL !== '' && photoURL !== null && !/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(photoURL) && !/^https:\/\//i.test(photoURL)) {
        return res.status(400).json({ error: 'Invalid profile image format.' });
      }
      updates.photoURL = photoURL;
    }
    if (name && name.trim()) updates.name = sanitizeText(name, 'Name', { maxLen: 80 });

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'Nothing to update.' });
    }

    await db.collection('users').doc(uid).update(updates);
    invalidateCacheKey('__auth__', uid);

    // Return updated user data
    const userDoc = await db.collection('users').doc(uid).get();
    res.json({ message: 'Profile updated', user: sanitizeUserForClient(userDoc.data()) });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
