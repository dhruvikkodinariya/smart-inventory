/**
 * components.js — Shared UI components for StockSense
 * Renders dynamic header and footer on every page.
 * Business name is automatically read from localStorage.
 */

// ── Non-blocking font preconnect + stylesheet (avoids Safari/Chrome CSSOM @import stall) ──
if (!document.getElementById('ss-font-link')) {
  const preconnect = document.createElement('link');
  preconnect.rel = 'preconnect';
  preconnect.href = 'https://fonts.gstatic.com';
  preconnect.crossOrigin = 'anonymous';
  document.head.appendChild(preconnect);

  const fontLink = document.createElement('link');
  fontLink.id = 'ss-font-link';
  fontLink.rel = 'stylesheet';
  fontLink.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap';
  document.head.appendChild(fontLink);
}

// ── Add component styles ───────────────────────────────────────────────────
const compStyles = document.createElement('style');
compStyles.innerHTML = `

/* ─── Site Header ──────────────────────────────────────────────────────── */
#site-header {
  position: fixed;
  top: 0; left: 0; right: 0;
  height: 56px;
  background: rgba(10, 14, 26, 0.92);
  backdrop-filter: blur(24px);
  -webkit-backdrop-filter: blur(24px);
  border-bottom: 1px solid rgba(99,102,241,0.2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 1.5rem 0 calc(var(--sidebar-width, 260px) + 1.5rem);
  z-index: 200;
  transition: all 0.3s ease;
}

#site-header .header-left {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

#mobile-menu-btn {
  display: none;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border-radius: 8px;
  border: 1px solid rgba(255,255,255,0.1);
  background: rgba(255,255,255,0.05);
  color: #f1f5f9;
  cursor: pointer;
  transition: background 0.2s ease, border-color 0.2s ease;
  flex-shrink: 0;
}
#mobile-menu-btn:hover {
  background: rgba(99,102,241,0.18);
  border-color: rgba(99,102,241,0.4);
}

.sidebar-backdrop {
  display: none;
  position: fixed;
  inset: 0;
  top: 56px;
  background: rgba(5, 8, 18, 0.75);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  z-index: 140;
}
.sidebar-backdrop.open {
  display: block;
}

#site-header .business-name-header {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--primary, #6366f1);
  background: rgba(99,102,241,0.1);
  border: 1px solid rgba(99,102,241,0.25);
  padding: 0.3rem 0.85rem;
  border-radius: 20px;
  display: flex;
  align-items: center;
  gap: 0.4rem;
  animation: fadeIn 0.4s ease;
  max-width: clamp(110px, 20vw, 220px);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

#site-header .header-right {
  display: flex;
  align-items: center;
  gap: 1rem;
}

#site-header .header-user-badge {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  font-size: 0.82rem;
  color: var(--text-secondary, #94a3b8);
  position: relative;
}

#site-header .header-avatar {
  width: 32px; height: 32px;
  border-radius: 50%;
  background: linear-gradient(135deg, #6366f1, #8b5cf6);
  display: flex; align-items: center; justify-content: center;
  font-size: 0.75rem; font-weight: 700; color: white;
  text-transform: uppercase;
  cursor: pointer;
  transition: transform 0.2s ease, box-shadow 0.2s ease;
  border: 2px solid transparent;
  user-select: none;
  overflow: hidden;
  flex-shrink: 0;
}
#site-header .header-avatar img {
  width: 100%; height: 100%;
  object-fit: cover;
  border-radius: 50%;
  display: block;
}
#site-header .header-avatar:hover {
  transform: scale(1.1);
  box-shadow: 0 0 0 3px rgba(99,102,241,0.35);
  border-color: rgba(99,102,241,0.5);
}

#site-header .header-role-badge {
  font-size: 0.7rem;
  padding: 0.2rem 0.6rem;
  border-radius: 99px;
  font-weight: 600;
}

#site-header .header-role-badge.admin   { background: rgba(239,68,68,0.15); color: #f87171; border: 1px solid rgba(239,68,68,0.2); }
#site-header .header-role-badge.manager { background: rgba(59,130,246,0.15); color: #60a5fa; border: 1px solid rgba(59,130,246,0.2); }

#site-header .header-date {
  font-size: 0.75rem;
  color: var(--text-secondary, #94a3b8);
  display: none;
}

@media (min-width: 1100px) {
  #site-header .header-date { display: block; }
}

/* ─── Profile Dropdown Panel ────────────────────────────────────────────── */
#profile-dropdown {
  position: fixed;
  top: 64px;
  right: 1.5rem;
  width: 300px;
  background: rgba(15, 20, 40, 0.97);
  backdrop-filter: blur(28px);
  -webkit-backdrop-filter: blur(28px);
  border: 1px solid rgba(99,102,241,0.25);
  border-radius: 16px;
  box-shadow: 0 24px 48px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.04);
  z-index: 1000;
  overflow: hidden;
  opacity: 0;
  transform: translateY(-8px) scale(0.97);
  pointer-events: none;
  transition: opacity 0.22s ease, transform 0.22s ease;
}
#profile-dropdown.open {
  opacity: 1;
  transform: translateY(0) scale(1);
  pointer-events: auto;
}

.profile-header-section {
  background: linear-gradient(135deg, rgba(99,102,241,0.18) 0%, rgba(139,92,246,0.12) 100%);
  border-bottom: 1px solid rgba(255,255,255,0.06);
  padding: 1.4rem 1.25rem 1.2rem;
  display: flex;
  align-items: center;
  gap: 1rem;
}

.profile-avatar-wrap {
  position: relative;
  width: 64px; height: 64px;
  flex-shrink: 0;
  cursor: pointer;
}

.profile-big-avatar {
  width: 64px; height: 64px;
  border-radius: 50%;
  background: linear-gradient(135deg, #6366f1, #8b5cf6);
  display: flex; align-items: center; justify-content: center;
  font-size: 1.5rem; font-weight: 700; color: white;
  text-transform: uppercase;
  box-shadow: 0 4px 14px rgba(99,102,241,0.4);
  border: 2px solid rgba(99,102,241,0.5);
  overflow: hidden;
  transition: filter 0.2s;
}
.profile-big-avatar img {
  width: 100%; height: 100%;
  object-fit: cover;
  border-radius: 50%;
  display: block;
}
.profile-avatar-wrap:hover .profile-big-avatar { filter: brightness(0.6); }

.profile-camera-overlay {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  opacity: 0;
  transition: opacity 0.2s;
  pointer-events: none;
}
.profile-avatar-wrap:hover .profile-camera-overlay { opacity: 1; }
.profile-camera-overlay svg { color: #fff; }
.profile-camera-label {
  font-size: 0.55rem;
  font-weight: 700;
  color: #fff;
  letter-spacing: 0.5px;
  text-transform: uppercase;
}

.profile-photo-uploading {
  position: absolute;
  inset: 0; border-radius: 50%;
  background: rgba(99,102,241,0.6);
  display: flex; align-items: center; justify-content: center;
  font-size: 0.6rem; color: white; font-weight: 700;
}

.profile-info-name {
  font-size: 0.95rem;
  font-weight: 700;
  color: #f1f5f9;
  line-height: 1.3;
  margin-bottom: 0.2rem;
}

.profile-info-email {
  font-size: 0.72rem;
  color: #64748b;
  word-break: break-all;
}

.profile-body {
  padding: 1rem 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.profile-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.6rem 0.75rem;
  border-radius: 10px;
  background: rgba(255,255,255,0.03);
  border: 1px solid rgba(255,255,255,0.05);
  transition: background 0.15s;
}
.profile-row:hover { background: rgba(255,255,255,0.06); }

.profile-row-label {
  font-size: 0.72rem;
  color: #64748b;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.profile-row-value {
  font-size: 0.78rem;
  color: #cbd5e1;
  font-weight: 600;
  text-align: right;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.profile-joincode {
  font-family: 'Courier New', monospace;
  letter-spacing: 2px;
  color: #818cf8 !important;
  background: rgba(99,102,241,0.1);
  padding: 0.15rem 0.5rem;
  border-radius: 6px;
  font-size: 0.8rem !important;
  cursor: pointer;
  border: 1px solid rgba(99,102,241,0.25);
  transition: background 0.15s;
}
.profile-joincode:hover { background: rgba(99,102,241,0.2); }

.profile-footer {
  padding: 0.85rem 1.25rem;
  border-top: 1px solid rgba(255,255,255,0.05);
}

.profile-logout-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  padding: 0.65rem 1rem;
  border-radius: 10px;
  border: 1px solid rgba(239,68,68,0.25);
  background: rgba(239,68,68,0.08);
  color: #f87171;
  font-size: 0.82rem;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.2s ease, transform 0.15s ease;
  font-family: inherit;
}
.profile-logout-btn:hover {
  background: rgba(239,68,68,0.18);
  transform: translateY(-1px);
}
.profile-logout-btn:active { transform: translateY(0); }

/* ─── Site Footer ──────────────────────────────────────────────────────── */
#site-footer {
  margin-left: var(--sidebar-width, 260px);
  border-top: 1px solid rgba(255,255,255,0.05);
  padding: 1.25rem 3rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.75rem;
  background: rgba(0,0,0,0.15);
}

#site-footer .footer-brand {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.8rem;
  color: var(--text-secondary, #94a3b8);
}

#site-footer .footer-business {
  color: var(--primary, #6366f1);
  font-weight: 600;
}

#site-footer .footer-links {
  display: flex;
  gap: 1.5rem;
  font-size: 0.75rem;
  color: #475569;
}

#site-footer .footer-links a {
  color: #475569;
  text-decoration: none;
  transition: color 0.2s;
}
#site-footer .footer-links a:hover { color: var(--primary, #6366f1); }

#site-footer .footer-powered {
  font-size: 0.72rem;
  color: #334155;
}

/* ─── Footer Info Modal (Help / Privacy / Contact) ─────────────────────── */
.ss-footer-modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(5, 8, 18, 0.78);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  z-index: 10050;
  display: none;
  align-items: center;
  justify-content: center;
  padding: 1rem;
}
.ss-footer-modal-overlay.open {
  display: flex;
}
.ss-footer-modal {
  width: 100%;
  max-width: 520px;
  max-height: 86vh;
  overflow-y: auto;
  background: rgba(15, 21, 38, 0.98);
  border: 1px solid rgba(99, 102, 241, 0.3);
  border-radius: 16px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
  color: #f1f5f9;
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
  animation: fadeIn 0.2s ease;
}
.ss-footer-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 1.1rem 1.35rem;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  background: linear-gradient(135deg, rgba(99, 102, 241, 0.14), rgba(139, 92, 246, 0.06));
}
.ss-footer-modal-title {
  font-size: 1.05rem;
  font-weight: 700;
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.ss-footer-modal-close {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #cbd5e1;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  font-size: 1.15rem;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}
.ss-footer-modal-close:hover {
  background: rgba(239, 68, 68, 0.18);
  color: #fca5a5;
}
.ss-footer-modal-body {
  padding: 1.25rem 1.35rem;
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  font-size: 0.86rem;
  line-height: 1.55;
  color: #cbd5e1;
}
.ss-info-block {
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 10px;
  padding: 0.8rem 0.95rem;
}
.ss-info-block strong {
  color: #a5b4fc;
  display: block;
  margin-bottom: 0.25rem;
  font-size: 0.84rem;
}
.ss-contact-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(99, 102, 241, 0.22);
  border-radius: 12px;
  padding: 0.85rem 1rem;
}
.ss-contact-label {
  font-size: 0.72rem;
  color: #94a3b8;
  text-transform: uppercase;
  letter-spacing: 0.6px;
}
.ss-contact-val {
  font-size: 0.95rem;
  font-weight: 700;
  color: #f8fafc;
  margin-top: 0.1rem;
  word-break: break-all;
}
.ss-contact-actions {
  display: flex;
  gap: 0.45rem;
}
.ss-contact-btn {
  padding: 0.4rem 0.75rem;
  border-radius: 8px;
  border: 1px solid rgba(99, 102, 241, 0.35);
  background: rgba(99, 102, 241, 0.15);
  color: #c7d2fe;
  font-size: 0.76rem;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}
.ss-contact-btn:hover {
  background: rgba(99, 102, 241, 0.3);
}
.ss-contact-btn.whatsapp {
  border-color: rgba(16, 185, 129, 0.4);
  background: rgba(16, 185, 129, 0.16);
  color: #6ee7b7;
}
.ss-contact-btn.whatsapp:hover {
  background: rgba(16, 185, 129, 0.28);
}

/* Adjust main content to account for fixed header */
.main-content {
  padding-top: calc(56px + 2rem) !important;
}

/* Auth page: no header/footer adjustments needed */
.auth-layout ~ #site-footer { display: none; }

@media (max-width: 1024px) {
  #site-header {
    padding: 0 1rem;
  }
  #mobile-menu-btn {
    display: inline-flex;
  }
  #site-footer {
    margin-left: 0;
    padding: 1.25rem 1rem;
    flex-direction: column;
    align-items: flex-start;
  }
  .main-content {
    padding: 1.25rem !important;
    padding-top: calc(56px + 1.25rem) !important;
  }
}

@media (max-width: 768px) {
  #site-header .business-name-header { display: none; }
  #site-header .header-user-badge > span:not(.header-role-badge) {
    max-width: 110px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  #profile-dropdown {
    right: 0.75rem;
    left: 0.75rem;
    width: auto;
    max-width: none;
  }
  .main-content {
    padding: 1rem !important;
    padding-top: calc(56px + 1rem) !important;
  }
}

@media (max-width: 480px) {
  #site-header {
    padding: 0 0.75rem;
  }
  #site-header .header-user-badge > span:not(.header-role-badge) {
    max-width: 75px;
    font-size: 0.78rem;
  }
  #site-header .header-role-badge {
    font-size: 0.65rem;
    padding: 0.15rem 0.45rem;
  }
  #profile-dropdown {
    left: 0.5rem;
    right: 0.5rem;
    width: auto;
  }
  .main-content {
    padding: 0.75rem !important;
    padding-top: calc(56px + 0.85rem) !important;
  }
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateX(-6px); }
  to   { opacity: 1; transform: translateX(0); }
}
`;
document.head.appendChild(compStyles);


