const assert = require('assert');
const https = require('https');

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function httpsGet(url, agent) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { agent, timeout: 30000 }, (res) => {
      res.on('data', () => {});
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('timeout', () => {
      req.destroy(new Error('Request timeout (30s)'));
    });
    req.on('error', reject);
  });
}

async function checkSite(name, baseUrl, { hasHealthEndpoint = false } = {}) {
  console.log(`\n=== Checking ${name}: ${baseUrl} ===`);

  const home = await fetch(`${baseUrl}/`);
  assert.strictEqual(home.status, 200, `${name} GET / returned ${home.status}`);
  const homeHtml = await home.text();
  assert(homeHtml.includes('StockSense'), `${name} / missing StockSense`);

  const billing = await fetch(`${baseUrl}/billing.html`);
  assert.strictEqual(billing.status, 200, `${name} GET /billing.html returned ${billing.status}`);
  const billingHtml = await billing.text();
  assert(billingHtml.includes('btn-generate-bill'), `${name} /billing.html missing POS create button`);

  const css = await fetch(`${baseUrl}/css/main.css`);
  assert.strictEqual(css.status, 200, `${name} GET /css/main.css returned ${css.status}`);
  const cssTxt = await css.text();
  assert(cssTxt.includes('-webkit-backdrop-filter') && cssTxt.includes('100dvh'), `${name} main.css missing Safari fixes`);

  if (hasHealthEndpoint) {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(health.status, 200, `${name} /api/health returned ${health.status}`);
    const hJson = await health.json();
    assert.strictEqual(hJson.ok, true);
    console.log(`  PASS /api/health:`, JSON.stringify(hJson));
  }

  const unauthBills = await fetch(`${baseUrl}/api/bills`);
  assert.strictEqual(unauthBills.status, 401, `${name} GET /api/bills expected 401, got ${unauthBills.status}`);
  assert.strictEqual(unauthBills.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(unauthBills.headers.get('x-frame-options'), 'DENY');
  console.log(`  PASS GET /api/bills -> 401 + security headers verified`);

  const badReset = await fetch(`${baseUrl}/api/auth/forgot-password/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'bad', otp: '12', newPassword: '123' }),
  });
  assert.strictEqual(badReset.status, 400, `${name} POST /api/auth/forgot-password/reset expected 400, got ${badReset.status}`);
  console.log(`  PASS POST /api/auth/forgot-password/reset validation -> 400`);
}

async function liveBotBurst(name, url, count = 250) {
  const agent = new https.Agent({ keepAlive: true, maxSockets: 100 });
  const latencies = [];
  const statuses = {};
  const errors = [];
  const t0 = Date.now();
  await Promise.all(
    Array.from({ length: count }, async () => {
      const s = performance.now();
      try {
        const status = await httpsGet(url, agent);
        latencies.push(performance.now() - s);
        statuses[status] = (statuses[status] || 0) + 1;
      } catch (err) {
        latencies.push(performance.now() - s);
        errors.push(`${err.code || err.message}`);
      }
    })
  );
  agent.destroy();
  const wallMs = Date.now() - t0;
  latencies.sort((a, b) => a - b);
  console.log(
    `  ${name} (${count} concurrent requests -> ${url}): statuses=${JSON.stringify(statuses)} errors=${errors.length} wall=${wallMs}ms p50=${percentile(latencies, 50).toFixed(1)}ms p95=${percentile(latencies, 95).toFixed(1)}ms max=${latencies[latencies.length - 1].toFixed(1)}ms`
  );
  if (errors.length) console.log('    sample errors:', errors.slice(0, 5));
  return { count, ok200: statuses[200] || 0, errorCount: errors.length };
}

(async () => {
  const cfUrl = 'https://stocksense-smart-inventory.stocksense-dhruvik.workers.dev';
  const netlifyUrl = 'https://stocksense-smart-inventory.netlify.app';

  await checkSite('Cloudflare Workers', cfUrl, { hasHealthEndpoint: true });
  await checkSite('Netlify Production', netlifyUrl, { hasHealthEndpoint: false });

  console.log('\n=== Live Non-Destructive 250-Bot Edge Burst ===');
  const r1 = await liveBotBurst('CF Static /billing.html', `${cfUrl}/billing.html`, 250);
  const r2 = await liveBotBurst('CF Worker /api/health', `${cfUrl}/api/health`, 250);
  const r3 = await liveBotBurst('Netlify Static /billing.html', `${netlifyUrl}/billing.html`, 250);

  assert.strictEqual(r1.ok200, 250, 'CF Static did not return 250x200');
  assert.strictEqual(r2.ok200, 250, 'CF Worker /api/health did not return 250x200');
  assert.strictEqual(r3.ok200, 250, 'Netlify Static did not return 250x200');
  console.log('\nALL LIVE CHECKS PASSED');
})();
