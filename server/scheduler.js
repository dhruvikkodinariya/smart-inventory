/**
 * StockSense Automatic Alert Email Scheduler
 * ─────────────────────────────────────────────────────────────────────────────
 * Automatically checks all businesses on a schedule and emails Managers/Admins
 * a branded StockSense alert digest for expired, expiring, low-stock, and
 * dead-stock items (at most once per business per day).
 */
const { db, Timestamp } = require('./firebase-admin');
const { sendStockAlertEmail, isSmtpConfigured } = require('./emailService');
const { generateAlerts, buildAlertSummary } = require('./routes/notifications');

const CHECK_INTERVAL_MS = (Number(process.env.ALERT_CHECK_INTERVAL_MINUTES) || 60) * 60 * 1000;
const INITIAL_DELAY_MS  = 10 * 1000; // Wait 10s after server boot

function getTodayDateKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD
}

async function sendAlertsForBusiness(businessId) {
  const todayKey = getTodayDateKey();
  const bizDoc = await db.collection('businesses').doc(businessId).get();
  if (!bizDoc.exists) return { status: 'missing' };

  const bizData      = bizDoc.data() || {};
  const businessName = bizData.businessName || 'Your Store';

  // Skip if real alert email already sent today
  if (bizData.lastAlertEmailSentDate === todayKey) {
    console.log(`[Scheduler] Skipping "${businessName}" — already sent today (${todayKey}).`);
    return { status: 'already_sent' };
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
    return { status: 'no_alerts' };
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
    return { status: 'no_recipients' };
  }

  let sentRealAny = false;
  let lastSmtpError = null;
  for (const recipient of recipients) {
    try {
      const result = await sendStockAlertEmail(recipient.email, recipient.name, alertSummary, businessName);
      if (result?.usingReal) {
        sentRealAny = true;
      } else if (result?.smtpError) {
        lastSmtpError = result.smtpError;
      }
    } catch (emailErr) {
      lastSmtpError = emailErr.message;
      console.error(`[Scheduler] Failed sending alert email to ${recipient.email}:`, emailErr.message);
    }
  }

  // Only lock today's date when at least one real email actually succeeded
  if (sentRealAny) {
    await db.collection('businesses').doc(businessId).update({
      lastAlertEmailSentDate: todayKey,
      lastAlertEmailSentAt:   Timestamp.now()
    });
    console.log(`[Scheduler] ✅ Sent ${totalAlerts} alert(s) to ${recipients.length} manager(s) for "${businessName}".`);
    return { status: 'sent', totalAlerts, recipients: recipients.length };
  }

  console.warn(`[Scheduler] ⚠️ Did not mark "${businessName}" as sent — no real email delivered (${lastSmtpError || 'Ethereal fallback'}).`);
  return { status: 'smtp_failed', error: lastSmtpError };
}

async function runScheduledAlertEmails() {
  const todayKey = getTodayDateKey();
  console.log(`[Scheduler] Checking inventory alerts for ${todayKey}...`);
  const summary = { date: todayKey, checked: 0, sent: 0, skipped: 0, failed: 0 };

  try {
    const bizSnap = await db.collection('businesses').get();
    if (bizSnap.empty) {
      console.log('[Scheduler] No businesses found.');
      return summary;
    }

    for (const bizDoc of bizSnap.docs) {
      summary.checked += 1;
      const res = await sendAlertsForBusiness(bizDoc.id);
      if (res?.status === 'sent') summary.sent += 1;
      else if (res?.status === 'smtp_failed') summary.failed += 1;
      else summary.skipped += 1;
    }
  } catch (err) {
    console.error('[Scheduler] Error during scheduled alert check:', err.message);
  }
  return summary;
}

function startAlertScheduler() {
  const hasHttpEmail = Boolean(process.env.RESEND_API_KEY || process.env.BREVO_API_KEY);
  if (!hasHttpEmail && !isSmtpConfigured()) {
    console.warn('[Scheduler] ⚠️ Real email provider is not configured in .env yet (RESEND_API_KEY, BREVO_API_KEY, or SMTP_EMAIL/SMTP_PASSWORD). Using Ethereal test mode until configured.');
  } else if (hasHttpEmail) {
    console.log(`[Scheduler] 📧 Real HTTPS email provider enabled (${process.env.RESEND_API_KEY ? 'Resend' : 'Brevo'}).`);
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