// ── Render Dynamic Header ─────────────────────────────────────────────────
function renderHeader() {
  const headerEl = document.getElementById('site-header');
  if (!headerEl) return;

  const businessName = localStorage.getItem('stocksense_businessName') || '';
  const joinCode     = localStorage.getItem('stocksense_joinCode') || '';
  const user = JSON.parse(localStorage.getItem('stocksense_user') || '{}');
  const userName = user.name    || 'User';
  const photoURL = user.photoURL || '';
  const role     = user.role    || '';
  const initial  = userName.charAt(0).toUpperCase();
  const today    = new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const roleLower = role.toLowerCase();
  const roleLabel = role || '—';

  // Small avatar: show photo or initial
  const smallAvatarInner = photoURL
    ? `<img src="${photoURL}" alt="${escHtml(userName)}">`
    : initial;

  const langSwitcher = (typeof StockSenseI18n !== 'undefined')
    ? StockSenseI18n.buildSwitcherHtml('ss-lang-select')
    : '';

  headerEl.innerHTML = `
    <div class="header-left">
      <button id="mobile-menu-btn" type="button" aria-label="Toggle navigation menu" title="Menu">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <line x1="3" y1="6" x2="21" y2="6"></line>
          <line x1="3" y1="12" x2="21" y2="12"></line>
          <line x1="3" y1="18" x2="21" y2="18"></line>
        </svg>
      </button>
      ${businessName ? `
        <div class="business-name-header">
          🏢 <span>${escHtml(businessName)}</span>
        </div>
      ` : ''}
    </div>
    <div class="header-right">
      ${langSwitcher}
      <span class="header-date">📅 ${today}</span>
      <div class="header-user-badge">
        <div class="header-avatar" id="profile-avatar-btn" title="View Profile">${smallAvatarInner}</div>
        <span>${escHtml(userName)}</span>
        <span class="header-role-badge ${roleLower}">${roleLabel}</span>
      </div>
    </div>
  `;

  document.getElementById('ss-lang-select')?.addEventListener('change', (e) => {
    if (typeof StockSenseI18n !== 'undefined') {
      StockSenseI18n.setLang(e.target.value);
    }
  });

  // ── Inject Profile Dropdown ──────────────────────────────────────────────
  let dropdown = document.getElementById('profile-dropdown');
  if (!dropdown) {
    dropdown = document.createElement('div');
    dropdown.id = 'profile-dropdown';
    document.body.appendChild(dropdown);
  }

  // Format member since date
  let memberSince = '—';
  if (user.createdAt) {
    const ts = user.createdAt;
    const d = ts?._seconds ? new Date(ts._seconds * 1000)
            : ts?.seconds  ? new Date(ts.seconds  * 1000)
            : new Date(ts);
    if (!isNaN(d.getTime())) memberSince = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  const roleColors = { admin: '#f87171', manager: '#60a5fa' };
  const roleColor  = roleColors[roleLower] || '#94a3b8';

  // Big avatar in dropdown: photo or initial + camera overlay
  const bigAvatarInner = photoURL
    ? `<img src="${photoURL}" alt="${escHtml(userName)}">`
    : initial;

  dropdown.innerHTML = `
    <div class="profile-header-section">
      <div class="profile-avatar-wrap" id="profile-photo-btn" title="Change photo">
        <div class="profile-big-avatar" id="profile-big-avatar">${bigAvatarInner}</div>
        <div class="profile-camera-overlay">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
            <circle cx="12" cy="13" r="4"/>
          </svg>
          <span class="profile-camera-label">Change</span>
        </div>
      </div>
      <div>
        <div class="profile-info-name">${escHtml(userName)}</div>
        <div class="profile-info-email">${escHtml(user.email || '—')}</div>
      </div>
    </div>
    <div class="profile-body">
      <div class="profile-row">
        <span class="profile-row-label">👤 Role</span>
        <span class="profile-row-value" style="color:${roleColor}">${roleLabel}</span>
      </div>
      <div class="profile-row">
        <span class="profile-row-label">🏢 Business</span>
        <span class="profile-row-value">${escHtml(businessName || '—')}</span>
      </div>
      ${(role === 'Admin' || role === 'Manager') && joinCode ? `
      <div class="profile-row">
        <span class="profile-row-label">🔑 Join Code</span>
        <span class="profile-row-value profile-joincode" id="profile-joincode-copy" title="Click to copy">${escHtml(joinCode)}</span>
      </div>` : ''}
      <div class="profile-row">
        <span class="profile-row-label">📅 Member Since</span>
        <span class="profile-row-value">${memberSince}</span>
      </div>
    </div>
    <div class="profile-footer">
      <button class="profile-logout-btn" id="profile-logout-btn">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
        Sign Out
      </button>
    </div>
  `;

  // Hidden file input for photo upload
  let fileInput = document.getElementById('profile-photo-file-input');
  if (!fileInput) {
    fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.id   = 'profile-photo-file-input';
    fileInput.accept = 'image/*';
    fileInput.style.display = 'none';
    document.body.appendChild(fileInput);
  }

  // ── Photo Upload Logic ──────────────────────────────────────────────────
  document.getElementById('profile-photo-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });

  fileInput.onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    fileInput.value = ''; // reset so same file can be picked again

    // Compress image using Canvas
    const wrap = document.getElementById('profile-photo-btn');
    if (wrap) {
      const uploading = document.createElement('div');
      uploading.className = 'profile-photo-uploading';
      uploading.textContent = '⏳';
      wrap.appendChild(uploading);
    }

    try {
      const dataURL = await compressImage(file, 300, 0.82);

      // Upload to server
      const result = await API.auth.updateProfile({ photoURL: dataURL });

      // Update localStorage with fresh user data
      const updatedUser = { ...user, photoURL: dataURL, ...result.user };
      localStorage.setItem('stocksense_user', JSON.stringify(updatedUser));

      // Update all avatars on page without full re-render
      document.querySelectorAll('.header-avatar, .header-avatar img').forEach(el => {
        if (el.tagName === 'IMG') { el.src = dataURL; }
        else {
          el.innerHTML = `<img src="${dataURL}" alt="${escHtml(userName)}">`;
        }
      });
      const bigAv = document.getElementById('profile-big-avatar');
      if (bigAv) bigAv.innerHTML = `<img src="${dataURL}" alt="${escHtml(userName)}">`;

      if (typeof showToast === 'function') showToast('Profile picture updated! 🎉', 'success');
    } catch (err) {
      if (typeof showToast === 'function') showToast(err.message || 'Upload failed', 'error');
    } finally {
      document.querySelector('.profile-photo-uploading')?.remove();
    }
  };

  // ── Toggle Logic ────────────────────────────────────────────────────────
  const avatarBtn = document.getElementById('profile-avatar-btn');
  let isOpen = false;

  function openDropdown() {
    dropdown.classList.add('open');
    isOpen = true;
  }
  function closeDropdown() {
    dropdown.classList.remove('open');
    isOpen = false;
  }

  avatarBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    isOpen ? closeDropdown() : openDropdown();
  });

  // Close on outside click
  document.addEventListener('click', (e) => {
    if (isOpen && !dropdown.contains(e.target)) closeDropdown();
  });

  // Close on Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen) closeDropdown();
  });

  // Copy join code on click
  document.getElementById('profile-joincode-copy')?.addEventListener('click', () => {
    navigator.clipboard.writeText(joinCode).then(() => {
      if (typeof showToast === 'function') showToast('Join code copied!', 'success');
    }).catch(() => {});
  });

  // Logout button inside dropdown
  document.getElementById('profile-logout-btn')?.addEventListener('click', () => {
    if (typeof logout === 'function') logout();
  });

  // ── Mobile Sidebar Toggle ───────────────────────────────────────────────
  const sidebar = document.getElementById('sidebar') || document.querySelector('.sidebar');
  const mobileMenuBtn = document.getElementById('mobile-menu-btn');
  let backdrop = document.getElementById('sidebar-backdrop');
  if (!backdrop && sidebar) {
    backdrop = document.createElement('div');
    backdrop.id = 'sidebar-backdrop';
    backdrop.className = 'sidebar-backdrop';
    document.body.appendChild(backdrop);
  }

  function closeSidebar() {
    sidebar?.classList.remove('open');
    backdrop?.classList.remove('open');
  }

  mobileMenuBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = !sidebar?.classList.contains('open');
    sidebar?.classList.toggle('open', opening);
    backdrop?.classList.toggle('open', opening);
  });

  backdrop?.addEventListener('click', closeSidebar);
  sidebar?.querySelectorAll('.nav-item').forEach(link => {
    link.addEventListener('click', closeSidebar);
  });
}

