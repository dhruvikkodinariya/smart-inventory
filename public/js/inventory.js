document.addEventListener('DOMContentLoaded', () => {
    setActiveNav('inventory');
    const user = JSON.parse(localStorage.getItem('stocksense_user') || '{}');
    const businessName = localStorage.getItem('stocksense_businessName') || 'Your Business';

    // Show business name in header
    const pageTitle = document.querySelector('.page-title');
    if (pageTitle) pageTitle.textContent = `${businessName} — Inventory`;

    const tableBody    = document.getElementById('inventory-table-body');
    const searchInput  = document.getElementById('search-product');
    const statusFilter = document.getElementById('filter-status');
    const addBtn       = document.getElementById('btn-add-product');
    const catTabsEl    = document.getElementById('category-tabs');

    // Category emoji map
    const catEmoji = {
        'Food & Beverage':              '🍎',
        'Pharmaceuticals & Healthcare': '💊',
        'Personal Care & Cosmetics':    '🧴',
        'default':                      '📦'
    };

    const categories = [
        'Food & Beverage',
        'Pharmaceuticals & Healthcare',
        'Personal Care & Cosmetics'
    ];

    // Populate category dropdowns in modals
    document.querySelectorAll('.category-select').forEach(select => {
        select.innerHTML = '<option value="">Select Category</option>' +
            categories.map(c => `<option value="${c}">${catEmoji[c] || '📦'} ${c}</option>`).join('');
    });

    // Populate measurement unit dropdowns in modals
    const unitDefs = window.StockMeasurements?.UNIT_DEFS || { pcs: { label: 'Pieces (pcs)' } };
    document.querySelectorAll('.unit-select').forEach(select => {
        select.innerHTML = Object.entries(unitDefs)
            .map(([val, def]) => `<option value="${val}">${def.label}</option>`)
            .join('');
    });

    function syncUnitLabels(prefix, unit) {
        const u = unit || 'pcs';
        const up = document.getElementById(`${prefix}-unitPrice-label`);
        const cp = document.getElementById(`${prefix}-costPrice-label`);
        const st = document.getElementById(`${prefix}-stock-label`);
        const rl = document.getElementById(`${prefix}-reorder-label`);
        if (up) up.textContent = `Selling Price (₹ per ${u})`;
        if (cp) cp.textContent = `Cost Price (₹ per ${u})`;
        if (st) st.textContent = `Initial Stock (${u})`;
        if (rl) rl.textContent = `Reorder Level (${u})`;
    }

    function setupImagePicker(prefix) {
        const fileEl    = document.getElementById(`${prefix}-image-file`);
        const urlEl     = document.getElementById(`${prefix}-image-url-input`);
        const hiddenEl  = document.getElementById(`${prefix}-image-url`);
        const previewEl = document.getElementById(`${prefix}-image-preview`);
        const clearBtn  = document.getElementById(`${prefix}-image-clear`);

        const setPreview = (src) => {
            if (hiddenEl) hiddenEl.value = src || '';
            if (urlEl && (!src || src.startsWith('https://'))) urlEl.value = src || '';
            if (clearBtn) clearBtn.style.display = src ? 'inline-flex' : 'none';
            if (previewEl) {
                if (src && window.StockMeasurements?.isSafeImageSrc(src)) {
                    previewEl.innerHTML = `<img src="${window.StockMeasurements.escHtml(src)}" alt="Preview" style="width:100%;height:100%;object-fit:cover;">`;
                } else {
                    previewEl.innerHTML = '🖼️';
                }
            }
        };

        fileEl?.addEventListener('change', async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
                const compressed = await window.StockMeasurements.compressProductImage(file);
                if (urlEl) urlEl.value = '';
                setPreview(compressed);
                showToast('📷 Product photo attached!');
            } catch (err) {
                showToast(err.message || 'Could not process image', 'error');
            }
        });

        urlEl?.addEventListener('input', () => {
            const val = urlEl.value.trim();
            if (!val) { setPreview(''); return; }
            if (/^https:\/\//i.test(val)) setPreview(val);
        });

        clearBtn?.addEventListener('click', () => {
            if (fileEl) fileEl.value = '';
            if (urlEl) urlEl.value = '';
            setPreview('');
        });

        return setPreview;
    }

    const setAddImagePreview  = setupImagePicker('add');
    const setEditImagePreview = setupImagePicker('edit');

    document.getElementById('add-unit')?.addEventListener('change', (e) => syncUnitLabels('add', e.target.value));
    document.getElementById('edit-unit')?.addEventListener('change', (e) => syncUnitLabels('edit', e.target.value));

    let products = [];
    let activeCat = ''; // currently selected category tab

    // ── Build category tabs from loaded data (delegated listener) ─────────
    if (catTabsEl && !catTabsEl.dataset.bound) {
        catTabsEl.dataset.bound = '1';
        catTabsEl.addEventListener('click', (e) => {
            const btn = e.target.closest('.cat-tab');
            if (!btn) return;
            activeCat = btn.dataset.cat || '';
            buildCategoryTabs(products);
            renderTable();
        });
    }

    function buildCategoryTabs(items) {
        if (!catTabsEl) return;
        const cats = [...new Set(items.map(p => p.categoryName).filter(Boolean))].sort();
        const counts = {};
        for (const p of items) {
            if (p.categoryName) counts[p.categoryName] = (counts[p.categoryName] || 0) + 1;
        }

        let html = `<button class="cat-tab ${activeCat === '' ? 'active' : ''}" data-cat="" style="${tabStyle(activeCat === '')}">🏪 All (${items.length})</button>`;
        for (const cat of cats) {
            const emoji = catEmoji[cat] || '📦';
            const isActive = activeCat === cat;
            html += `<button class="cat-tab ${isActive ? 'active' : ''}" data-cat="${cat}" style="${tabStyle(isActive)}">${emoji} ${cat} (${counts[cat] || 0})</button>`;
        }
        catTabsEl.innerHTML = html;
    }

    function tabStyle(isActive) {
        return isActive
            ? 'padding:0.45rem 1.1rem;border-radius:20px;border:1px solid rgba(99,102,241,0.6);background:rgba(99,102,241,0.35);color:#a5b4fc;font-size:0.82rem;font-weight:700;cursor:pointer;transition:all 0.2s;'
            : 'padding:0.45rem 1.1rem;border-radius:20px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.04);color:var(--text-secondary);font-size:0.82rem;font-weight:500;cursor:pointer;transition:all 0.2s;';
    }

    // ── Load products from API (scoped to THIS business by server) ─────────
    async function loadProducts() {
        if (tableBody) tableBody.innerHTML = '<tr><td colspan="10" class="text-center py-4">Loading your inventory...</td></tr>';
        try {
            products = await API.products.getAll();
            buildCategoryTabs(products);
            renderTable();
        } catch (err) {
            const msg = err.message || 'Unknown error';
            showToast('Failed to load products: ' + msg, 'error');
            if (tableBody) tableBody.innerHTML = `<tr><td colspan="10" class="text-center py-4 text-danger">⚠️ ${msg}</td></tr>`;
        }
    }

    // ── Render table with current filters ─────────────────────────────────
    function renderTable() {
        if (!tableBody) return;
        const searchTerm = (searchInput?.value || '').toLowerCase();
        const statFilter = statusFilter?.value || '';

        const filtered = products.filter(p => {
            const matchesCat    = !activeCat || p.categoryName === activeCat;
            const matchesSearch = (p.productName || '').toLowerCase().includes(searchTerm);

            const lastSaleMs    = p.lastSaleAt?._seconds
                ? p.lastSaleAt._seconds * 1000
                : Date.now();
            const daysInactive  = Math.floor((Date.now() - lastSaleMs) / 86400000);

            let status = 'In Stock';
            if (daysInactive > 90 && p.currentStock > 0)          status = 'Dead Stock';
            else if (p.currentStock <= p.reorderLevel && p.currentStock > 0) status = 'Low Stock';
            else if (p.currentStock === 0)                          status = 'Out of Stock';

            const matchesStat = !statFilter || status === statFilter;
            return matchesCat && matchesSearch && matchesStat;
        });

        if (filtered.length === 0) {
            tableBody.innerHTML = `<tr><td colspan="10" class="text-center py-4 empty-state">
                No products found${activeCat ? ` in <strong>${activeCat}</strong>` : ''}.
            </td></tr>`;
            return;
        }

        tableBody.innerHTML = filtered.map((p, i) => {
            const lastSaleMs   = p.lastSaleAt?._seconds ? p.lastSaleAt._seconds * 1000 : Date.now();
            const daysInactive = Math.floor((Date.now() - lastSaleMs) / 86400000);

            let status = 'In Stock', badgeClass = 'badge-success';
            if (p.currentStock === 0)                                            { status = 'Out of Stock'; badgeClass = 'badge-danger'; }
            else if (daysInactive > 90 && p.currentStock > 0)                   { status = 'Dead Stock';   badgeClass = 'badge-danger'; }
            else if (p.currentStock <= p.reorderLevel && p.currentStock > 0)    { status = 'Low Stock';    badgeClass = 'badge-warning'; }

            const emoji = catEmoji[p.categoryName] || '📦';
            const deleteBtn = user.role === 'Admin'
                ? `<button class="btn-icon text-danger" onclick="deleteProduct('${p.id}')" title="Delete">
                     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"></path></svg>
                   </button>` : '';

            // Show Restock button only for Low Stock or Out of Stock items
            const restockBtn = (status === 'Low Stock' || status === 'Out of Stock')
                ? `<button class="btn-icon" onclick="restockProduct('${p.id}')" title="Restock" style="color:#34d399;">
                     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                       <path d="M1 4v6h6"/><path d="M23 20v-6h-6"/>
                       <path d="M20.49 9A9 9 0 005.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 013.51 15"/>
                     </svg>
                   </button>` : '';

            const unit = window.StockMeasurements?.normalizeUnit(p.unit, 'pcs') || 'pcs';
            const stockQty = window.StockMeasurements?.roundQty(p.currentStock ?? 0, 3) ?? (p.currentStock ?? 0);
            const reorderQty = window.StockMeasurements?.roundQty(p.reorderLevel ?? 0, 3) ?? (p.reorderLevel ?? 0);
            const thumb = window.StockMeasurements?.renderProductThumb(p.imageUrl, emoji, 38) || '';
            const safeName = window.StockMeasurements?.escHtml(p.productName || '') || '';

            return `
            <tr>
                <td style="color:var(--text-secondary)">${i + 1}</td>
                <td>
                    <div style="display:flex;align-items:center;gap:0.65rem;">
                        ${thumb}
                        <div>
                            <strong>${safeName}</strong>${status === 'Dead Stock' ? ' <span class="badge badge-info" style="font-size:0.65em;">Clearance</span>' : ''}
                        </div>
                    </div>
                </td>
                <td>${emoji} ${p.categoryName || '—'}</td>
                <td><strong style="color:${p.currentStock <= p.reorderLevel ? 'var(--warning)' : 'var(--success)'}">${stockQty} ${unit}</strong></td>
                <td style="color:var(--text-secondary)">${reorderQty} ${unit}</td>
                <td style="color:var(--text-secondary)">${formatDate(p.expiryDate)}</td>
                <td>${formatCurrency(p.unitPrice)} <span style="font-size:0.75em;color:var(--text-secondary)">/${unit}</span></td>
                <td style="color:var(--text-secondary)">${formatCurrency(p.costPrice)} <span style="font-size:0.75em;">/${unit}</span></td>
                <td><span class="badge ${badgeClass}">${status}</span></td>
                <td class="table-actions">
                    ${restockBtn}
                    <button class="btn-icon text-info" onclick="editProduct('${p.id}')" title="Edit">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                    </button>
                    ${deleteBtn}
                </td>
            </tr>`;
        }).join('');
    }

    // ── Filter event listeners (debounced search for smooth typing) ───────
    let _searchTimer = null;
    searchInput?.addEventListener('input', () => {
        clearTimeout(_searchTimer);
        _searchTimer = setTimeout(renderTable, 140);
    });
    statusFilter?.addEventListener('change', renderTable);

    // ── Add Product ────────────────────────────────────────────────────────
    addBtn?.addEventListener('click', () => {
        document.getElementById('add-product-form').reset();
        setAddImagePreview('');
        const unitSel = document.getElementById('add-unit');
        if (unitSel) unitSel.value = 'pcs';
        syncUnitLabels('add', 'pcs');
        // Pre-select current category tab
        const catSelect = document.querySelector('#add-product-form .category-select');
        if (catSelect && activeCat) catSelect.value = activeCat;
        showModal('add-product-modal');
    });

    document.getElementById('add-product-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const formData = new FormData(e.target);
        const data     = Object.fromEntries(formData.entries());
        data.categoryName  = data.category;
        data.unit          = data.unit || 'pcs';
        data.imageUrl      = document.getElementById('add-image-url')?.value || '';
        data.unitPrice     = Number(data.unitPrice);
        data.costPrice     = Number(data.costPrice);
        data.reorderLevel  = Number(data.reorderLevel);
        data.initialStock  = Number(data.initialStock);
        try {
            await API.products.add(data);
            showToast('✅ Product added successfully!');
            hideModal('add-product-modal');
            await loadProducts();
        } catch (err) {
            showToast('Error: ' + (err.message || 'Adding product failed'), 'error');
        }
    });

    // ── Edit Product ───────────────────────────────────────────────────────
    document.getElementById('edit-product-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id      = document.getElementById('edit-product-id').value;
        const formData = new FormData(e.target);
        const data     = Object.fromEntries(formData.entries());
        data.categoryName = data.category;
        data.unit         = data.unit || 'pcs';
        data.imageUrl     = document.getElementById('edit-image-url')?.value || '';
        data.unitPrice    = Number(data.unitPrice);
        data.costPrice    = Number(data.costPrice);
        data.reorderLevel = Number(data.reorderLevel);
        try {
            await API.products.update(id, data);
            showToast('✅ Product updated successfully!');
            hideModal('edit-product-modal');
            await loadProducts();
        } catch (err) {
            showToast('Error: ' + (err.message || 'Update failed'), 'error');
        }
    });

    // ── Restock Product ────────────────────────────────────────────────────
    window.restockProduct = (id) => {
        const p = products.find(x => x.id === id);
        if (!p) return;
        const u = window.StockMeasurements?.normalizeUnit(p.unit, 'pcs') || 'pcs';
        document.getElementById('restock-product-id').value = p.id;
        document.getElementById('restock-product-name').textContent = p.productName || '';
        document.getElementById('restock-current-stock').textContent = `${p.currentStock} ${u}`;
        document.getElementById('restock-qty').value = '';
        document.getElementById('restock-qty').dataset.unit = u;
        document.getElementById('restock-new-total').textContent = '—';
        showModal('restock-modal');
    };

    // Live preview: current + entered qty
    document.getElementById('restock-qty')?.addEventListener('input', () => {
        const qtyInput = document.getElementById('restock-qty');
        const id = document.getElementById('restock-product-id')?.value;
        const p = products.find(x => x.id === id);
        const current = Number(p?.currentStock || 0);
        const u = qtyInput?.dataset.unit || 'pcs';
        const qty = Number(qtyInput?.value || 0);
        const total = window.StockMeasurements?.roundQty(current + qty, 3) ?? (current + qty);
        document.getElementById('restock-new-total').textContent =
            qty > 0 ? `${total} ${u}` : '—';
    });

    // Restock form submit
    document.getElementById('restock-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id  = document.getElementById('restock-product-id').value;
        const p   = products.find(x => x.id === id);
        if (!p) return;
        const qty = Number(document.getElementById('restock-qty').value);
        if (!qty || qty <= 0) { showToast('Please enter a valid quantity', 'error'); return; }

        const u = window.StockMeasurements?.normalizeUnit(p.unit, 'pcs') || 'pcs';
        const newStock = window.StockMeasurements?.roundQty(p.currentStock + qty, 3) ?? (p.currentStock + qty);
        const btn = document.getElementById('restock-submit-btn');
        btn.disabled = true;
        btn.textContent = 'Saving…';
        try {
            await API.inventory.update(id, { currentStock: newStock });
            showToast(`✅ Restocked! ${p.productName} is now at ${newStock} ${u}.`);
            hideModal('restock-modal');
            await loadProducts();
        } catch (err) {
            showToast('Error: ' + (err.message || 'Restock failed'), 'error');
        } finally {
            btn.disabled = false;
            btn.textContent = '✅ Confirm Restock';
        }
    });

    window.editProduct = (id) => {
        const p = products.find(x => x.id === id);
        if (!p) return;
        const u = window.StockMeasurements?.normalizeUnit(p.unit, 'pcs') || 'pcs';
        document.getElementById('edit-product-id').value    = p.id;
        document.getElementById('edit-name').value          = p.productName || '';
        document.getElementById('edit-category').value      = p.categoryName || '';
        document.getElementById('edit-unit').value          = u;
        syncUnitLabels('edit', u);
        setEditImagePreview(p.imageUrl || '');
        document.getElementById('edit-unitPrice').value     = p.unitPrice;
        document.getElementById('edit-costPrice').value     = p.costPrice;
        document.getElementById('edit-reorderLevel').value  = p.reorderLevel;
        showModal('edit-product-modal');
    };

    window.deleteProduct = async (id) => {
        if (await showConfirm('Delete this product permanently?')) {
            try {
                await API.products.delete(id);
                showToast('Product deleted');
                await loadProducts();
            } catch (err) {
                showToast('Error: ' + err.message, 'error');
            }
        }
    };

    // ── Initial load ───────────────────────────────────────────────────────
    loadProducts();
});
