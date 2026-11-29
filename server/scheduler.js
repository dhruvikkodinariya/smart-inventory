/**
 * StockSense Automatic Alert Email Scheduler
 * ─────────────────────────────────────────────────────────────────────────────
 * Automatically checks all businesses on a schedule and emails Managers/Admins
 * a branded StockSense alert digest for expired, expiring, low-stock, and
 * dead-stock items (at most once per business per day).
 */
const { db, Timestamp } = require('./firebase-admin');
const { sendStockAlertEmail, isSmtpConfigured } = require('./emailService');
const { generateAlerts } = require('./routes/notifications');

const CHECK_INTERVAL_MS = (Number(process.env.ALERT_CHECK_INTERVAL_MINUTES) || 60) * 60 * 1000;
const INITIAL_DELAY_MS  = 10 * 1000; // Wait 10s after server boot

function getTodayDateKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD
}

function buildAlertSummary(alerts) {
  const mapItem = (a) => ({
    productName:  a.productName,
    categoryName: a.category,
    currentStock: a.stock,
    daysLeft:     a.daysLeft,
    daysInactive: a.daysInactive
  });

  return {
    expired:   alerts.filter(a => a.severity === 'expired').map(mapItem),
    critical:  alerts.filter(a => a.type === 'expiry' && a.severity === 'critical').map(mapItem),
    lowStock:  alerts.filter(a => a.type === 'low_stock' || a.type === 'out_of_stock').map(mapItem),
    deadStock: alerts.filter(a => a.type === 'dead_stock').map(mapItem),
  };
}

async function sendAlertsForBusiness(businessId) {
  const todayKey = getTodayDateKey();
  const bizDoc = await db.collection('businesses').doc(businessId).get();
  if (!bizDoc.exists) return;

  const bizData      = bizDoc.data() || {};
  const businessName = bizData.businessName || 'Your Store';

  // Skip if already sent today
  if (bizData.lastAlertEmailSentDate === todayKey) {
    console.log(`[Scheduler] Skipping "${businessName}" — already sent today (${todayKey}).`);
    return;
  }

  const alerts = await generateAlerts(businessId);
  const alertSummary = buildAlertSummary(alerts);
  const totalAlerts =
    alertSummary.expired.length +
    alertSummary.critical.length +
    alertSummary.lowStock.length +
    alertSummary.deadStock.length;

  if (totalAlerts === 0) {
    console.log(`[Scheduler] Skipping "${businessName}" — 0 active alerts.`);
    return;
  }

  // Find all Managers and Admins for this business
  const usersSnap = await db.collection('users')
    .where('businessId', '==', businessId)
    .get();

  const recipients = [];
  usersSnap.forEach(uDoc => {
    const u = uDoc.data();
    if (u.email && (u.role === 'Manager' || u.role === 'Admin')) {
      recipients.push({ email: u.email, name: u.name || u.role || 'Manager' });
    }
  });

  if (recipients.length === 0) {
    console.log(`[Scheduler] Skipping "${businessName}" — no Admin/Manager recipients found.`);
    return;
  }

  let sentAny = false;
  for (const recipient of recipients) {
    try {
      await sendStockAlertEmail(recipient.email, recipient.name, alertSummary, businessName);
      sentAny = true;
    } catch (emailErr) {
      console.error(`[Scheduler] Failed sending alert email to ${recipient.email}:`, emailErr.message);
    }
  }

  if (sentAny) {
    await db.collection('businesses').doc(businessId).update({
      lastAlertEmailSentDate: todayKey,
      lastAlertEmailSentAt:   Timestamp.now()
    });
    console.log(`[Scheduler] ✅ Sent ${totalAlerts} alert(s) to ${recipients.length} manager(s) for "${businessName}".`);
  }
}

async function runScheduledAlertEmails() {
  const todayKey = getTodayDateKey();
  console.log(`[Scheduler] Checking inventory alerts for ${todayKey}...`);

  try {
    const bizSnap = await db.collection('businesses').get();
    if (bizSnap.empty) {
      console.log('[Scheduler] No businesses found.');
      return;
    }

    for (const bizDoc of bizSnap.docs) {
      await sendAlertsForBusiness(bizDoc.id);
    }
  } catch (err) {
    console.error('[Scheduler] Error during scheduled alert check:', err.message);
  }
}

function startAlertScheduler() {
  if (!isSmtpConfigured()) {
    console.warn('[Scheduler] ⚠️ Real Gmail SMTP is not configured in .env yet (SMTP_EMAIL / SMTP_PASSWORD). Using Ethereal test mode until configured.');
  } else {
    console.log(`[Scheduler] 📧 Real Gmail SMTP enabled (${(process.env.SMTP_EMAIL || '').trim()}).`);
  }
  console.log(`[Scheduler] Automatic alert email scheduler active (checks every ${Math.round(CHECK_INTERVAL_MS / 60000)} min).`);
  setTimeout(() => {
    runScheduledAlertEmails();
    setInterval(runScheduledAlertEmails, CHECK_INTERVAL_MS);
  }, INITIAL_DELAY_MS);
}

module.exports = { startAlertScheduler, runScheduledAlertEmails, sendAlertsForBusiness };