// ── Image Compression via Canvas ──────────────────────────────────────────
function compressImage(file, maxSizePx = 300, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let w = img.width, h = img.height;
        // Scale down if larger than maxSizePx
        if (w > maxSizePx || h > maxSizePx) {
          if (w > h) { h = Math.round(h * maxSizePx / w); w = maxSizePx; }
          else       { w = Math.round(w * maxSizePx / h); h = maxSizePx; }
        }
        canvas.width  = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}


// ── Render Dynamic Footer ─────────────────────────────────────────────────
function renderFooter() {
  const footerEl = document.getElementById('site-footer');
  if (!footerEl) return;

  const businessName = localStorage.getItem('stocksense_businessName') || 'Your Business';
  const year = new Date().getFullYear();

  footerEl.innerHTML = `
    <div class="footer-brand">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6366f1" stroke-width="2">
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
      </svg>
      <span class="footer-business">${escHtml(businessName)}</span>
      <span style="color:#334155">·</span>
      <span>© ${year} All rights reserved</span>
    </div>
    <div class="footer-links">
      <a href="#help" data-footer-modal="help">Help</a>
      <a href="#privacy" data-footer-modal="privacy">Privacy</a>
      <a href="#contact" data-footer-modal="contact">Contact</a>
    </div>
    <div class="footer-powered">Powered by <strong style="color:#6366f1">StockSense</strong> — Smart Inventory</div>
  `;

  footerEl.querySelectorAll('[data-footer-modal]').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      openFooterInfoModal(link.dataset.footerModal);
    });
  });
}

