// Inject UI styles
const uiStyles = document.createElement('style');
uiStyles.innerHTML = `
.toast-container {
    position: fixed;
    top: 20px;
    right: 20px;
    z-index: 9999;
    display: flex;
    flex-direction: column;
    gap: 10px;
}
.toast {
    background: rgba(15, 23, 42, 0.94);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border: 1px solid rgba(255,255,255,0.1);
    color: #f1f5f9;
    padding: 12px 24px;
    border-radius: 8px;
    box-shadow: 0 10px 15px -3px rgba(0,0,0,0.5);
    transform: translateX(120%);
    transition: transform 0.3s ease;
    display: flex;
    align-items: center;
    gap: 12px;
}
.toast.show { transform: translateX(0); }
.toast.success { border-left: 4px solid #10b981; }
.toast.error { border-left: 4px solid #ef4444; }
.toast.warning { border-left: 4px solid #f59e0b; }
.toast.info { border-left: 4px solid #3b82f6; }

.confirm-overlay {
    position: fixed;
    top: 0; left: 0; right: 0; bottom: 0;
    background: rgba(10, 14, 26, 0.84);
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    z-index: 10000;
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.3s;
}
.confirm-overlay.show { opacity: 1; pointer-events: auto; }
.confirm-box {
    background: rgba(255,255,255,0.05);
    border: 1px solid rgba(255,255,255,0.08);
    padding: 24px;
    border-radius: 12px;
    text-align: center;
    max-width: 400px;
    box-shadow: 0 20px 25px -5px rgba(0,0,0,0.5);
}
.confirm-actions {
    margin-top: 20px;
    display: flex;
    gap: 12px;
    justify-content: center;
}
`;
document.head.appendChild(uiStyles);

const toastContainer = document.createElement('div');
toastContainer.className = 'toast-container';
document.body.appendChild(toastContainer);

function showToast(message, type = 'success') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<span>${message}</span>`;
    toastContainer.appendChild(toast);
    
    setTimeout(() => toast.classList.add('show'), 10);
    
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

function showSpinner(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.dataset.originalContent = container.innerHTML;
    container.innerHTML = '<div class="spinner"></div>';
}

function hideSpinner(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = container.dataset.originalContent || '';
}

function showModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.classList.add('show');
        modal.style.display = 'flex';
    }
}

function hideModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.classList.remove('show');
        setTimeout(() => {
            modal.style.display = 'none';
        }, 300);
    }
}

function showConfirm(message) {
    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.className = 'confirm-overlay';
        overlay.innerHTML = `
            <div class="confirm-box">
                <p style="margin-bottom: 20px; color: #f1f5f9; font-size: 1.1rem;">${message}</p>
                <div class="confirm-actions">
                    <button class="btn-outline" id="confirm-cancel">Cancel</button>
                    <button class="btn-primary" id="confirm-ok">Confirm</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        setTimeout(() => overlay.classList.add('show'), 10);

        const cleanUp = (result) => {
            overlay.classList.remove('show');
            setTimeout(() => overlay.remove(), 300);
            resolve(result);
        };

        overlay.querySelector('#confirm-cancel').onclick = () => cleanUp(false);
        overlay.querySelector('#confirm-ok').onclick = () => cleanUp(true);
    });
}

function formatCurrency(amount) {
    if (amount === undefined || amount === null) return '₹0';
    return '₹' + Number(amount).toLocaleString('en-IN');
}

