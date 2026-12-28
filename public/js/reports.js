document.addEventListener('DOMContentLoaded', () => {
    setActiveNav('reports');

    const rangeSelect      = document.getElementById('range-select');
    const customInputs     = document.getElementById('custom-range-inputs');
    const dateFrom         = document.getElementById('date-from');
    const dateTo           = document.getElementById('date-to');
    const categorySelect   = document.getElementById('category-select');
    const btnGenerate      = document.getElementById('btn-generate');
    const btnExcel         = document.getElementById('btn-excel');
    const btnPdf           = document.getElementById('btn-pdf');
    const reportStats      = document.getElementById('report-stats');
    const exportRow        = document.getElementById('export-row');
    const reportBody       = document.getElementById('report-body');
    const reportEmpty      = document.getElementById('report-empty');
    const txnSearch        = document.getElementById('txn-search');

    // ── Default date range: start of month → today ─────────────────────────
    const today = new Date();
    dateTo.value = today.toISOString().slice(0, 10);
    const firstDay = new Date(today.getFullYear(), today.getMonth(), 1);
    dateFrom.value = firstDay.toISOString().slice(0, 10);

    // ── Show/hide custom range inputs ──────────────────────────────────────
    rangeSelect.addEventListener('change', () => {
        customInputs.style.display = rangeSelect.value === 'custom' ? 'flex' : 'none';
    });

    // ── Populate category dropdown ─────────────────────────────────────────
    const categories = [
        'Food & Beverage',
        'Pharmaceuticals & Healthcare',
        'Personal Care & Cosmetics'
    ];
    categories.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c; opt.textContent = c;
        categorySelect.appendChild(opt);
    });

    let reportData = null; // store last fetched data
    let trendChart = null;

    // ── Generate Report ────────────────────────────────────────────────────
    btnGenerate.addEventListener('click', generateReport);

    async function generateReport() {
        const range    = rangeSelect.value;
        const category = categorySelect.value;
        const params   = { range };
        if (range === 'custom') {
            if (!dateFrom.value || !dateTo.value) {
                showToast('Please select both From and To dates', 'warning'); return;
            }
            params.from = dateFrom.value;
            params.to   = dateTo.value;
        }
        if (category) params.category = category;

        btnGenerate.disabled = true;
        btnGenerate.innerHTML = '<span style="opacity:0.7">Loading…</span>';

        try {
            const data = await API.reports.sales(params);
            reportData = data;
            renderReport(data);
        } catch (err) {
            showToast('Error loading report: ' + (err.message || 'Unknown'), 'error');
        } finally {
            btnGenerate.disabled = false;
            btnGenerate.innerHTML = `
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="margin-right:4px"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>
                Generate Report`;
        }
    }

    // ── Render all report sections ─────────────────────────────────────────
    function renderReport(data) {
        const { sales, productSummary, totals, daily } = data;

        // Show / hide panels
        reportEmpty.style.display  = 'none';
        reportStats.style.display  = 'grid';
        exportRow.style.display    = 'flex';
        reportBody.style.display   = 'block';

        // ── Summary Stats ────────────────────────────────────────────────
        const avgOrder = totals.totalTransactions > 0
            ? totals.totalRevenue / totals.totalTransactions : 0;

        document.getElementById('rs-revenue').textContent      = formatCurrency(totals.totalRevenue);
        document.getElementById('rs-transactions').textContent = totals.totalTransactions.toLocaleString();
        document.getElementById('rs-units').textContent        = totals.totalUnitsSold.toLocaleString();
        document.getElementById('rs-avg').textContent          = formatCurrency(Math.round(avgOrder));
        document.getElementById('rs-top').textContent          = productSummary[0]?.productName || '—';

        // ── Daily Trend Chart ────────────────────────────────────────────
        if (trendChart) { trendChart.destroy(); trendChart = null; }
        if (daily.days.length > 0) {
            const labels = daily.days.map(d => {
                const dt = new Date(d);
                return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
            });
            trendChart = new ApexCharts(document.getElementById('report-trend-chart'), {
                series: [{ name: 'Revenue', data: daily.dailyRevenue }],
                chart: {
                    type: 'area', height: 200, background: 'transparent',
                    toolbar: { show: false }, sparkline: { enabled: false }
                },
                colors: ['#6366f1'],
                fill: { type: 'gradient', gradient: { shadeIntensity: 1, opacityFrom: 0.45, opacityTo: 0.02 } },
                stroke: { curve: 'smooth', width: 2.5 },
                xaxis: {
                    categories: labels,
                    labels: { style: { colors: '#64748b', fontSize: '0.72rem' } },
                    axisBorder: { show: false }, axisTicks: { show: false }
                },
                yaxis: {
                    labels: {
                        style: { colors: '#64748b', fontSize: '0.72rem' },
                        formatter: v => '₹' + (v >= 1000 ? (v/1000).toFixed(1)+'k' : v)
                    }
                },
                grid: { borderColor: 'rgba(255,255,255,0.05)', strokeDashArray: 4 },
                tooltip: {
                    theme: 'dark',
                    y: { formatter: v => formatCurrency(v) }
                },
                dataLabels: { enabled: false }
            });
            trendChart.render();
        } else {
            document.getElementById('report-trend-chart').innerHTML =
                '<p style="text-align:center;color:var(--text-secondary);padding:2rem">No data for chart</p>';
        }

        // ── Top Products ─────────────────────────────────────────────────
        const topList = document.getElementById('top-products-list');
        if (productSummary.length === 0) {
            topList.innerHTML = '<p style="color:var(--text-secondary);font-size:0.85rem;">No sales in this period.</p>';
        } else {
            const maxRev = productSummary[0].totalRevenue || 1;
            topList.innerHTML = productSummary.slice(0, 8).map((p, i) => {
                const pct = Math.round((p.totalRevenue / maxRev) * 100);
                const medals = ['🥇','🥈','🥉'];
                return `
                <div style="margin-bottom:0.85rem;">
                    <div style="display:flex;justify-content:space-between;font-size:0.82rem;margin-bottom:0.25rem;">
                        <span style="font-weight:600;color:var(--text-primary);">${medals[i] || ''}  ${escHtml(p.productName)}</span>
                        <span style="color:#34d399;font-weight:700;">${formatCurrency(Math.round(p.totalRevenue))}</span>
                    </div>
                    <div style="background:rgba(255,255,255,0.06);border-radius:99px;height:5px;">
                        <div style="width:${pct}%;background:linear-gradient(90deg,#6366f1,#8b5cf6);border-radius:99px;height:5px;transition:width 0.6s ease;"></div>
                    </div>
                    <div style="font-size:0.7rem;color:var(--text-secondary);margin-top:0.2rem;">${p.totalQty} units · ${p.transactions} transactions</div>
                </div>`;
            }).join('');
        }

        // ── Category Breakdown ───────────────────────────────────────────
        const catMap = {};
        productSummary.forEach(p => {
            const cat = p.categoryName || '—';
            if (!catMap[cat]) catMap[cat] = 0;
            catMap[cat] += p.totalRevenue;
        });
        const catList  = Object.entries(catMap).sort((a, b) => b[1] - a[1]);
        const totalRev = totals.totalRevenue || 1;
        const catEl = document.getElementById('category-breakdown-list');
        if (catList.length === 0) {
            catEl.innerHTML = '<p style="color:var(--text-secondary);font-size:0.85rem;">No data.</p>';
        } else {
            catEl.innerHTML = catList.map(([cat, rev]) => {
                const pct = Math.round((rev / totalRev) * 100);
                return `
                <div style="display:flex;align-items:center;gap:0.85rem;margin-bottom:0.7rem;">
                    <div style="min-width:80px;font-size:0.8rem;font-weight:600;color:var(--text-primary);">${escHtml(cat)}</div>
                    <div style="flex:1;background:rgba(255,255,255,0.06);border-radius:99px;height:7px;">
                        <div style="width:${pct}%;background:linear-gradient(90deg,#06b6d4,#3b82f6);border-radius:99px;height:7px;"></div>
                    </div>
                    <div style="font-size:0.78rem;font-weight:700;color:#60a5fa;min-width:60px;text-align:right;">${pct}%</div>
                </div>`;
            }).join('');
        }

        // ── Transactions Table ────────────────────────────────────────────
        renderTransactions(sales, '');

        txnSearch.addEventListener('input', () => {
            renderTransactions(sales, txnSearch.value);
        });
    }

    function renderTransactions(sales, searchTerm) {
        const tbody = document.getElementById('transactions-body');
        const q     = (searchTerm || '').toLowerCase();
        const rows  = q
            ? sales.filter(s => (s.productName || '').toLowerCase().includes(q))
            : sales;

        if (rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="8" class="text-center empty-state">No transactions found.</td></tr>`;
            return;
        }

        tbody.innerHTML = rows.map((s, i) => {
            const ts = s.transactionDate?._seconds
                ? new Date(s.transactionDate._seconds * 1000)
                : new Date();
            const dateStr = ts.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
            return `
            <tr>
                <td style="color:var(--text-secondary)">${i + 1}</td>
                <td><strong>${escHtml(s.productName || '—')}</strong></td>
                <td style="color:var(--text-secondary)">${escHtml(s.categoryName || '—')}</td>
                <td><strong>${s.quantitySold ?? 0} ${escHtml(s.saleUnit || s.baseUnit || '')}</strong></td>
                <td style="color:var(--text-secondary)">${formatCurrency(s.unitPrice)}</td>
                <td><strong style="color:#34d399">${formatCurrency(s.totalAmount)}</strong></td>
                <td style="color:var(--text-secondary)">${dateStr}</td>
                <td style="color:var(--text-secondary)">${escHtml(s.soldByName || 'System')}</td>
            </tr>`;
        }).join('');
    }

    // ── Excel Export ───────────────────────────────────────────────────────
    btnExcel.addEventListener('click', () => {
        if (!reportData) return;
        const { sales, totals, productSummary } = reportData;
        const rangeName = getRangeLabel();

        // Sheet 1: Summary
        const summaryData = [
            ['StockSense — Sales Report'],
            ['Period:', rangeName],
            ['Generated:', new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })],
            [],
            ['Total Revenue', totals.totalRevenue],
            ['Total Transactions', totals.totalTransactions],
            ['Total Units Sold', totals.totalUnitsSold],
            ['Avg. Order Value', totals.totalTransactions > 0 ? Math.round(totals.totalRevenue / totals.totalTransactions) : 0],
        ];

        // Sheet 2: All Transactions
        const txnHeaders = ['#', 'Product', 'Category', 'Qty Sold', 'Unit', 'Unit Price (₹)', 'Total (₹)', 'Date', 'Sold By'];
        const txnRows = sales.map((s, i) => {
            const ts = s.transactionDate?._seconds
                ? new Date(s.transactionDate._seconds * 1000) : new Date();
            return [
                i + 1,
                s.productName || '—',
                s.categoryName || '—',
                s.quantitySold ?? 0,
                s.saleUnit || s.baseUnit || 'pcs',
                s.unitPrice ?? 0,
                s.totalAmount ?? 0,
                ts.toLocaleDateString('en-GB'),
                s.soldByName || 'System'
            ];
        });

        // Sheet 3: Product Summary
        const prodHeaders = ['Product', 'Category', 'Units Sold', 'Revenue (₹)', 'Transactions'];
        const prodRows = productSummary.map(p => [
            p.productName, p.categoryName, p.totalQty,
            Math.round(p.totalRevenue), p.transactions
        ]);

        const wb = XLSX.utils.book_new();

        // Summary sheet
        const ws1 = XLSX.utils.aoa_to_sheet(summaryData);
        ws1['!cols'] = [{ wch: 22 }, { wch: 18 }];
        XLSX.utils.book_append_sheet(wb, ws1, 'Summary');

        // Transactions sheet
        const ws2 = XLSX.utils.aoa_to_sheet([txnHeaders, ...txnRows]);
        ws2['!cols'] = [{ wch: 4 }, { wch: 26 }, { wch: 16 }, { wch: 10 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 18 }];
        XLSX.utils.book_append_sheet(wb, ws2, 'Transactions');

        // Product Summary sheet
        const ws3 = XLSX.utils.aoa_to_sheet([prodHeaders, ...prodRows]);
        ws3['!cols'] = [{ wch: 26 }, { wch: 16 }, { wch: 12 }, { wch: 14 }, { wch: 14 }];
        XLSX.utils.book_append_sheet(wb, ws3, 'By Product');

        const fileName = `StockSense_Report_${rangeName.replace(/\s/g, '_')}_${new Date().toISOString().slice(0,10)}.xlsx`;
        XLSX.writeFile(wb, fileName);
        showToast('✅ Excel file downloaded!');
    });

    // ── Print / PDF ────────────────────────────────────────────────────────
    btnPdf.addEventListener('click', () => {
        window.print();
    });

    // ── Helper: readable range label ───────────────────────────────────────
    function getRangeLabel() {
        const r = rangeSelect.value;
        const labels = { today: 'Today', week: 'Last 7 Days', month: 'This Month', quarter: 'Last 3 Months', year: 'This Year' };
        if (r === 'custom') return `${dateFrom.value} to ${dateTo.value}`;
        return labels[r] || r;
    }

    function escHtml(str) {
        if (!str) return '';
        const d = document.createElement('div');
        d.textContent = str;
        return d.innerHTML;
    }

    // ── Auto-generate on load with default (This Month) ───────────────────
    generateReport();
});