function openFooterInfoModal(type) {
  let overlay = document.getElementById('ss-footer-modal-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'ss-footer-modal-overlay';
    overlay.className = 'ss-footer-modal-overlay';
    overlay.innerHTML = `
      <div class="ss-footer-modal" role="dialog" aria-modal="true" aria-labelledby="ss-footer-modal-title">
        <div class="ss-footer-modal-head">
          <div class="ss-footer-modal-title" id="ss-footer-modal-title"></div>
          <button type="button" class="ss-footer-modal-close" id="ss-footer-modal-close" aria-label="Close">&times;</button>
        </div>
        <div class="ss-footer-modal-body" id="ss-footer-modal-body"></div>
      </div>
    `;
    document.body.appendChild(overlay);

    const closeModal = () => overlay.classList.remove('open');
    overlay.querySelector('#ss-footer-modal-close').addEventListener('click', closeModal);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && overlay.classList.contains('open')) closeModal();
    });
  }

  const titleEl = overlay.querySelector('#ss-footer-modal-title');
  const bodyEl  = overlay.querySelector('#ss-footer-modal-body');

  if (type === 'help') {
    titleEl.textContent = '❓ Help & Quick Guide';
    bodyEl.innerHTML = `
      <div class="ss-info-block">
        <strong>1. Inventory, Measurements &amp; Pictures</strong>
        Add products with their unit (<code>kg</code>, <code>g</code>, <code>L</code>, <code>ml</code>, <code>pcs</code>, <code>dozen</code>, <code>pack</code>, <code>box</code>, <code>bag</code>, <code>bottle</code>) and upload or link a product photo. Restock any item anytime from the Inventory table.
      </div>
      <div class="ss-info-block">
        <strong>2. Billing Loose Quantities in Log Sale</strong>
        If a product is stocked in <code>kg</code> or <code>L</code> (for example, a 20 kg Sugar bag), choose <code>g</code> or <code>ml</code> in <em>Billing Unit</em> or tap quick chips like <code>250 g</code> / <code>500 g</code>. Stock and total bill calculate automatically.
      </div>
      <div class="ss-info-block">
        <strong>3. Smart Alerts &amp; Dead Stock</strong>
        Items expiring soon, low in stock, out of stock, or unsold for 90+ days appear in Dashboard Alerts and daily email digests.
      </div>
      <div class="ss-info-block">
        <strong>4. Team Roles &amp; Mobile App</strong>
        Admins manage businesses and share the Join Code with Managers. Install StockSense as an app on Android, iOS, or PC via <strong>Install App / Add to Home Screen</strong>.
      </div>
    `;
  } else if (type === 'privacy') {
    titleEl.textContent = '🔒 Privacy & Database Security';
    bodyEl.innerHTML = `
      <div class="ss-info-block">
        <strong>Business Data Isolation</strong>
        Every business account has an isolated tenant workspace (<code>businessId</code>). Users can only view and modify inventory, sales, notices, and reports belonging to their own business.
      </div>
      <div class="ss-info-block">
        <strong>Backend-Enforced Database Protection</strong>
        Direct client-side access to Firestore is blocked by security rules. All requests pass through authenticated API endpoints using verified Firebase ID tokens, input validation, rate limiting, and role checks.
      </div>
      <div class="ss-info-block">
        <strong>Immutable Audit Trail</strong>
        Product creation/edits/deletions, stock adjustments, and sales are recorded in an Admin-only immutable database audit log inside Analytics.
      </div>
      <div class="ss-info-block">
        <strong>Email OTP &amp; Media Storage</strong>
        New registrations require email OTP verification. Uploaded profile/product images are compressed and stored strictly for your business workspace and never shared with third parties.
      </div>
    `;
  } else {
    titleEl.textContent = '📞 Contact Support';
    bodyEl.innerHTML = `
      <p style="margin:0;color:#94a3b8;">Need help with StockSense setup, team onboarding, or custom features? Reach out directly:</p>
      <div class="ss-contact-row">
        <div>
          <div class="ss-contact-label">📱 Mobile No.</div>
          <div class="ss-contact-val">+91 7567454695</div>
        </div>
        <div class="ss-contact-actions">
          <a href="tel:+917567454695" class="ss-contact-btn">Call</a>
          <button type="button" class="ss-contact-btn ss-copy-btn" data-copy="7567454695">Copy</button>
        </div>
      </div>
      <div class="ss-contact-row">
        <div>
          <div class="ss-contact-label">💬 WhatsApp No.</div>
          <div class="ss-contact-val">+91 7567454695</div>
        </div>
        <div class="ss-contact-actions">
          <a href="https://wa.me/917567454695" target="_blank" rel="noopener noreferrer" class="ss-contact-btn whatsapp">Chat on WhatsApp</a>
          <button type="button" class="ss-contact-btn ss-copy-btn" data-copy="7567454695">Copy</button>
        </div>
      </div>
      <div class="ss-contact-row">
        <div>
          <div class="ss-contact-label">✉️ Email</div>
          <div class="ss-contact-val">dhruvikssasit@gmail.com</div>
        </div>
        <div class="ss-contact-actions">
          <a href="mailto:dhruvikssasit@gmail.com?subject=StockSense%20Support" class="ss-contact-btn">Send Email</a>
          <button type="button" class="ss-contact-btn ss-copy-btn" data-copy="dhruvikssasit@gmail.com">Copy</button>
        </div>
      </div>
    `;
  }

  bodyEl.querySelectorAll('.ss-copy-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.copy;
      navigator.clipboard?.writeText(val).then(() => {
        if (typeof showToast === 'function') showToast(`Copied ${val}`, 'success');
      }).catch(() => {});
    });
  });

  overlay.classList.add('open');
}

