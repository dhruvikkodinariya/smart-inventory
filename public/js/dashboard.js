document.addEventListener('DOMContentLoaded', async () => {
    setActiveNav('dashboard');
    const user         = JSON.parse(localStorage.getItem('stocksense_user') || '{}');
    const businessName = localStorage.getItem('stocksense_businessName') || '';
    const joinCode     = localStorage.getItem('stocksense_joinCode') || '';

    // Show business name in sidebar badge
    const badge = document.getElementById('business-name-badge');
    const nameEl = document.getElementById('business-name-text');
    if (badge && nameEl && businessName) {
        nameEl.textContent = businessName;
        badge.style.display = 'block';
    }

    // Seed button (Admin only)
    const seedBtn = document.getElementById('seed-btn');
    if (seedBtn) {
        if (user.role === 'Admin') {
            seedBtn.style.display = 'block';
            seedBtn.addEventListener('click', async () => {
                const confirmed = await showConfirm('Seed demo products across 3 categories (Food & Beverage, Healthcare, Cosmetics)?');
                if (confirmed) {
                    try {
                        const originalText = seedBtn.textContent;
                        seedBtn.textContent = 'Seeding...';
                        seedBtn.disabled = true;
                        await API.seed();
                        showToast('Demo data seeded successfully! 🎉');
                        window.location.reload();
                    } catch (err) {
                        showToast('Error: ' + (err.message || 'Seeding failed'), 'error');
                        seedBtn.textContent = 'Seed Demo Data';
                        seedBtn.disabled = false;
                    }
                }
            });
        } else {
            seedBtn.style.display = 'none';
        }
    }

    // Show Join Code panel for Admin
    const joinCodePanel = document.getElementById('join-code-panel');
    const joinCodeEl    = document.getElementById('join-code-display');
    if (joinCodePanel && user.role === 'Admin' && joinCode) {
        joinCodeEl.textContent   = joinCode;
        joinCodePanel.style.display = 'block';
    }

    // Load dashboard stats, charts, and expiring widget in a single combined call (with automatic legacy fallback)
    try {
        let overview;
        if (API.analytics && typeof API.analytics.overview === 'function') {
            try {
                overview = await API.analytics.overview();
            } catch (ovErr) {
                // Automatic fallback if talking to an older cached backend lacking /overview
                if (/404|not found/i.test(ovErr.message || '')) {
                    const [summary, deadStock, salesTrend, byCategory, expiringSoon] = await Promise.all([
                        API.analytics.summary(),
                        API.analytics.deadStock(),
                        API.analytics.salesTrend(),
                        API.analytics.byCategory(),
                        API.analytics.expiringSoon().catch(() => null),
                    ]);
                    overview = { summary, deadStock, salesTrend, byCategory, expiringSoon };
                } else {
                    throw ovErr;
                }
            }
        } else {
            const [summary, deadStock, salesTrend, byCategory, expiringSoon] = await Promise.all([
                API.analytics.summary(),
                API.analytics.deadStock(),
                API.analytics.salesTrend(),
                API.analytics.byCategory(),
                API.analytics.expiringSoon().catch(() => null),
            ]);
            overview = { summary, deadStock, salesTrend, byCategory, expiringSoon };
        }

        const summary = overview.summary || { totalProducts:0, totalInventoryValue:0, capitalLockedInDeadStock:0, lowStockCount:0 };
        const deadStock = overview.deadStock || { deadStock:[] };
        const salesTrend = overview.salesTrend || { months:[], totals:[] };
        const byCategory = overview.byCategory || { categories:[], values:[] };

        const animateValue = (id, start, end, duration, format = false) => {
            const obj = document.getElementById(id);
            if (!obj) return;
            const safeEnd = Number.isFinite(Number(end)) ? Number(end) : 0;
            let startTimestamp = null;
            const step = (timestamp) => {
                if (!startTimestamp) startTimestamp = timestamp;
                const progress = Math.min((timestamp - startTimestamp) / duration, 1);
                const current  = Math.floor(progress * (safeEnd - start) + start);
                obj.innerHTML  = format ? formatCurrency(current) : current;
                if (progress < 1) window.requestAnimationFrame(step);
            };
            window.requestAnimationFrame(step);
        };

        animateValue('stat-total-products',   0, summary.totalProducts            || 0, 650);
        animateValue('stat-inventory-value',  0, summary.totalInventoryValue       || 0, 650, true);
        animateValue('stat-dead-stock-value', 0, summary.capitalLockedInDeadStock || 0, 650, true);
        animateValue('stat-low-stock',        0, summary.lowStockCount             || 0, 650);

        const dsItems = Array.isArray(deadStock.deadStock) ? deadStock.deadStock : (Array.isArray(deadStock) ? deadStock : []);
        try {
            if (window.initDeadStockChart)  initDeadStockChart(dsItems.slice(0, 5));
            if (window.initSalesTrendChart) initSalesTrendChart(salesTrend);
            if (window.initCategoryChart)   initCategoryChart(byCategory);
        } catch (chartErr) {
            console.warn('[Dashboard] Chart render skipped:', chartErr.message);
        }

        renderExpiringSoon(overview.expiringSoon);
    } catch (err) {
        console.error('[Dashboard] Load error:', err);
        const reason = err?.message ? `: ${err.message}` : '';
        showToast(`Error loading dashboard data${reason}`, 'error');
        renderExpiringSoon(null);
    }

    // ── StockSense Notifications (Manager/Admin) ───────────────────────────
    loadNotifications();
});

