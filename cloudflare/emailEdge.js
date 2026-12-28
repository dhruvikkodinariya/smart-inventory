/**
 * Edge HTTP email delivery for Cloudflare Workers / Pages Functions.
 * Supports Resend (`RESEND_API_KEY`) and Brevo (`BREVO_API_KEY`) over fetch(),
 * because Workers run in an isolated V8 runtime without raw SMTP sockets.
 */

async function sendViaHttpProvider({ toEmail, toName, subject, html, text }, env) {
  const fromName = env.SMTP_FROM_NAME || 'StockSense';
  const fromEmail = (env.EMAIL_FROM || env.SMTP_EMAIL || 'onboarding@resend.dev').trim();

  if (env.RESEND_API_KEY) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${fromName} <${fromEmail}>`,
        to: [toEmail],
        subject,
        html,
        text,
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      return { ok: false, error: `Resend API error (${res.status}): ${errText}` };
    }
    const data = await res.json();
    return { ok: true, messageId: data.id || 'resend' };
  }

  if (env.BREVO_API_KEY) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': env.BREVO_API_KEY.trim(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: fromName, email: fromEmail },
        to: [{ email: toEmail, name: toName || 'User' }],
        subject,
        htmlContent: html,
        textContent: text,
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      return { ok: false, error: `Brevo API error (${res.status}): ${errText}` };
    }
    const data = await res.json();
    return { ok: true, messageId: data.messageId || 'brevo' };
  }

  return {
    ok: false,
    error: 'Configure RESEND_API_KEY or BREVO_API_KEY in Cloudflare secrets for real edge email delivery.',
  };
}

export async function sendOtpEmailEdge(toEmail, otp, userName = 'User', purpose = 'register', env = {}) {
  const isReset = purpose === 'password_reset';
  const headline = isReset ? 'Password Reset Request' : 'Verify Your Email';
  const intro = isReset
    ? 'You requested a password reset for your <strong style="color:#a78bfa;">StockSense</strong> account. Enter the code below to set a new password.'
    : 'You\'re registering for <strong style="color:#a78bfa;">StockSense</strong>. Use the OTP below to verify your email address.';
  const subject = isReset
    ? `${otp} — StockSense Password Reset Code`
    : `${otp} — Your StockSense Verification Code`;

  const html = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;background:#0a0e1a;padding:32px 16px;color:#f1f5f9;">
      <div style="max-width:520px;margin:0 auto;background:#111827;border-radius:16px;border:1px solid rgba(99,102,241,0.25);padding:32px;">
        <div style="text-align:center;font-size:24px;font-weight:700;color:#a78bfa;">Stock<span style="color:#94a3b8;font-weight:400;">Sense</span></div>
        <div style="text-align:center;color:#64748b;font-size:12px;margin-top:4px;margin-bottom:24px;">${headline}</div>
        <p style="font-size:16px;margin-bottom:10px;">Hello, ${userName} 👋</p>
        <p style="color:#94a3b8;font-size:14px;line-height:1.6;">${intro}</p>
        <div style="background:rgba(99,102,241,0.12);border:2px dashed rgba(99,102,241,0.45);border-radius:12px;text-align:center;padding:22px;margin:24px 0;">
          <div style="color:#94a3b8;font-size:11px;letter-spacing:1.4px;text-transform:uppercase;">One-Time Password</div>
          <div style="font-size:38px;font-weight:700;letter-spacing:8px;color:#a78bfa;font-family:monospace;margin:8px 0;">${otp}</div>
          <div style="color:#64748b;font-size:12px;">Valid for 10 minutes</div>
        </div>
      </div>
    </div>
  `;

  const res = await sendViaHttpProvider({
    toEmail,
    toName: userName,
    subject,
    html,
    text: `Your StockSense ${isReset ? 'Password Reset' : 'Verification'} OTP is: ${otp} (valid 10 minutes).`,
  }, env);

  if (!res.ok) {
    console.warn(JSON.stringify({ event: 'email_otp_provider_unavailable', toEmail, error: res.error }));
    return { usingReal: false, previewUrl: null, smtpError: res.error };
  }
  return { usingReal: true, previewUrl: null, smtpError: null, messageId: res.messageId };
}

export async function sendStockAlertEmailEdge(toEmail, managerName, alertSummary, businessName = 'Your Store', env = {}) {
  const { expired = [], critical = [], lowStock = [], deadStock = [] } = alertSummary;
  const totalAlerts = expired.length + critical.length + lowStock.length + deadStock.length;
  if (totalAlerts === 0) return null;

  const listHtml = (title, color, items) => items.length === 0 ? '' : `
    <div style="margin-bottom:18px;">
      <div style="font-weight:700;color:${color};margin-bottom:6px;">${title} (${items.length})</div>
      <ul style="margin:0;padding-left:18px;color:#cbd5e1;font-size:13px;">
        ${items.slice(0, 20).map((i) => `<li>${i.productName} — ${i.currentStock ?? 0}</li>`).join('')}
      </ul>
    </div>
  `;

  const appUrl = env.APP_URL || 'https://stocksense-smart-inventory.netlify.app';
  const html = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;background:#0a0e1a;padding:28px 16px;color:#f1f5f9;">
      <div style="max-width:580px;margin:0 auto;background:#111827;border-radius:16px;border:1px solid rgba(99,102,241,0.25);padding:28px;">
        <h2 style="margin-top:0;color:#a78bfa;">StockSense Inventory Alert — ${businessName}</h2>
        <p style="color:#94a3b8;font-size:14px;">Hello ${managerName}, ${totalAlerts} item(s) need attention.</p>
        ${listHtml('⛔ Expired Products', '#f87171', expired)}
        ${listHtml('🔴 Expiring Within 7 Days', '#fb923c', critical)}
        ${listHtml('⚠️ Low / Out of Stock', '#fbbf24', lowStock)}
        ${listHtml('📦 Dead Stock (90+ days)', '#60a5fa', deadStock)}
        <p style="margin-top:24px;"><a href="${appUrl}/dashboard.html" style="background:#6366f1;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">Open Dashboard</a></p>
      </div>
    </div>
  `;

  const res = await sendViaHttpProvider({
    toEmail,
    toName: managerName,
    subject: `🔔 [${businessName}] ${totalAlerts} Inventory Alert(s) — StockSense`,
    html,
    text: `StockSense Alert for ${businessName}: ${expired.length} expired, ${critical.length} critical, ${lowStock.length} low stock, ${deadStock.length} dead stock.`,
  }, env);

  if (!res.ok) {
    return { usingReal: false, previewUrl: null, smtpError: res.error };
  }
  return { usingReal: true, previewUrl: null, smtpError: null, messageId: res.messageId };
}
