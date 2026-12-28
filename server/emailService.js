const nodemailer = require('nodemailer');

/**
 * Checks if real SMTP credentials are configured in .env
 */
function isSmtpConfigured() {
  const user = (process.env.SMTP_USER || process.env.SMTP_EMAIL || '').trim();
  const pass = (process.env.SMTP_PASSWORD || '').replace(/\s+/g, '');
  return (
    user.length > 0 &&
    user !== 'your_gmail@gmail.com' &&
    pass.length > 0 &&
    pass !== 'your_gmail_app_password_here'
  );
}

/**
 * Creates a transporter using custom SMTP_HOST (e.g. Brevo/Resend) or Gmail SMTP.
 */
function createSmtpTransporter() {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || process.env.SMTP_EMAIL || '').trim();
  const pass = (process.env.SMTP_PASSWORD || '').replace(/\s+/g, '');

  if (host) {
    const port = Number(process.env.SMTP_PORT) || 587;
    const secure = process.env.SMTP_SECURE === 'true' || port === 465;
    return nodemailer.createTransport({ host, port, secure, auth: { user, pass } });
  }

  return nodemailer.createTransport({
    service: 'gmail',
    auth: { user, pass },
  });
}

/**
 * Creates an Ethereal (fake/test) transporter on-the-fly.
 */
async function createEtherealTransporter() {
  const testAccount = await nodemailer.createTestAccount();
  console.log('\n┌─────────────────────────────────────────────────────┐');
  console.log('│  📧  ETHEREAL TEST EMAIL ACCOUNT CREATED             │');
  console.log('│  User:', testAccount.user.padEnd(43), '│');
  console.log('│  Pass:', testAccount.pass.padEnd(43), '│');
  console.log('│  Inbox: https://ethereal.email/messages              │');
  console.log('└─────────────────────────────────────────────────────┘\n');

  return nodemailer.createTransport({
    host: 'smtp.ethereal.email',
    port: 587,
    secure: false,
    auth: {
      user: testAccount.user,
      pass: testAccount.pass,
    },
  });
}

