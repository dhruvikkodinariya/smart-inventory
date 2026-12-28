const http = require('http');
const { createInMemoryFirebase } = require('./mockFirebase');
const { hashPassword } = require('../server/utils/passwordCrypto');

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

(async () => {
  const TOTAL_BOTS = Number(process.env.BOT_COUNT || 280);
  const mockFb = createInMemoryFirebase();
  const pwHash = await hashPassword('LoadTestPass1');
  const adminToken = mockFb.seedUser({
    uid: 'load-admin',
    email: 'loadadmin@shop.test',
    name: 'Load Admin',
    role: 'Admin',
    businessId: 'biz-load',
    businessName: 'LoadMart',
    passwordHash: pwHash,
  });
  const managerToken = mockFb.seedUser({
    uid: 'load-mgr',
    email: 'loadmgr@shop.test',
    name: 'Load Manager',
    role: 'Manager',
    businessId: 'biz-load',
    businessName: 'LoadMart',
  });

  const fbAdminPath = require.resolve('../server/firebase-admin');
  require.cache[fbAdminPath] = {
    id: fbAdminPath,
    filename: fbAdminPath,
    loaded: true,
    exports: {
      admin: mockFb.admin,
      db: mockFb.db,
      FieldValue: mockFb.FieldValue,
      Timestamp: mockFb.Timestamp,
      auth: mockFb.auth,
    },
  };
  const emailSvcPath = require.resolve('../server/emailService');
  require.cache[emailSvcPath] = {
    id: emailSvcPath,
    filename: emailSvcPath,
    loaded: true,
    exports: {
      sendOtpEmail: async () => ({ usingReal: true }),
      sendResetOtpEmail: async () => ({ usingReal: true }),
      sendAlertDigestEmail: async () => ({ usingReal: true }),
    },
  };

  const app = require('../server/index');
  const server = http.createServer(app);
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', 1024, resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  // Seed 5 products (including high-stock Sugar & Rice so 280 concurrent bots can create bills cleanly)
  const productIds = [];
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        name: `Bulk Item ${i + 1}`,
        categoryName: i % 2 === 0 ? 'Food & Beverage' : 'Personal Care & Cosmetics',
        unit: i === 0 ? 'kg' : 'pcs',
        unitPrice: 50 + i * 10,
        costPrice: 30 + i * 5,
        initialStock: 10000,
        reorderLevel: 50,
      }),
    });
    const d = await r.json();
    productIds.push(d.productId);
  }

  console.log(`\nLaunching ${TOTAL_BOTS} concurrent bots simultaneously against ${baseUrl}...`);
  const latencies = [];
  const statusCounts = {};
  const errors = [];
  const tStart = Date.now();

  // Each bot represents an active terminal/session performing a realistic 4-step workflow concurrently:
  // 1. Static /billing.html check  2. Analytics overview (cached)  3. Inventory read  4. POS Bill POST (500 g Sugar)
  // Tiny 0-120ms connection stagger avoids Windows desktop 127.0.0.1 loopback ~200 SYN backlog limit while keeping all 280+ bots in-flight concurrently.
  await Promise.all(
    Array.from({ length: TOTAL_BOTS }, async (_, botIdx) => {
      await new Promise((r) => setTimeout(r, Math.floor((botIdx % 60) * 2)));
      const botIp = `10.${Math.floor(botIdx / 250)}.${(botIdx % 250) + 1}.1`;
      const ops = [
        () => fetch(`${baseUrl}/billing.html`, { headers: { 'X-Forwarded-For': botIp } }),
        () => fetch(`${baseUrl}/api/analytics/overview`, { headers: { Authorization: `Bearer ${managerToken}`, 'X-Forwarded-For': botIp } }),
        () => fetch(`${baseUrl}/api/inventory`, { headers: { Authorization: `Bearer ${managerToken}`, 'X-Forwarded-For': botIp } }),
        () =>
          fetch(`${baseUrl}/api/bills`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${managerToken}`,
              'X-Forwarded-For': botIp,
            },
            body: JSON.stringify({
              customerName: `Bot Customer ${botIdx + 1}`,
              paymentMethod: ['Cash', 'UPI', 'Card', 'Credit'][botIdx % 4],
              discountType: 'percent',
              discountValue: 5,
              taxPercent: 18,
              items: [{ productId: productIds[0], quantitySold: 500, saleUnit: 'g' }],
            }),
          }),
      ];

      for (const op of ops) {
        const opStart = performance.now();
        try {
          const res = await op();
          await res.arrayBuffer();
          latencies.push(performance.now() - opStart);
          statusCounts[res.status] = (statusCounts[res.status] || 0) + 1;
        } catch (err) {
          latencies.push(performance.now() - opStart);
          errors.push(`${err.message}${err.cause ? ' [' + (err.cause.code || err.cause.message) + ']' : ''}`);
        }
      }
    })
  );

  const totalMs = Date.now() - tStart;
  latencies.sort((a, b) => a - b);

  // Verify stock integrity after 280 concurrent 0.5kg deductions (expected: 10000 - 280 * 0.5 = 9860 kg)
  const finalSugarStock = mockFb.store.get(`businesses/biz-load/inventory/${productIds[0]}`).currentStock;

  // Test single-IP abuse limiter works as designed (> 180 rapid hits from same IP triggers 429)
  let singleIp429Count = 0;
  await Promise.all(
    Array.from({ length: 200 }, async () => {
      try {
        const r = await fetch(`${baseUrl}/api/inventory`, {
          headers: { Authorization: `Bearer ${managerToken}`, 'X-Forwarded-For': '198.51.100.77' },
        });
        await r.arrayBuffer();
        if (r.status === 429) singleIp429Count += 1;
      } catch (_) {}
    })
  );

  // Also stress-test Cloudflare Edge handleApiRequest with 300 simultaneous unthrottled requests
  const { handleApiRequest } = await import('../cloudflare/apiRouter.js');
  const mockEnv = { FIREBASE_PROJECT_ID: 'stocksense-be728', SMTP_FROM_NAME: 'StockSense' };
  const mockCtx = { waitUntil: (p) => Promise.resolve(p).catch(() => {}) };
  const edgeStatuses = {};
  const tEdgeStart = Date.now();
  await Promise.all(
    Array.from({ length: 300 }, async (_, idx) => {
      const r = await handleApiRequest(
        new Request('https://edge.local/api/health', {
          headers: { 'cf-connecting-ip': `172.16.${Math.floor(idx / 250)}.${(idx % 250) + 1}` },
        }),
        mockEnv,
        mockCtx
      );
      edgeStatuses[r.status] = (edgeStatuses[r.status] || 0) + 1;
    })
  );
  const edgeMs = Date.now() - tEdgeStart;

  server.close();

  const totalRequests = latencies.length;
  const rps = ((totalRequests / totalMs) * 1000).toFixed(1);
  console.log('=== CONCURRENT BOT LOAD & RELIABILITY RESULTS ===');
  console.log(`Bots: ${TOTAL_BOTS} | Total Requests: ${totalRequests} | Wall Time: ${totalMs} ms | Throughput: ${rps} req/s`);
  console.log(`Status Breakdown: ${JSON.stringify(statusCounts)}`);
  console.log(`Network Errors: ${errors.length}`, errors.slice(0, 5));
  console.log(
    `Latency (ms): min=${latencies[0].toFixed(1)} p50=${percentile(latencies, 50).toFixed(1)} p95=${percentile(latencies, 95).toFixed(1)} p99=${percentile(latencies, 99).toFixed(1)} max=${latencies[latencies.length - 1].toFixed(1)}`
  );
  console.log(`Stock Integrity Check (10000 kg - ${TOTAL_BOTS} x 500g = ${10000 - TOTAL_BOTS * 0.5} kg): actual=${finalSugarStock} kg`);
  console.log(`Rate Limiter Guard Check (200 reqs from 1 IP -> 429 count): ${singleIp429Count}`);
  console.log(`Cloudflare Edge Router (300 simultaneous bots): ${JSON.stringify(edgeStatuses)} in ${edgeMs} ms`);

  const server5xx = Object.entries(statusCounts)
    .filter(([code]) => Number(code) >= 500)
    .reduce((acc, [, count]) => acc + count, 0);

  if (errors.length > 0 || server5xx > 0 || finalSugarStock !== 10000 - TOTAL_BOTS * 0.5 || singleIp429Count === 0 || (edgeStatuses[200] || 0) !== 300) {
    process.exit(1);
  }
})();