// ── Sidebar Logo Update ───────────────────────────────────────────────────
function renderSidebarLogo() {
  const businessBadge = document.getElementById('business-name-badge');
  const businessNameText = document.getElementById('business-name-text');
  if (businessBadge && businessNameText) {
    const name = localStorage.getItem('stocksense_businessName') || '';
    if (name) {
      businessNameText.textContent = name;
      businessBadge.style.display = 'block';
    }
  }
}

// ── API extension for notices ─────────────────────────────────────────────
function extendApi() {
  if (typeof API !== 'undefined' && !API.notices) {
    API.notices = {
      getAll:  () => apiFetch('/api/notices'),
      post:    (data) => apiFetch('/api/notices', { method: 'POST', body: JSON.stringify(data) }),
      delete:  (id) => apiFetch(`/api/notices/${id}`, { method: 'DELETE' }),
    };
  }
}

// ── Helper: Escape HTML ───────────────────────────────────────────────────
function escHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

// ── Initialize on DOM Ready ───────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  renderHeader();
  renderFooter();
  renderSidebarLogo();
  extendApi();
  if (typeof StockSenseI18n !== 'undefined') {
    StockSenseI18n.applyToDocument();
  }
});

// Public refresh function (call after login to update with business name)
window.refreshBranding = function () {
  renderHeader();
  renderFooter();
  renderSidebarLogo();
  if (typeof StockSenseI18n !== 'undefined') {
    StockSenseI18n.applyToDocument();
  }
};

