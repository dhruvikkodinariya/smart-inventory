const _ssCharts = {};
function renderManagedChart(selector, options) {
    const el = document.querySelector(selector);
    if (!el || typeof ApexCharts === 'undefined') return;
    if (_ssCharts[selector]) {
        try { _ssCharts[selector].destroy(); } catch (_) {}
    }
    const inst = new ApexCharts(el, options);
    _ssCharts[selector] = inst;
    inst.render();
}

window.initDeadStockChart = function(data) {
    if(typeof ApexCharts === 'undefined' || !document.getElementById('dead-stock-chart') || !Array.isArray(data) || data.length === 0) return;
    
    const options = {
        series: [{
            name: 'Capital Locked (₹)',
            data: data.map(d => Number(d?.capitalLocked) || 0)
        }],
        chart: {
            type: 'bar',
            height: 300,
            background: 'transparent',
            toolbar: { show: false },
            redrawOnParentResize: true,
            animations: { enabled: true, speed: 450 }
        },
        theme: { mode: 'dark' },
        plotOptions: {
            bar: {
                borderRadius: 4,
                horizontal: true,
                barHeight: '60%',
            }
        },
        colors: ['#ef4444'],
        dataLabels: {
            enabled: true,
            formatter: function (val) {
                return '₹' + val.toLocaleString('en-IN');
            },
            style: { colors: ['#fff'] }
        },
        xaxis: {
            categories: data.map(d => d.productName),
            labels: { style: { colors: '#94a3b8' } },
            axisBorder: { show: false },
            axisTicks: { show: false }
        },
        yaxis: {
            labels: { style: { colors: '#f1f5f9' } }
        },
        grid: {
            borderColor: 'rgba(255,255,255,0.05)',
            xaxis: { lines: { show: true } },
            yaxis: { lines: { show: false } }
        },
        tooltip: {
            theme: 'dark',
            y: { formatter: function (val) { return '₹' + val.toLocaleString('en-IN') } }
        },
        responsive: [{
            breakpoint: 600,
            options: {
                chart: { height: 260 },
                dataLabels: { style: { fontSize: '10px' } },
                xaxis: { labels: { style: { fontSize: '10px' } } },
                yaxis: { labels: { style: { fontSize: '10px' }, maxWidth: 90 } }
            }
        }]
    };
    renderManagedChart("#dead-stock-chart", options);
}

window.initSalesTrendChart = function(data) {
    if(typeof ApexCharts === 'undefined' || !document.getElementById('sales-trend-chart') || !data || !Array.isArray(data.months)) return;

    const options = {
        series: [{
            name: 'Total Sales',
            data: (data.totals || []).map(v => Number(v) || 0)
        }],
        chart: {
            type: 'area',
            height: 350,
            background: 'transparent',
            toolbar: { show: false },
            redrawOnParentResize: true,
            animations: { enabled: true, speed: 450 }
        },
        theme: { mode: 'dark' },
        colors: ['#6366f1'],
        fill: {
            type: 'gradient',
            gradient: {
                shadeIntensity: 1,
                opacityFrom: 0.7,
                opacityTo: 0.1,
                stops: [0, 90, 100]
            }
        },
        dataLabels: { enabled: false },
        stroke: { curve: 'smooth', width: 3 },
        xaxis: {
            categories: data.months,
            labels: { style: { colors: '#94a3b8' } },
            axisBorder: { show: false },
            axisTicks: { show: false }
        },
        yaxis: {
            labels: { 
                style: { colors: '#94a3b8' },
                formatter: (value) => '₹' + value.toLocaleString('en-IN')
            }
        },
        grid: { borderColor: 'rgba(255,255,255,0.05)' },
        tooltip: {
            theme: 'dark',
            y: { formatter: (value) => '₹' + value.toLocaleString('en-IN') }
        },
        responsive: [{
            breakpoint: 600,
            options: {
                chart: { height: 260 },
                xaxis: { labels: { rotate: -45, style: { fontSize: '10px' } } },
                yaxis: {
                    labels: {
                        formatter: (val) => '₹' + (val >= 1000 ? (val/1000).toFixed(0) + 'k' : val),
                        style: { fontSize: '10px' }
                    }
                }
            }
        }]
    };
    renderManagedChart("#sales-trend-chart", options);
}

window.initCategoryChart = function(data) {
    if(typeof ApexCharts === 'undefined' || !document.getElementById('category-chart') || !data || !Array.isArray(data.categories) || data.categories.length === 0) return;

    const isMobile = window.innerWidth < 640;

    const options = {
        series: (data.values || []).map(v => Number(v) || 0),
        labels: data.categories,
        chart: {
            type: 'donut',
            height: isMobile ? 320 : 300,
            background: 'transparent',
            redrawOnParentResize: true,
            animations: { enabled: true, speed: 450 }
        },
        theme: { mode: 'dark' },
        colors: ['#6366f1','#10b981','#f59e0b','#ef4444','#3b82f6','#8b5cf6'],
        stroke: { show: true, colors: ['#0a0e1a'], width: 2 },
        dataLabels: { enabled: false },
        legend: {
            position: isMobile ? 'bottom' : 'right',
            labels: { colors: '#f1f5f9' }
        },
        tooltip: {
            theme: 'dark',
            y: { formatter: (val) => val + ' items' }
        },
        responsive: [{
            breakpoint: 640,
            options: {
                chart: { height: 310 },
                legend: { position: 'bottom' }
            }
        }]
    };
    renderManagedChart("#category-chart", options);
}