function formatDate(timestamp) {
    if (!timestamp) return '-';
    let date;
    if (timestamp._seconds !== undefined) {
        // Firestore Admin SDK serializes as { _seconds, _nanoseconds }
        date = new Date(timestamp._seconds * 1000);
    } else if (timestamp.seconds !== undefined) {
        // Firestore client SDK uses { seconds, nanoseconds }
        date = new Date(timestamp.seconds * 1000);
    } else {
        date = new Date(timestamp);
    }
    if (isNaN(date.getTime())) return '-';
    return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function setActiveNav(page) {
    document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
    const activeEl = document.querySelector(`.nav-item[data-page="${page}"]`);
    if (activeEl) activeEl.classList.add('active');
}

function updateUserInfo() {
    const user = JSON.parse(localStorage.getItem('stocksense_user') || '{}');
    const nameEl = document.getElementById('user-name');
    const roleEl = document.getElementById('user-role');
    if (nameEl) nameEl.textContent = user.name || 'User';
    if (roleEl) roleEl.textContent = user.role || 'Role';
}

function checkAuth() {
    const token = localStorage.getItem('stocksense_token');
    const isAuthPage = window.location.pathname.endsWith('index.html') || window.location.pathname === '/';

    if (!token && !isAuthPage) {
        window.location.replace('index.html');
    } else if (token && isAuthPage) {
        window.location.replace('dashboard.html');
    } else if (!token && isAuthPage) {
        // Block Chrome Back button from returning to protected pages after logout
        history.pushState(null, '', window.location.href);
        if (!window._ssPopstateBound) {
            window._ssPopstateBound = true;
            window.addEventListener('popstate', () => {
                if (!localStorage.getItem('stocksense_token')) {
                    history.pushState(null, '', window.location.href);
                }
            });
        }
    }
}

window.logout = function() {
    localStorage.removeItem('stocksense_token');
    localStorage.removeItem('stocksense_user');
    localStorage.removeItem('stocksense_businessId');
    localStorage.removeItem('stocksense_businessName');
    localStorage.removeItem('stocksense_joinCode');
    if (typeof firebase !== 'undefined' && firebase.auth) {
        try { firebase.auth().signOut().catch(() => {}); } catch (_) {}
    }
    window.location.replace('index.html');
};

// Re-check auth on bfcache restore (e.g. Chrome Back/Forward button)
window.addEventListener('pageshow', (event) => {
    if (event.persisted || !localStorage.getItem('stocksense_token')) {
        checkAuth();
    }
});

document.addEventListener('DOMContentLoaded', () => {
    checkAuth();
    updateUserInfo();

    // Refresh dynamic branding (header/footer) if components.js is loaded
    if (typeof refreshBranding === 'function') refreshBranding();

    // Setup modal close buttons
    document.querySelectorAll('.close-modal').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const modal = e.target.closest('.modal-overlay');
            if (modal) hideModal(modal.id);
        });
    });

    // Register Service Worker for PWA installability (Phones, Laptops, PCs)
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
        navigator.serviceWorker.register('/sw.js').catch((err) => {
            console.warn('SW registration skipped:', err.message);
        });
    }
});

// Handle PWA install prompt (Android Chrome, Desktop Edge/Chrome)
let _deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    _deferredInstallPrompt = e;

    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
    if (isStandalone || sessionStorage.getItem('stocksense_install_dismissed')) return;

    if (document.getElementById('pwa-install-btn')) return;
    const btn = document.createElement('button');
    btn.id = 'pwa-install-btn';
    btn.type = 'button';
    btn.textContent = '📲 Install App';
    btn.style.cssText = `
        position: fixed;
        bottom: 18px;
        right: 18px;
        z-index: 9500;
        background: linear-gradient(135deg, #4f46e5, #8b5cf6);
        color: #fff;
        border: 1px solid rgba(255,255,255,0.2);
        border-radius: 999px;
        padding: 0.6rem 1.1rem;
        font-size: 0.82rem;
        font-weight: 600;
        cursor: pointer;
        box-shadow: 0 10px 25px rgba(79,70,229,0.45);
    `;
    btn.addEventListener('click', async () => {
        if (!_deferredInstallPrompt) return;
        _deferredInstallPrompt.prompt();
        const choice = await _deferredInstallPrompt.userChoice;
        _deferredInstallPrompt = null;
        btn.remove();
        if (choice?.outcome === 'accepted') {
            showToast('StockSense installed! Launch it from your home screen or desktop.');
        } else {
            sessionStorage.setItem('stocksense_install_dismissed', '1');
        }
    });
    document.body.appendChild(btn);
});

