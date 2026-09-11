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
                const confirmed = await showConfirm('Seed 52 demo products into your business inventory?');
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

    // Load dashboard stats + charts
    try {
        const [summary, deadStock, salesTrend, byCategory] = await Promise.all([
            API.analytics.summary().catch(() => ({ totalProducts:0, totalInventoryValue:0, capitalLockedInDeadStock:0, lowStockCount:0 })),
            API.analytics.deadStock().catch(() => ({ deadStock:[] })),
            API.analytics.salesTrend().catch(() => ({ months:[], totals:[] })),
            API.analytics.byCategory().catch(() => ({ categories:[], values:[] }))
        ]);

        const animateValue = (id, start, end, duration, format = false) => {
            const obj = document.getElementById(id);
            if (!obj) return;
            let startTimestamp = null;
            const step = (timestamp) => {
                if (!startTimestamp) startTimestamp = timestamp;
                const progress = Math.min((timestamp - startTimestamp) / duration, 1);
                const current  = Math.floor(progress * (end - start) + start);
                obj.innerHTML  = format ? formatCurrency(current) : current;
                if (progress < 1) window.requestAnimationFrame(step);
            };
            window.requestAnimationFrame(step);
        };

        animateValue('stat-total-products',   0, summary.totalProducts            || 0, 1000);
        animateValue('stat-inventory-value',  0, summary.totalInventoryValue       || 0, 1000, true);
        animateValue('stat-dead-stock-value', 0, summary.capitalLockedInDeadStock || 0, 1000, true);
        animateValue('stat-low-stock',        0, summary.lowStockCount             || 0, 1000);

        const dsItems = deadStock.deadStock || deadStock;
        if (window.initDeadStockChart)  initDeadStockChart(dsItems.slice(0, 5));
        if (window.initSalesTrendChart) initSalesTrendChart(salesTrend);
        if (window.initCategoryChart)   initCategoryChart(byCategory);

    } catch (err) {
        showToast('Error loading dashboard data', 'error');
    }

    // ── Expiring Soon Widget ───────────────────────────────────────────────
    loadExpiringSoon();
});

async function loadExpiringSoon() {
    const body   = document.getElementById('expiry-widget-body');
    const badges = document.getElementById('expiry-badge-counts');
    if (!body) return;

    try {
        const { expiring, counts } = await API.analytics.expiringSoon();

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
