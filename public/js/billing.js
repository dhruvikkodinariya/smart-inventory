document.addEventListener('DOMContentLoaded', () => {
    setActiveNav('billing');
    const M = window.StockMeasurements;
    const user = JSON.parse(localStorage.getItem('stocksense_user') || '{}');
    const businessName = localStorage.getItem('stocksense_businessName') || 'StockSense Store';

    const productSel   = document.getElementById('bill-product');
    const qtyInput     = document.getElementById('bill-qty');
    const unitSel      = document.getElementById('bill-unit');
    const addBtn       = document.getElementById('btn-add-to-bill');
    const presetsEl    = document.getElementById('bill-presets');
    const cartListEl   = document.getElementById('bill-cart-list');
    const custNameEl   = document.getElementById('bill-customer-name');
    const custPhoneEl  = document.getElementById('bill-customer-phone');
    const payMethodEl  = document.getElementById('bill-payment-method');
    const discValEl    = document.getElementById('bill-discount-val');
    const discTypeEl   = document.getElementById('bill-discount-type');
    const taxPctEl     = document.getElementById('bill-tax-percent');
    const subtotalEl   = document.getElementById('bill-subtotal');
    const discAmtEl    = document.getElementById('bill-discount-amt');
    const taxAmtEl     = document.getElementById('bill-tax-amt');
    const grandEl      = document.getElementById('bill-grand-total');
    const genBtn       = document.getElementById('btn-generate-bill');
    const billsBody    = document.getElementById('bills-table-body');
    const refreshBtn   = document.getElementById('btn-refresh-bills');
    const printArea    = document.getElementById('invoice-print-area');

    let products = [];
    let cart = [];
    let bills = [];
    let activeInvoice = null;

    function baseUnitOf(p) {
        return M ? M.normalizeUnit(p?.unit, 'pcs') : (p?.unit || 'pcs');
    }

    function esc(s) {
        return M ? M.escHtml(s) : String(s || '');
    }

    function renderPresets(baseUnit) {
        if (!presetsEl || !M) return;
        const presets = M.getQuickPresets(baseUnit);
        if (!presets || presets.length === 0) {
            presetsEl.style.display = 'none';
            return;
        }
        presetsEl.style.display = 'flex';
        presetsEl.innerHTML = presets.map((pr) => `
            <button type="button" class="btn btn-outline bill-preset-btn" data-qty="${pr.qty}" data-unit="${pr.unit}"
                style="padding:0.25rem 0.6rem;font-size:0.75rem;border-radius:999px;">
                ${pr.label}
            </button>
        `).join('');
        presetsEl.querySelectorAll('.bill-preset-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                unitSel.value = btn.dataset.unit;
                qtyInput.value = btn.dataset.qty;
            });
        });
    }

    function updateTotals() {
        const subtotal = Math.round((cart.reduce((s, item) => s + item.lineTotal, 0) + Number.EPSILON) * 100) / 100;
        const rawDisc = Math.max(0, Number(discValEl?.value) || 0);
        const discType = discTypeEl?.value === 'percent' ? 'percent' : 'amount';
        const discAmt = discType === 'percent'
            ? Math.round((subtotal * Math.min(100, rawDisc) / 100 + Number.EPSILON) * 100) / 100
            : Math.round((Math.min(subtotal, rawDisc) + Number.EPSILON) * 100) / 100;
        const taxable = Math.max(0, subtotal - discAmt);
        const taxPct = Math.max(0, Number(taxPctEl?.value) || 0);
        const taxAmt = Math.round((taxable * taxPct / 100 + Number.EPSILON) * 100) / 100;
        const grand = Math.round((taxable + taxAmt + Number.EPSILON) * 100) / 100;

        if (subtotalEl) subtotalEl.textContent = formatCurrency(subtotal);
        if (discAmtEl) discAmtEl.textContent = `- ${formatCurrency(discAmt)}`;
        if (taxAmtEl) taxAmtEl.textContent = `+ ${formatCurrency(taxAmt)}`;
        if (grandEl) grandEl.textContent = formatCurrency(grand);
        if (genBtn) genBtn.disabled = cart.length === 0;
    }

    function renderCart() {
        if (!cartListEl) return;
        if (cart.length === 0) {
            cartListEl.innerHTML = '<div class="lookup-empty" style="padding:1.25rem;">Cart is empty. Add products above to start billing.</div>';
            updateTotals();
            return;
        }
        cartListEl.innerHTML = cart.map((item, idx) => `
            <div class="cart-item">
                ${M ? M.renderProductThumb(item.imageUrl, '📦', 36) : ''}
                <div class="cart-item-info">
                    <div class="cart-item-name">${esc(item.productName)}</div>
                    <div class="cart-item-meta">${item.quantitySold} ${esc(item.saleUnit)} (${item.baseQuantityDeducted} ${esc(item.baseUnit)} @ ${formatCurrency(item.unitPrice)}/${esc(item.baseUnit)})</div>
                </div>
                <div class="cart-item-right">
                    <span class="cart-item-total">${formatCurrency(item.lineTotal)}</span>
                    <button type="button" class="btn-icon text-danger" onclick="removeBillCartItem(${idx})" title="Remove">✕</button>
                </div>
            </div>
        `).join('');
        updateTotals();
    }

    window.removeBillCartItem = (idx) => {
        cart.splice(idx, 1);
        renderCart();
    };

    function addSelectedItemToCart() {
        const pid = productSel?.value;
        const p = products.find((x) => x.id === pid);
        if (!p) return showToast('Select a product first', 'warning');

        const qty = parseFloat(qtyInput?.value || '');
        if (!qty || qty <= 0 || !Number.isFinite(qty)) return showToast('Enter a valid quantity', 'warning');

        const baseUnit = baseUnitOf(p);
        const saleUnit = unitSel?.value || baseUnit;
        const baseDeducted = M ? M.convertMeasurement(qty, saleUnit, baseUnit) : qty;
        if (!baseDeducted || baseDeducted <= 0) return showToast('Invalid unit conversion', 'error');

        const alreadyInCart = cart
            .filter((c) => c.productId === p.id)
            .reduce((s, c) => s + c.baseQuantityDeducted, 0);

        if (alreadyInCart + baseDeducted > Number(p.currentStock || 0) + 1e-9) {
            return showToast(`Insufficient stock for ${p.productName}. Available: ${p.currentStock} ${baseUnit}`, 'warning');
        }

        const lineTotal = Math.round((baseDeducted * (p.unitPrice || 0) + Number.EPSILON) * 100) / 100;
        cart.push({
            productId: p.id,
            productName: p.productName || p.name || 'Product',
            imageUrl: p.imageUrl || '',
            quantitySold: M ? M.roundQty(qty, 3) : qty,
            saleUnit,
            baseQuantityDeducted: baseDeducted,
            baseUnit,
            unitPrice: p.unitPrice || 0,
            lineTotal,
        });

        qtyInput.value = '';
        renderCart();
    }

    productSel?.addEventListener('change', () => {
        const p = products.find((x) => x.id === productSel.value);
        if (!p) {
            if (presetsEl) presetsEl.style.display = 'none';
            return;
        }
        const baseUnit = baseUnitOf(p);
        const compat = M ? M.getCompatibleUnits(baseUnit) : [baseUnit];
        if (unitSel) {
            unitSel.innerHTML = compat.map((u) => `<option value="${u}" ${u === baseUnit ? 'selected' : ''}>${M?.UNIT_DEFS[u]?.label || u}</option>`).join('');
        }
        renderPresets(baseUnit);
    });

    addBtn?.addEventListener('click', addSelectedItemToCart);
    [discValEl, discTypeEl, taxPctEl].forEach((el) => el?.addEventListener('input', updateTotals));
    [discTypeEl, taxPctEl].forEach((el) => el?.addEventListener('change', updateTotals));

    genBtn?.addEventListener('click', async () => {
        if (cart.length === 0) return;
        genBtn.disabled = true;
        genBtn.textContent = 'Generating Bill...';
        try {
            const resp = await API.bills.create({
                items: cart.map((c) => ({
                    productId: c.productId,
                    quantitySold: c.quantitySold,
                    saleUnit: c.saleUnit,
                })),
                customerName: custNameEl?.value.trim() || 'Walk-in Customer',
                customerPhone: custPhoneEl?.value.trim() || '',
                paymentMethod: payMethodEl?.value || 'Cash',
                discountType: discTypeEl?.value || 'amount',
                discountValue: Number(discValEl?.value) || 0,
                taxPercent: Number(taxPctEl?.value) || 0,
            });
            showToast(`✅ Invoice ${resp.bill?.invoiceNumber || ''} generated!`);
            cart = [];
            if (custNameEl) custNameEl.value = '';
            if (custPhoneEl) custPhoneEl.value = '';
            if (discValEl) discValEl.value = '0';
            renderCart();
            await loadAll();
            if (resp.bill) openInvoiceModal(resp.bill);
        } catch (err) {
            showToast(err.message || 'Could not create bill', 'error');
        } finally {
            genBtn.textContent = '✅ Generate Bill & Deduct Stock';
            genBtn.disabled = cart.length === 0;
        }
    });

    function openInvoiceModal(bill) {
        activeInvoice = bill;
        if (!printArea) return;
        const dateStr = formatDate(bill.createdAt);
        const rowsHtml = (bill.items || []).map((it, idx) => `
            <tr>
                <td>${idx + 1}</td>
                <td><strong>${esc(it.productName)}</strong></td>
                <td>${it.quantitySold} ${esc(it.saleUnit)}</td>
                <td>₹${it.unitPrice}/${esc(it.baseUnit)}</td>
                <td style="text-align:right;font-weight:700;">₹${Number(it.lineTotal || 0).toLocaleString('en-IN')}</td>
            </tr>
        `).join('');

        printArea.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:12px;">
                <div>
                    <div style="font-size:1.25rem;font-weight:800;">${esc(businessName)}</div>
                    <div style="font-size:0.75rem;color:#475569;">Powered by StockSense Smart Inventory</div>
                </div>
                <div style="text-align:right;">
                    <div style="font-weight:700;color:#4f46e5;">${esc(bill.invoiceNumber)}</div>
                    <div style="font-size:0.75rem;color:#475569;">Date: ${esc(dateStr)}</div>
                </div>
            </div>
            <div style="display:flex;justify-content:space-between;margin-top:10px;font-size:0.82rem;color:#334155;">
                <div><strong>Customer:</strong> ${esc(bill.customerName || 'Walk-in')}${bill.customerPhone ? ` (${esc(bill.customerPhone)})` : ''}</div>
                <div><strong>Payment:</strong> ${esc(bill.paymentMethod || 'Cash')} · <strong>${esc((bill.status || 'paid').toUpperCase())}</strong></div>
            </div>
            <table>
                <thead><tr><th>#</th><th>Item</th><th>Qty</th><th>Rate</th><th style="text-align:right;">Amount</th></tr></thead>
                <tbody>${rowsHtml}</tbody>
            </table>
            <div style="border-top:1px dashed #cbd5e1;padding-top:10px;font-size:0.85rem;display:flex;flex-direction:column;gap:4px;align-items:flex-end;">
                <div>Subtotal: <strong>₹${Number(bill.subtotal || 0).toLocaleString('en-IN')}</strong></div>
                ${bill.discountAmount > 0 ? `<div>Discount: <strong>- ₹${Number(bill.discountAmount).toLocaleString('en-IN')}</strong></div>` : ''}
                ${bill.taxAmount > 0 ? `<div>Tax (${bill.taxPercent}%): <strong>+ ₹${Number(bill.taxAmount).toLocaleString('en-IN')}</strong></div>` : ''}
                <div style="font-size:1.1rem;font-weight:800;color:#059669;margin-top:4px;">Grand Total: ₹${Number(bill.grandTotal || 0).toLocaleString('en-IN')}</div>
            </div>
        `;
        showModal('invoice-modal');
    }

    window.viewInvoice = (id) => {
        const b = bills.find((x) => x.id === id);
        if (b) openInvoiceModal(b);
    };

    window.voidInvoice = async (id) => {
        if (!await showConfirm('Void this invoice and restore item stock back to inventory?')) return;
        try {
            await API.bills.voidBill(id);
            showToast('Invoice voided & stock restored.');
            await loadAll();
        } catch (err) {
            showToast(err.message || 'Could not void invoice', 'error');
        }
    };

    document.getElementById('btn-print-invoice')?.addEventListener('click', () => window.print());

    document.getElementById('btn-share-bill-whatsapp')?.addEventListener('click', () => {
        if (!activeInvoice) return;
        const lines = (activeInvoice.items || []).map((i) => `• ${i.productName}: ${i.quantitySold} ${i.saleUnit} = ₹${i.lineTotal}`).join('\n');
        const msg = `*${businessName}*\nInvoice: ${activeInvoice.invoiceNumber}\nCustomer: ${activeInvoice.customerName}\n\n${lines}\n\n*Grand Total: ₹${activeInvoice.grandTotal}*\nPayment: ${activeInvoice.paymentMethod}`;
        const phone = (activeInvoice.customerPhone || '').replace(/\D/g, '');
        const url = phone.length >= 10
            ? `https://wa.me/${phone.length === 10 ? '91' + phone : phone}?text=${encodeURIComponent(msg)}`
            : `https://wa.me/?text=${encodeURIComponent(msg)}`;
        window.open(url, '_blank', 'noopener,noreferrer');
    });

    async function loadAll() {
        try {
            const [prodRes, billRes] = await Promise.all([
                API.products.getAll(),
                API.bills.getAll(),
            ]);
            products = Array.isArray(prodRes) ? prodRes : [];
            bills = billRes.bills || [];

            if (productSel) {
                productSel.innerHTML = '<option value="">Select product...</option>' +
                    products.map((p) => {
                        const stock = p.currentStock ?? 0;
                        const u = baseUnitOf(p);
                        return `<option value="${p.id}" ${stock <= 0 ? 'disabled' : ''}>${esc(p.productName || p.name)} — ${stock <= 0 ? 'Out of Stock' : `${M ? M.roundQty(stock, 3) : stock} ${u} (₹${p.unitPrice}/${u})`}</option>`;
                    }).join('');
            }

            if (billsBody) {
                if (bills.length === 0) {
                    billsBody.innerHTML = '<tr><td colspan="6" class="text-center empty-state">No invoices generated yet.</td></tr>';
                } else {
                    billsBody.innerHTML = bills.map((b) => {
                        const statusCls = b.status === 'voided' ? 'badge-danger' : b.status === 'pending' ? 'badge-warning' : 'badge-success';
                        const voidBtn = user.role === 'Admin' && b.status !== 'voided'
                            ? `<button class="btn-icon text-danger" onclick="voidInvoice('${b.id}')" title="Void Bill">🗑️</button>`
                            : '';
                        return `
                        <tr>
                            <td><strong>${esc(b.invoiceNumber || b.id.slice(0, 8))}</strong><div style="font-size:0.72rem;color:var(--text-secondary);">${formatDate(b.createdAt)}</div></td>
                            <td>${esc(b.customerName || 'Walk-in')}<div style="font-size:0.72rem;color:var(--text-secondary);">${b.itemCount || (b.items?.length || 0)} item(s)</div></td>
                            <td>${esc(b.paymentMethod || 'Cash')}</td>
                            <td><strong style="color:#34d399;">${formatCurrency(b.grandTotal)}</strong></td>
                            <td><span class="badge ${statusCls}">${esc((b.status || 'paid').toUpperCase())}</span></td>
                            <td class="table-actions">
                                <button class="btn-icon text-info" onclick="viewInvoice('${b.id}')" title="View / Print">🧾</button>
                                ${voidBtn}
                            </td>
                        </tr>`;
                    }).join('');
                }
            }
        } catch (err) {
            showToast(err.message || 'Error loading billing data', 'error');
        }
    }

    refreshBtn?.addEventListener('click', loadAll);
    loadAll();
});