async function renderExpiringSoon(preloadedData) {
    const body   = document.getElementById('expiry-widget-body');
    const badges = document.getElementById('expiry-badge-counts');
    if (!body) return;

    try {
        const { expiring, counts } = preloadedData || await API.analytics.expiringSoon();

        // Badge counters
        if (badges) {
            const badgeDefs = [
                { key: 'expired',  label: 'Expired',  color: '#f87171', bg: 'rgba(239,68,68,0.15)'    },
                { key: 'critical', label: '≤7 days',  color: '#fb923c', bg: 'rgba(251,146,60,0.15)'   },
                { key: 'warning',  label: '≤30 days', color: '#fbbf24', bg: 'rgba(251,191,36,0.15)'   },
                { key: 'soon',     label: '≤90 days', color: '#60a5fa', bg: 'rgba(96,165,250,0.15)'   },
            ];
            badges.innerHTML = badgeDefs
                .filter(b => counts[b.key] > 0)
                .map(b => `
                    <span style="
                        font-size:0.72rem;font-weight:700;padding:0.25rem 0.65rem;border-radius:99px;
                        background:${b.bg};color:${b.color};border:1px solid ${b.color}33;
                    ">${b.label}: ${counts[b.key]}</span>`
                ).join('');
        }

        if (!expiring || expiring.length === 0) {
            body.innerHTML = `
                <div style="text-align:center;padding:1.5rem;color:var(--text-secondary);">
                    <span style="font-size:2rem;">✅</span>
                    <p style="margin-top:0.5rem;font-size:0.85rem;">No items expiring in the next 90 days!</p>
                </div>`;
            return;
        }

        // Urgency config
        const urgencyConf = {
            expired:  { color: '#f87171', bg: 'rgba(239,68,68,0.1)',    border: 'rgba(239,68,68,0.3)',    label: '⛔ EXPIRED'   },
            critical: { color: '#fb923c', bg: 'rgba(251,146,60,0.1)',   border: 'rgba(251,146,60,0.3)',   label: '🔴 Critical'  },
            warning:  { color: '#fbbf24', bg: 'rgba(251,191,36,0.08)',  border: 'rgba(251,191,36,0.3)',   label: '🟡 Warning'   },
            soon:     { color: '#60a5fa', bg: 'rgba(96,165,250,0.06)',  border: 'rgba(96,165,250,0.2)',   label: '🔵 Soon'      },
        };

        body.innerHTML = expiring.slice(0, 10).map(item => {
            const conf      = urgencyConf[item.urgency] || urgencyConf.soon;
            const daysText  = item.daysLeft <= 0
                ? `Expired ${Math.abs(item.daysLeft)} day(s) ago`
                : `Expires in ${item.daysLeft} day(s)`;
            const expDate   = new Date(item.expiryMs).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' });
            return `
            <div style="
                display:flex;align-items:center;justify-content:space-between;
                padding:0.7rem 1rem;border-radius:10px;margin-bottom:0.5rem;
                background:${conf.bg};border:1px solid ${conf.border};
                transition:transform 0.15s;
            " onmouseenter="this.style.transform='translateX(4px)'" onmouseleave="this.style.transform=''">
                <div style="display:flex;flex-direction:column;gap:0.15rem;">
                    <span style="font-weight:700;font-size:0.88rem;color:var(--text-primary);">${item.productName || '—'}</span>
                    <span style="font-size:0.72rem;color:var(--text-secondary);">${item.categoryName || '—'} · Stock: ${item.currentStock}</span>
                </div>
                <div style="text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:0.2rem;">
                    <span style="font-size:0.7rem;font-weight:700;color:${conf.color};">${conf.label}</span>
                    <span style="font-size:0.72rem;color:var(--text-secondary);">${daysText}</span>
                    <span style="font-size:0.68rem;color:#475569;">${expDate}</span>
                </div>
            </div>`;
        }).join('');

        // "View all" link if more than 10
        if (expiring.length > 10) {
            body.innerHTML += `
                <div style="text-align:center;padding-top:0.5rem;">
                    <a href="inventory.html" style="font-size:0.78rem;color:var(--primary);text-decoration:none;font-weight:600;">
                        +${expiring.length - 10} more — View Inventory →
                    </a>
                </div>`;
        }
    } catch (err) {
        if (body) body.innerHTML = `<p style="color:var(--text-secondary);font-size:0.85rem;padding:1rem;">Could not load expiry data.</p>`;
    }
}