async function sendViaHttpApi(mailOptions) {
  const fromEmail = (process.env.EMAIL_FROM || process.env.SMTP_EMAIL || 'onboarding@resend.dev').trim();
  const fromName = (process.env.SMTP_FROM_NAME || 'StockSense').trim();

  if (process.env.RESEND_API_KEY) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${fromName} <${fromEmail}>`,
        to: [mailOptions.to],
        subject: mailOptions.subject,
        html: mailOptions.html,
        text: mailOptions.text,
      }),
    });
    if (!res.ok) throw new Error(`Resend HTTP ${res.status}: ${await res.text()}`);
    const data = await res.json();
    return { messageId: data.id || 'resend' };
  }

  if (process.env.BREVO_API_KEY) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': process.env.BREVO_API_KEY.trim(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: fromName, email: fromEmail },
        to: [{ email: mailOptions.to }],
        subject: mailOptions.subject,
        htmlContent: mailOptions.html,
        textContent: mailOptions.text,
      }),
    });
    if (!res.ok) throw new Error(`Brevo HTTP ${res.status}: ${await res.text()}`);
    const data = await res.json();
    return { messageId: data.messageId || 'brevo' };
  }

  return null;
}

/**
 * Sends mail using HTTP provider (Resend/Brevo) or Gmail/custom SMTP if configured,
 * with automatic Ethereal fallback if credentials fail or Google blocks cloud IPs.
 */
async function sendMailWithFallback(buildMailOptions) {
  let usingReal = isSmtpConfigured();
  let smtpError = null;

  if (process.env.RESEND_API_KEY || process.env.BREVO_API_KEY) {
    try {
      const mailOptions = buildMailOptions(true);
      const info = await sendViaHttpApi(mailOptions);
      if (info) return { info, previewUrl: null, usingReal: true, smtpError: null };
    } catch (httpErr) {
      smtpError = `HTTP email provider failed: ${httpErr.message}`;
      console.warn(`[Email] ⚠️ ${smtpError}`);
    }
  }

  if (usingReal) {
    try {
      const transporter = createSmtpTransporter();
      const mailOptions = buildMailOptions(true);
      const info = await transporter.sendMail(mailOptions);
      return { info, previewUrl: null, usingReal: true, smtpError: null };
    } catch (err) {
      const msg = err.message || '';
      const isWebLogin = /534|WebLoginRequired/i.test(msg);
      const isAuthError = isWebLogin || err.code === 'EAUTH' || /535|Invalid login|BadCredentials/i.test(msg);
      const isLimitOrTempError =
        /550|554|421|454|sending limit|quota|rate|try again/i.test(msg) ||
        ['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNREFUSED'].includes(err.code);

      if (!isAuthError && !isLimitOrTempError) throw err;

      if (isWebLogin) {
        smtpError = 'Google blocked automated SMTP login (534 WebLoginRequired). Sign in to Gmail in a browser, confirm "Yes, it was me" in Google Security Activity, or use Brevo/Resend API.';
      } else if (isAuthError) {
        smtpError = 'SMTP login rejected (535 BadCredentials). Gmail sometimes blocks cloud server IPs or revoked App Passwords — use Brevo/Resend API or a fresh App Password.';
      } else if (/550.*sending limit/i.test(msg)) {
        smtpError = 'Gmail daily sending limit exceeded (550 5.4.5). Real email is paused by Google for up to 24h — using Ethereal test inbox for now.';
      } else {
        smtpError = `SMTP delivery failed (${err.code || err.responseCode || 'error'}). Falling back to Ethereal test inbox.`;
      }
      console.warn(`[Email] ⚠️ ${smtpError} (${msg})`);
      usingReal = false;
    }
  } else {
    smtpError = 'SMTP_EMAIL or SMTP_PASSWORD is not configured.';
  }

  const transporter = await createEtherealTransporter();
  const mailOptions = buildMailOptions(false);
  const info = await transporter.sendMail(mailOptions);
  const previewUrl = nodemailer.getTestMessageUrl(info);
  return { info, previewUrl, usingReal: false, smtpError };
}

/**
 * Sends a branded OTP verification email to the specified address.
 */
async function sendOtpEmail(toEmail, otp, userName = 'User', purpose = 'register') {
  const fromName = process.env.SMTP_FROM_NAME || 'StockSense';
  const isReset = purpose === 'password_reset';
  const headline = isReset ? 'Password Reset Request' : 'Verify Your Email';
  const intro = isReset
    ? `You requested a password reset for your <strong style="color:#a78bfa;">StockSense</strong> account. Enter the code below to set a new password.`
    : `You're registering for <strong style="color:#a78bfa;">StockSense</strong>. Use the OTP below to verify your email address and complete your registration.`;
  const subject = isReset
    ? `${otp} — StockSense Password Reset Code`
    : `${otp} — Your StockSense Verification Code`;

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; background: #0a0e1a; margin: 0; padding: 0; }
        .wrapper { max-width: 560px; margin: 0 auto; padding: 40px 20px; }
        .card { background: #111827; border-radius: 16px; border: 1px solid rgba(99,102,241,0.2); overflow: hidden; }
        .header { background: linear-gradient(135deg, #1e1b4b 0%, #0a0e1a 100%); padding: 32px 36px; border-bottom: 1px solid rgba(99,102,241,0.2); text-align: center; }
        .logo-text { font-size: 26px; font-weight: 700; color: #a78bfa; letter-spacing: -0.5px; }
        .logo-text span { font-weight: 300; color: #94a3b8; }
        .body { padding: 36px; }
        .greeting { color: #f1f5f9; font-size: 18px; margin-bottom: 12px; }
        .description { color: #94a3b8; font-size: 14px; line-height: 1.6; margin-bottom: 28px; }
        .otp-box { background: rgba(99,102,241,0.1); border: 2px dashed rgba(99,102,241,0.4); border-radius: 12px; text-align: center; padding: 24px; margin-bottom: 28px; }
        .otp-label { color: #94a3b8; font-size: 12px; letter-spacing: 1.5px; text-transform: uppercase; margin-bottom: 10px; }
        .otp-code { font-size: 42px; font-weight: 700; letter-spacing: 10px; color: #a78bfa; font-family: 'Courier New', monospace; }
        .otp-expiry { color: #64748b; font-size: 12px; margin-top: 10px; }
        .warning { color: #f59e0b; font-size: 13px; background: rgba(245,158,11,0.08); border-radius: 8px; padding: 12px 16px; }
        .footer { background: rgba(0,0,0,0.2); border-top: 1px solid rgba(255,255,255,0.05); padding: 20px 36px; text-align: center; color: #475569; font-size: 12px; }
      </style>
    </head>
    <body>
      <div class="wrapper">
        <div class="card">
          <div class="header">
            <div class="logo-text">Stock<span>Sense</span></div>
            <div style="color:#64748b;font-size:12px;margin-top:6px;">${headline}</div>
          </div>
          <div class="body">
            <div class="greeting">Hello, ${userName}! 👋</div>
            <div class="description">${intro}</div>
            <div class="otp-box">
              <div class="otp-label">Your One-Time Password</div>
              <div class="otp-code">${otp}</div>
              <div class="otp-expiry">⏱️ Valid for 10 minutes</div>
            </div>
            <div class="warning">
              🔐 Never share this OTP with anyone. StockSense will never ask for your OTP via phone or chat.
            </div>
          </div>
          <div class="footer">
            © ${new Date().getFullYear()} StockSense · Smart Inventory System<br>
            This is an automated email. Please do not reply.
          </div>
        </div>
      </div>
    </body>
    </html>
  `;

  const { info, previewUrl, usingReal, smtpError } = await sendMailWithFallback((real) => ({
    from: `"${fromName}" <${real ? (process.env.SMTP_EMAIL || '').trim() : 'stocksense@ethereal.example'}>`,
    to: toEmail,
    subject,
    html,
    text: `Your StockSense ${isReset ? 'Password Reset' : 'Verification'} OTP is: ${otp}\nThis code expires in 10 minutes. Do not share it with anyone.`,
  }));

  if (!usingReal) {
    console.log('\n╔═══════════════════════════════════════════════════════╗');
    console.log('║  🧪  TEST OTP EMAIL SENT (Ethereal - not real)        ║');
    console.log('║                                                       ║');
    console.log(`║  OTP Code  : ${otp}                                   ║`);
    console.log(`║  Sent to   : ${toEmail.substring(0, 40).padEnd(40)}  ║`);
    console.log('║                                                       ║');
    console.log('║  👉 Open this URL to VIEW the email in your browser:  ║');
    console.log(`║  ${(previewUrl || 'N/A').substring(0, 53).padEnd(53)} ║`);
    console.log('╚═══════════════════════════════════════════════════════╝\n');
  } else {
    console.log(`[Email] OTP sent to ${toEmail} — Message ID: ${info.messageId}`);
  }

  return { info, previewUrl, usingReal, smtpError };
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * sendStockAlertEmail — Sends a StockSense inventory alert email to the manager.
 *
 * Like Google's security notification emails — branded, clear, actionable.
 *
 * @param {string} toEmail      — Manager's email address
 * @param {string} managerName  — Manager's display name
 * @param {object} alertSummary — { expired: [], critical: [], lowStock: [], deadStock: [] }
 * @param {string} businessName — Business name for context
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function sendStockAlertEmail(toEmail, managerName, alertSummary, businessName = 'Your Store') {
  const fromName = process.env.SMTP_FROM_NAME || 'StockSense';

  const { expired = [], critical = [], lowStock = [], deadStock = [] } = alertSummary;
  const totalAlerts = expired.length + critical.length + lowStock.length + deadStock.length;

  if (totalAlerts === 0) return null; // Nothing to send

  // ── Build HTML table rows helper ────────────────────────────────────────
  const tableRows = (items, color, icon) =>
    items.map(i => `
      <tr>
        <td style="padding:10px 12px;border-bottom:1px solid rgba(255,255,255,0.05);">
          <span style="font-weight:600;color:#f1f5f9;">${i.productName || i.name}</span>
          <span style="font-size:11px;color:#64748b;margin-left:6px;">${i.categoryName || ''}</span>
        </td>
        <td style="padding:10px 12px;border-bottom:1px solid rgba(255,255,255,0.05);text-align:center;color:#94a3b8;font-size:13px;">
          ${i.currentStock ?? i.stock ?? '—'} units
        </td>
        <td style="padding:10px 12px;border-bottom:1px solid rgba(255,255,255,0.05);text-align:right;">
          <span style="color:${color};font-size:12px;font-weight:600;">${icon}</span>
        </td>
      </tr>`
    ).join('');

  // ── Build each alert section ─────────────────────────────────────────────
  const sections = [];

  if (expired.length > 0) {
    sections.push(`
      <div style="margin-bottom:24px;">
        <div style="font-size:14px;font-weight:700;color:#f87171;margin-bottom:10px;display:flex;align-items:center;gap:6px;">
          ⛔ Expired Products <span style="background:rgba(239,68,68,0.15);border-radius:99px;padding:2px 10px;font-size:12px;">${expired.length}</span>
        </div>
        <table width="100%" cellpadding="0" cellspacing="0" style="background:rgba(239,68,68,0.06);border:1px solid rgba(239,68,68,0.2);border-radius:10px;border-collapse:collapse;overflow:hidden;">
          <thead><tr style="background:rgba(239,68,68,0.1);">
            <th style="padding:8px 12px;text-align:left;font-size:11px;color:#94a3b8;font-weight:600;text-transform:uppercase;">Product</th>
            <th style="padding:8px 12px;text-align:center;font-size:11px;color:#94a3b8;font-weight:600;text-transform:uppercase;">Stock</th>
            <th style="padding:8px 12px;text-align:right;font-size:11px;color:#94a3b8;font-weight:600;text-transform:uppercase;">Status</th>
          </tr></thead>
          <tbody>${tableRows(expired, '#f87171', '⛔ EXPIRED')}</tbody>
        </table>
        <p style="color:#94a3b8;font-size:12px;margin-top:8px;">⚠️ Remove these items from shelves immediately to avoid customer issues.</p>
      </div>`);
  }

  if (critical.length > 0) {
    sections.push(`
      <div style="margin-bottom:24px;">
        <div style="font-size:14px;font-weight:700;color:#fb923c;margin-bottom:10px;">
          🔴 Expiring Within 7 Days <span style="background:rgba(251,146,60,0.15);border-radius:99px;padding:2px 10px;font-size:12px;">${critical.length}</span>
        </div>
        <table width="100%" cellpadding="0" cellspacing="0" style="background:rgba(251,146,60,0.06);border:1px solid rgba(251,146,60,0.2);border-radius:10px;border-collapse:collapse;overflow:hidden;">
          <thead><tr style="background:rgba(251,146,60,0.1);">
            <th style="padding:8px 12px;text-align:left;font-size:11px;color:#94a3b8;font-weight:600;text-transform:uppercase;">Product</th>
            <th style="padding:8px 12px;text-align:center;font-size:11px;color:#94a3b8;font-weight:600;text-transform:uppercase;">Stock</th>
            <th style="padding:8px 12px;text-align:right;font-size:11px;color:#94a3b8;font-weight:600;text-transform:uppercase;">Days Left</th>
          </tr></thead>
          <tbody>${tableRows(critical, '#fb923c', '🔴 Critical')}</tbody>
        </table>
        <p style="color:#94a3b8;font-size:12px;margin-top:8px;">💡 Consider running a sale or promotion to clear these quickly.</p>
      </div>`);
  }

  if (lowStock.length > 0) {
    sections.push(`
      <div style="margin-bottom:24px;">
        <div style="font-size:14px;font-weight:700;color:#fbbf24;margin-bottom:10px;">
          ⚠️ Low Stock Alert <span style="background:rgba(251,191,36,0.15);border-radius:99px;padding:2px 10px;font-size:12px;">${lowStock.length}</span>
        </div>
        <table width="100%" cellpadding="0" cellspacing="0" style="background:rgba(251,191,36,0.06);border:1px solid rgba(251,191,36,0.2);border-radius:10px;border-collapse:collapse;overflow:hidden;">
          <thead><tr style="background:rgba(251,191,36,0.1);">
            <th style="padding:8px 12px;text-align:left;font-size:11px;color:#94a3b8;font-weight:600;text-transform:uppercase;">Product</th>
            <th style="padding:8px 12px;text-align:center;font-size:11px;color:#94a3b8;font-weight:600;text-transform:uppercase;">Stock</th>
            <th style="padding:8px 12px;text-align:right;font-size:11px;color:#94a3b8;font-weight:600;text-transform:uppercase;">Status</th>
          </tr></thead>
          <tbody>${tableRows(lowStock, '#fbbf24', '⚠️ Low Stock')}</tbody>
        </table>
        <p style="color:#94a3b8;font-size:12px;margin-top:8px;">📦 Reorder these products to avoid stockouts.</p>
      </div>`);
  }

  if (deadStock.length > 0) {
    sections.push(`
      <div style="margin-bottom:24px;">
        <div style="font-size:14px;font-weight:700;color:#60a5fa;margin-bottom:10px;">
          📦 Dead Stock (No sale in 90+ days) <span style="background:rgba(96,165,250,0.15);border-radius:99px;padding:2px 10px;font-size:12px;">${deadStock.length}</span>
        </div>
        <table width="100%" cellpadding="0" cellspacing="0" style="background:rgba(96,165,250,0.06);border:1px solid rgba(96,165,250,0.2);border-radius:10px;border-collapse:collapse;overflow:hidden;">
          <thead><tr style="background:rgba(96,165,250,0.1);">
            <th style="padding:8px 12px;text-align:left;font-size:11px;color:#94a3b8;font-weight:600;text-transform:uppercase;">Product</th>
            <th style="padding:8px 12px;text-align:center;font-size:11px;color:#94a3b8;font-weight:600;text-transform:uppercase;">Stock</th>
            <th style="padding:8px 12px;text-align:right;font-size:11px;color:#94a3b8;font-weight:600;text-transform:uppercase;">Status</th>
          </tr></thead>
          <tbody>${tableRows(deadStock, '#60a5fa', '📦 Dead Stock')}</tbody>
        </table>
        <p style="color:#94a3b8;font-size:12px;margin-top:8px;">💰 Capital is locked in these items. Consider discounting or returning to supplier.</p>
      </div>`);
  }

  const now = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full', timeStyle: 'short' });

  const html = `
    <!DOCTYPE html>
    <html>
    <head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
    <body style="margin:0;padding:0;background:#0a0e1a;font-family:'Segoe UI',Arial,sans-serif;">
      <div style="max-width:620px;margin:0 auto;padding:32px 16px;">

        <!-- Header -->
        <div style="background:linear-gradient(135deg,#1e1b4b,#0a0e1a);border-radius:16px 16px 0 0;padding:28px 32px;border:1px solid rgba(99,102,241,0.25);border-bottom:none;text-align:center;">
          <div style="font-size:24px;font-weight:700;color:#a78bfa;letter-spacing:-0.5px;">Stock<span style="font-weight:300;color:#94a3b8;">Sense</span></div>
          <div style="color:#64748b;font-size:11px;margin-top:4px;letter-spacing:1px;text-transform:uppercase;">Smart Inventory · Alert System</div>
        </div>

        <!-- Body -->
        <div style="background:#111827;border:1px solid rgba(99,102,241,0.2);border-top:none;border-radius:0 0 16px 16px;padding:32px;">

          <!-- Alert Banner -->
          <div style="background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.25);border-radius:12px;padding:16px 20px;margin-bottom:28px;display:flex;align-items:center;gap:12px;">
            <span style="font-size:28px;">🔔</span>
            <div>
              <div style="font-size:16px;font-weight:700;color:#f1f5f9;">Inventory Alert — Action Required</div>
              <div style="color:#94a3b8;font-size:13px;margin-top:3px;">
                Hello <strong style="color:#a78bfa;">${managerName}</strong>, your store <strong style="color:#818cf8;">${businessName}</strong> has
                <strong style="color:#f87171;">${totalAlerts} item(s)</strong> that need your attention.
              </div>
            </div>
          </div>

          <!-- Alert Sections -->
          ${sections.join('')}

          <!-- CTA Button -->
          <div style="text-align:center;margin-top:8px;margin-bottom:8px;">
            <a href="${process.env.APP_URL || 'http://localhost:5000'}/dashboard.html"
               style="display:inline-block;background:linear-gradient(135deg,#6366f1,#4f46e5);color:white;padding:14px 36px;border-radius:10px;text-decoration:none;font-weight:700;font-size:14px;letter-spacing:0.3px;box-shadow:0 4px 15px rgba(99,102,241,0.4);">
              🚀 Open StockSense Dashboard
            </a>
          </div>

          <div style="text-align:center;margin-top:16px;color:#475569;font-size:12px;">
            Generated on ${now} IST
          </div>
        </div>

        <!-- Footer -->
        <div style="text-align:center;padding:20px;color:#334155;font-size:11px;">
          © ${new Date().getFullYear()} StockSense · Smart Inventory System<br>
          You received this because you are a Manager/Admin of <strong>${businessName}</strong>.<br>
          This is an automated alert. Please do not reply to this email.
        </div>
      </div>
    </body>
    </html>
  `;

  const urgentCount = expired.length + critical.length;
  const subject = urgentCount > 0
    ? `🚨 [${businessName}] ${urgentCount} Urgent Inventory Alert(s) — StockSense`
    : `📦 [${businessName}] Inventory Update — ${totalAlerts} Item(s) Need Attention`;

  const { info, previewUrl, usingReal, smtpError } = await sendMailWithFallback((real) => ({
    from: `"${fromName} Alerts" <${real ? (process.env.SMTP_EMAIL || '').trim() : 'stocksense@ethereal.example'}>`,
    to: toEmail,
    subject,
    html,
    text: `StockSense Inventory Alert for ${businessName}\n\nExpired: ${expired.length}\nExpiring Critical: ${critical.length}\nLow Stock: ${lowStock.length}\nDead Stock: ${deadStock.length}\n\nTotal: ${totalAlerts} items need attention.\nOpen dashboard: ${process.env.APP_URL || 'http://localhost:5000'}/dashboard.html`,
  }));

  if (!usingReal) {
    console.log('\n╔═══════════════════════════════════════════════════════════╗');
    console.log('║  📊  STOCK ALERT EMAIL SENT (Ethereal — test mode)        ║');
    console.log(`║  To      : ${toEmail.substring(0, 46).padEnd(46)} ║`);
    console.log(`║  Alerts  : ${totalAlerts} items (${expired.length} expired, ${critical.length} critical, ${lowStock.length} low, ${deadStock.length} dead)`.substring(0, 61).padEnd(61) + ' ║');
    console.log('║                                                           ║');
    console.log('║  👉 Preview URL:                                          ║');
    console.log(`║  ${(previewUrl || 'N/A').substring(0, 57).padEnd(57)} ║`);
    console.log('╚═══════════════════════════════════════════════════════════╝\n');
    return { info, previewUrl, usingReal: false, smtpError };
  }

  console.log(`[StockAlert] Email sent to ${toEmail} — ${totalAlerts} alerts — ID: ${info.messageId}`);
  return { info, previewUrl: null, usingReal: true, smtpError: null };
}

module.exports = { sendOtpEmail, sendStockAlertEmail, isSmtpConfigured };
