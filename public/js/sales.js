document.addEventListener('DOMContentLoaded', () => {
    setActiveNav('sales');
    const M = window.StockMeasurements;
    const productSelect = document.getElementById('sale-product');
    const qtyInput      = document.getElementById('sale-qty');
    const unitSelect    = document.getElementById('sale-unit');
    const presetsEl     = document.getElementById('sale-quick-presets');
    const convHint      = document.getElementById('sale-conversion-hint');
    const previewBox    = document.getElementById('sale-product-preview');
    const previewThumb  = document.getElementById('sale-product-thumb');
    const previewTitle  = document.getElementById('sale-product-title');
    const previewRate   = document.getElementById('sale-product-rate');
    const stockDisplay  = document.getElementById('current-stock-display');
    const totalDisplay  = document.getElementById('sale-total');
    const form          = document.getElementById('sale-form');
    const recentTable   = document.getElementById('recent-sales-table');

    let products = [];
    let currentSelectedProduct = null;

    function getBaseUnit(p) {
        return M ? M.normalizeUnit(p?.unit, 'pcs') : (p?.unit || 'pcs');
    }

    function updateBillingPreview(alreadyClamped = false) {
        if (!currentSelectedProduct) {
            if (convHint) convHint.textContent = '';
            totalDisplay.textContent = '₹0';
            return;
        }
        const rawVal = parseFloat(qtyInput?.value || '');
        if (!rawVal || rawVal <= 0 || !Number.isFinite(rawVal)) {
            if (convHint) convHint.textContent = '';
            totalDisplay.textContent = '₹0';
            return;
        }

        const baseUnit = getBaseUnit(currentSelectedProduct);
        const saleUnit = unitSelect?.value || baseUnit;
        const baseQty = M ? M.convertMeasurement(rawVal, saleUnit, baseUnit) : rawVal;

        if (baseQty === null || baseQty <= 0) {
            if (convHint) convHint.textContent = 'Incompatible unit selected.';
            totalDisplay.textContent = '₹0';
            return;
        }

        const maxStock = Number(currentSelectedProduct.currentStock || 0);
        if (!alreadyClamped && baseQty > maxStock + 1e-9) {
            const maxInSaleUnit = M ? M.convertMeasurement(maxStock, baseUnit, saleUnit) : maxStock;
            if (maxInSaleUnit !== null && qtyInput) {
                qtyInput.value = Math.floor(maxInSaleUnit * 1000) / 1000;
            }
            showToast(`Cannot sell more than ${M ? M.roundQty(maxStock, 3) : maxStock} ${baseUnit}`, 'warning');
            return updateBillingPreview(true);
        }

        const billAmount = Math.round((baseQty * (currentSelectedProduct.unitPrice || 0) + Number.EPSILON) * 100) / 100;
        totalDisplay.textContent = formatCurrency(billAmount);
        if (convHint) {
            convHint.textContent = saleUnit !== baseUnit
                ? `⚖️ Billing ${rawVal} ${saleUnit} = ${baseQty} ${baseUnit} deducted (₹${currentSelectedProduct.unitPrice}/${baseUnit})`
                : `📦 Deducting ${baseQty} ${baseUnit} @ ₹${currentSelectedProduct.unitPrice}/${baseUnit}`;
        }
    }

    function renderQuickPresets(baseUnit) {
        if (!presetsEl || !M) return;
        const presets = M.getQuickPresets(baseUnit);
        if (!presets || presets.length === 0) {
            presetsEl.style.display = 'none';
            presetsEl.innerHTML = '';
            return;
        }
        presetsEl.style.display = 'flex';
        presetsEl.innerHTML = presets.map((pr) => `
            <button type="button" class="btn btn-outline sale-preset-btn" data-qty="${pr.qty}" data-unit="${pr.unit}"
                style="padding:0.28rem 0.65rem;font-size:0.76rem;border-radius:999px;">
                ${pr.label}
            </button>
        `).join('');

        presetsEl.querySelectorAll('.sale-preset-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (unitSelect) unitSelect.value = btn.dataset.unit;
                if (qtyInput) qtyInput.value = btn.dataset.qty;
                updateBillingPreview();
            });
        });
    }

    async function init() {
        try {
            products = await API.products.getAll();
            if (productSelect) {
                productSelect.innerHTML = '<option value="">Select a product to sell...</option>' + 
                    products.map(p => {
                        const stock = p.currentStock ?? 0;
                        const u = getBaseUnit(p);
                        const isOut = stock <= 0;
                        const label = M ? M.escHtml(p.productName || p.name || 'Unknown') : (p.productName || p.name || 'Unknown');
                        return `<option value="${p.id}" ${isOut ? 'disabled' : ''}>${label} — ${isOut ? '⛔ Out of Stock' : `Stock: ${M ? M.roundQty(stock, 3) : stock} ${u} (₹${p.unitPrice}/${u})`}</option>`;
                    }).join('');
            }
            loadRecentSales();
        } catch(e) {
            showToast('Error loading products', 'error');
        }
    }

    if (productSelect) {
        productSelect.addEventListener('change', (e) => {
            currentSelectedProduct = products.find(p => p.id === e.target.value);
            if (currentSelectedProduct) {
                const baseUnit = getBaseUnit(currentSelectedProduct);
                const stock = M ? M.roundQty(currentSelectedProduct.currentStock ?? 0, 3) : (currentSelectedProduct.currentStock ?? 0);
                stockDisplay.textContent = `${stock} ${baseUnit}`;

                if (previewBox) {
                    previewBox.style.display = 'flex';
                    if (previewThumb && M) previewThumb.innerHTML = M.renderProductThumb(currentSelectedProduct.imageUrl, '📦', 48);
                    if (previewTitle) previewTitle.textContent = currentSelectedProduct.productName || currentSelectedProduct.name || '';
                    if (previewRate) previewRate.textContent = `Rate: ${formatCurrency(currentSelectedProduct.unitPrice)} / ${baseUnit}`;
                }

                if (unitSelect) {
                    const compat = M ? M.getCompatibleUnits(baseUnit) : [baseUnit];
                    unitSelect.innerHTML = compat.map((u) => {
                        const label = M?.UNIT_DEFS[u]?.label || u;
                        return `<option value="${u}" ${u === baseUnit ? 'selected' : ''}>${label}</option>`;
                    }).join('');
                }
                renderQuickPresets(baseUnit);
                qtyInput.value = '';
                updateBillingPreview();
            } else {
                stockDisplay.textContent = '-';
                if (previewBox) previewBox.style.display = 'none';
                if (presetsEl) presetsEl.style.display = 'none';
                if (unitSelect) unitSelect.innerHTML = '<option value="pcs">pcs</option>';
                qtyInput.value = '';
                updateBillingPreview();
            }
        });
    }

    qtyInput?.addEventListener('input', () => updateBillingPreview(false));
    unitSelect?.addEventListener('change', () => updateBillingPreview(false));

    if (form) {
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!currentSelectedProduct) return showToast('Select a product', 'warning');
            
            const qty = parseFloat(qtyInput.value);
            if (!qty || qty <= 0 || !Number.isFinite(qty)) return showToast('Enter valid quantity', 'warning');
            const saleUnit = unitSelect?.value || getBaseUnit(currentSelectedProduct);

            const btn = form.querySelector('button[type="submit"]');
            btn.disabled = true;
            btn.textContent = 'Recording...';

            try {
                const resp = await API.sales.log({
                    productId: currentSelectedProduct.id,
                    quantitySold: qty,
                    saleUnit
                });
                showToast(`✅ Sale recorded! Remaining: ${resp.newStock} ${resp.baseUnit || ''}`);
                form.reset();
                stockDisplay.textContent = '-';
                totalDisplay.textContent = '₹0';
                if (convHint) convHint.textContent = '';
                if (previewBox) previewBox.style.display = 'none';
                if (presetsEl) presetsEl.style.display = 'none';
                currentSelectedProduct = null;
                init(); // reload products to update stock in dropdown
            } catch(err) {
                showToast(err.message || 'Failed to record sale', 'error');
            } finally {
                btn.disabled = false;
                btn.textContent = 'Record Sale';
            }
        });
    }

    async function loadRecentSales() {
        if (!recentTable) return;
        try {
            const sales = await API.sales.getAll(); // Assuming API returns recent first
            if (sales.length === 0) {
                recentTable.innerHTML = '<tr><td colspan="5" class="text-center empty-state">No recent sales.</td></tr>';
                return;
            }
            recentTable.innerHTML = sales.slice(0, 20).map(s => {
                const qty  = s.quantitySold ?? s.quantity ?? 0;
                const unit = s.saleUnit || s.baseUnit || 'pcs';
                const date = s.transactionDate || s.date;
                const by   = s.soldByName || s.loggedBy || 'System';
                const safeProd = M ? M.escHtml(s.productName || s.productId || 'Unknown Product') : (s.productName || 'Unknown Product');
                return `
                <tr>
                    <td>${safeProd}</td>
                    <td>${qty} ${unit}</td>
                    <td>${formatCurrency(s.totalAmount)}</td>
                    <td>${formatDate(date)}</td>
                    <td>${M ? M.escHtml(by) : by}</td>
                </tr>`;
            }).join('');
        } catch(err) {
            recentTable.innerHTML = '<tr><td colspan="5" class="text-center text-danger">Error loading sales data</td></tr>';
        }
    }

    init();
});