// ── StockSense Notification Bell ───────────────────────────────────────────
let _notifPanelOpen = false;

async function loadNotifications() {
    try {
        const { alerts, counts } = await API.notifications.getAll();

        // Update badge on bell
        const badge = document.getElementById('notif-badge');
        const bellBtn = document.getElementById('notif-bell-btn');
        if (badge) {
            const urgent = (counts.expired || 0) + (counts.critical || 0);
            badge.textContent = counts.total || 0;
            badge.style.display = counts.total > 0 ? 'flex' : 'none';
            if (urgent > 0) badge.style.background = '#ef4444';
            else if ((counts.warning || 0) > 0) badge.style.background = '#f59e0b';
            else badge.style.background = '#6366f1';
        }

        // Render panel
        const panel = document.getElementById('notif-panel');
        const panelBody = document.getElementById('notif-panel-body');
        if (!panelBody) return;

        if (!alerts || alerts.length === 0) {
            panelBody.innerHTML = `
                <div style="text-align:center;padding:2rem;color:var(--text-secondary);">
                    <span style="font-size:2.5rem;">✅</span>
                    <p style="margin-top:0.75rem;font-size:0.88rem;">No active alerts. All good!</p>
                </div>`;
            return;
        }

        const severityColors = {
            expired:  { border: 'rgba(239,68,68,0.4)',   bg: 'rgba(239,68,68,0.08)',   color: '#f87171' },
            critical: { border: 'rgba(251,146,60,0.4)',  bg: 'rgba(251,146,60,0.08)',  color: '#fb923c' },
            warning:  { border: 'rgba(251,191,36,0.4)',  bg: 'rgba(251,191,36,0.06)',  color: '#fbbf24' },
            info:     { border: 'rgba(96,165,250,0.3)',  bg: 'rgba(96,165,250,0.06)',  color: '#60a5fa' },
        };

        panelBody.innerHTML = alerts.map(a => {
            const sc = severityColors[a.severity] || severityColors.info;
            return `
            <div class="notif-item" data-id="${a.id}" style="
                display:flex;align-items:flex-start;gap:0.75rem;padding:0.8rem 1rem;
                border-radius:10px;margin-bottom:0.5rem;border:1px solid ${sc.border};
                background:${sc.bg};position:relative;
            ">
                <span style="font-size:1.3rem;flex-shrink:0;margin-top:0.1rem;">${a.icon}</span>
                <div style="flex:1;min-width:0;">
                    <div style="font-weight:700;font-size:0.85rem;color:var(--text-primary);">${a.title}</div>
                    <div style="font-size:0.78rem;color:var(--text-secondary);margin-top:0.2rem;line-height:1.4;">${a.message}</div>
                    <div style="font-size:0.7rem;color:${sc.color};margin-top:0.3rem;font-weight:600;">${a.category} · Stock: ${a.stock ?? '—'}</div>
                </div>
                <button onclick="dismissNotif('${a.id}', this)" title="Dismiss" style="
                    background:none;border:none;cursor:pointer;color:var(--text-secondary);
                    font-size:1rem;padding:0.1rem 0.3rem;border-radius:4px;flex-shrink:0;
                    transition:color 0.2s;
                " onmouseenter="this.style.color='#f87171'" onmouseleave="this.style.color='var(--text-secondary)'">✕</button>
            </div>`;
        }).join('');
    } catch (err) {
        const panelBody = document.getElementById('notif-panel-body');
        if (panelBody) panelBody.innerHTML = `<p style="color:var(--text-secondary);font-size:0.85rem;padding:1rem;">Could not load notifications.</p>`;
    }
}

window.dismissNotif = async (alertId, btn) => {
    try {
        btn.disabled = true;
        await API.notifications.dismiss(alertId);
        const item = btn.closest('.notif-item');
        if (item) { item.style.opacity = '0'; item.style.transition = 'opacity 0.3s'; setTimeout(() => item.remove(), 300); }
        await loadNotifications(); // refresh badge count
    } catch (err) {
        showToast('Could not dismiss notification', 'error');
    }
};

window.sendAlertEmailNow = async (btn) => {
    const origText = btn ? btn.textContent : '📧 Email Alerts';
    try {
        if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; }
        const resp = await API.notifications.sendEmail();
        if (resp.testMode && resp.previewUrl) {
            const reason = resp.smtpError ? ` (${resp.smtpError})` : '';
            showToast(`🧪 Sent to Ethereal test inbox${reason} <a href="${resp.previewUrl}" target="_blank" style="color:#a78bfa;text-decoration:underline;">Preview</a>`, 'info');
        } else {
            showToast(`📧 ${resp.message || 'Alert email sent!'}`, 'success');
        }
    } catch (err) {
        showToast(err.message || 'Could not send alert email', 'error');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = origText; }
    }
};

window.dismissAllNotifs = async () => {
    try {
        await API.notifications.dismissAll();
        showToast('All notifications dismissed until tomorrow 👍');
        await loadNotifications();
        const panel = document.getElementById('notif-panel');
        if (panel) panel.style.display = 'none';
        _notifPanelOpen = false;
    } catch (err) {
        showToast('Could not dismiss all', 'error');
    }
};

// Toggle notification panel
document.addEventListener('DOMContentLoaded', () => {
    const bellBtn  = document.getElementById('notif-bell-btn');
    const panel    = document.getElementById('notif-panel');
    if (!bellBtn || !panel) return;

    bellBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        _notifPanelOpen = !_notifPanelOpen;
        panel.style.display = _notifPanelOpen ? 'block' : 'none';
        if (_notifPanelOpen) loadNotifications();
    });

    document.addEventListener('click', (e) => {
        if (_notifPanelOpen && !panel.contains(e.target) && e.target !== bellBtn) {
            panel.style.display = 'none';
            _notifPanelOpen = false;
        }
    });
});
