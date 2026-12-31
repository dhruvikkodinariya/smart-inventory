const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');

const results = {
  passed: 0,
  failed: 0,
  sections: [],
};

async function test(section, name, fn) {
  try {
    await fn();
    results.passed += 1;
    console.log(`  PASS [${section}] ${name}`);
  } catch (err) {
    results.failed += 1;
    console.error(`  FAIL [${section}] ${name}: ${err.message}`);
    if (err.stack) console.error(err.stack.split('\n').slice(0, 4).join('\n'));
  }
}

async function reqJson(baseUrl, method, urlPath, { token, body, ip } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (ip) headers['X-Forwarded-For'] = ip;
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const resp = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
  const text = await resp.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: resp.status, headers: resp.headers, data: json };
}

(async () => {
  console.log('=== 1. UNIT TESTS ===');
  const { calculateBillTotals, generateInvoiceNumber } = require('../server/utils/billingCalc');
  const { convertMeasurement, normalizeUnit } = require('../server/utils/measurements');
  const { sanitizeText, assertValidDocId, parseNumber, sanitizeImageUrl } = require('../server/utils/validators');
  const { hashPassword, verifyPassword, sanitizeUserForClient } = require('../server/utils/passwordCrypto');
  const { getCached, setCached, invalidateBusinessCache } = require('../server/utils/bizCache');
  const edgeCrypto = await import('../cloudflare/passwordEdge.js');

  await test('Unit', 'billingCalc calculates flat & percent discount + GST accurately', () => {
    const pct = calculateBillTotals({ lineTotals: [30, 25], discountType: 'percent', discountValue: 10, taxPercent: 18 });
    assert.strictEqual(pct.subtotal, 55);
    assert.strictEqual(pct.discountAmount, 5.5);
    assert.strictEqual(pct.taxAmount, 8.91);
    assert.strictEqual(pct.grandTotal, 58.41);

    const flatClamp = calculateBillTotals({ lineTotals: [40], discountType: 'amount', discountValue: 100, taxPercent: 18 });
    assert.strictEqual(flatClamp.discountAmount, 40);
    assert.strictEqual(flatClamp.taxAmount, 0);
    assert.strictEqual(flatClamp.grandTotal, 0);

    const inv = generateInvoiceNumber(new Date('2026-12-28T00:00:00Z'));
    assert.match(inv, /^INV-20261228-[A-Z0-9]{4}$/);
  });

  await test('Unit', 'measurements converts compatible units and rejects incompatible ones', () => {
    assert.strictEqual(convertMeasurement(500, 'g', 'kg'), 0.5);
    assert.strictEqual(convertMeasurement(2000, 'ml', 'L'), 2);
    assert.strictEqual(convertMeasurement(2, 'dozen', 'pcs'), 24);
    assert.strictEqual(normalizeUnit('KG'), 'kg');
    assert.throws(() => convertMeasurement(1, 'L', 'kg'), /Cannot bill in "L"/);
  });

  await test('Unit', 'validators neutralize XSS, invalid IDs, bad numbers, and unsafe image URLs', () => {
    assert.strictEqual(sanitizeText('<script>alert(1)</script>Sugar', 'Product'), 'scriptalert(1)/scriptSugar');
    assert.throws(() => assertValidDocId('../secret', 'id'), /Invalid id/);
    assert.throws(() => parseNumber(-5, 'Stock', { min: 0 }), /between 0 and/);
    assert.strictEqual(sanitizeImageUrl('https://example.com/sugar.png'), 'https://example.com/sugar.png');
    assert.throws(() => sanitizeImageUrl('javascript:alert(1)'), /must be an HTTPS image URL/);
  });

  await test('Unit', 'PBKDF2-SHA256 Node <-> Cloudflare Edge cross-runtime parity', async () => {
    const nodeHash = await hashPassword('StrongPass!2026');
    assert.strictEqual(await verifyPassword('StrongPass!2026', nodeHash), true);
    assert.strictEqual(await verifyPassword('WrongPass', nodeHash), false);
    assert.strictEqual(await edgeCrypto.verifyPassword('StrongPass!2026', nodeHash), true);

    const edgeHash = await edgeCrypto.hashPassword('EdgeSecret!99');
    assert.strictEqual(await verifyPassword('EdgeSecret!99', edgeHash), true);
    assert.strictEqual('passwordHash' in sanitizeUserForClient({ uid: '1', passwordHash: nodeHash }), false);
  });

  await test('Unit', 'bizCache caches per-business and invalidates cleanly', () => {
    setCached('bizA', 'inv', [1, 2], 5000);
    setCached('bizB', 'inv', [9], 5000);
    assert.deepStrictEqual(getCached('bizA', 'inv'), [1, 2]);
    invalidateBusinessCache('bizA');
    assert.strictEqual(getCached('bizA', 'inv'), undefined);
    assert.deepStrictEqual(getCached('bizB', 'inv'), [9]);
  });

  console.log('\n=== 2. SAFARI UI & PWA STATIC AUDIT ===');
  await test('Safari/UI', 'CSS includes -webkit-backdrop-filter, dvh, touch scroll, mobile blur guard, dark inputs', () => {
    const css = fs.readFileSync(path.join(ROOT, 'public/css/main.css'), 'utf8');
    const uiJs = fs.readFileSync(path.join(ROOT, 'public/js/ui.js'), 'utf8');
    const indexHtml = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
    assert(css.includes('-webkit-backdrop-filter'), 'Missing -webkit-backdrop-filter in main.css');
    assert(css.includes('100dvh'), 'Missing 100dvh in main.css');
    assert(css.includes('-webkit-overflow-scrolling: touch'), 'Missing touch momentum scroll');
    assert(css.includes('-webkit-appearance: none'), 'Missing -webkit-appearance: none for Safari inputs');
    assert(css.includes('color-scheme: dark'), 'Missing dark color-scheme');
    assert(css.includes('backdrop-filter: none'), 'Missing mobile backdrop-filter disable for iOS Safari 60fps');
    assert(uiJs.includes('-webkit-backdrop-filter'), 'Missing -webkit-backdrop-filter in ui.js');
    assert(indexHtml.includes('min-height: 100dvh'), 'Missing min-height: 100dvh in index.html');
  });

  await test('PWA/Routes', 'billing.html, billing.js, and Service Worker precache are wired', () => {
    const sw = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
    const billingHtml = fs.readFileSync(path.join(ROOT, 'public/billing.html'), 'utf8');
    const billingJs = fs.readFileSync(path.join(ROOT, 'public/js/billing.js'), 'utf8');
    assert(sw.includes('/billing.html') && sw.includes('/js/billing.js') && sw.includes('/js/i18n.js'), 'sw.js missing billing or i18n assets');
    assert(billingHtml.includes('id="btn-generate-bill"') && billingHtml.includes('@media print'), 'billing.html missing POS print/create DOM');
    assert(billingHtml.includes('body > :not(#invoice-modal)') && billingHtml.includes('max-height: none !important'), 'billing.html missing single-page print rule');
    assert(billingJs.includes('API.bills.create') && billingJs.includes('API.bills.voidBill'), 'billing.js missing bill API wiring');
  });

  await test('i18n', 'English, Hindi (हिन्दी), and Gujarati (ગુજરાતી) translations & page wiring work', () => {
    const i18n = require('../public/js/i18n');
    assert.strictEqual(i18n.t('  Dashboard  ', 'hi'), '  डैशबोर्ड  ');
    assert.strictEqual(i18n.t('  Dashboard  ', 'gu'), '  ડેશબોર્ડ  ');
    assert.strictEqual(i18n.t('Grand Total: ₹500', 'hi'), 'कुल देय राशि: ₹500');
    assert.strictEqual(i18n.t('Grand Total: ₹500', 'gu'), 'કુલ બિલ રકમ: ₹500');
    assert.strictEqual(i18n.t('Billing & Invoices', 'en'), 'Billing & Invoices');
    for (const pg of ['index.html', 'home.html', 'dashboard.html', 'inventory.html', 'sales.html', 'billing.html', 'analytics.html', 'reports.html', 'notices.html']) {
      const html = fs.readFileSync(path.join(ROOT, 'public', pg), 'utf8');
      assert(html.includes('js/i18n.js'), `${pg} missing js/i18n.js include`);
    }
  });

  console.log('\n=== 3. EXPRESS MODULE, INTEGRATION & SECURITY TESTS ===');
  const { createInMemoryFirebase } = require('./mockFirebase');
  const mockFb = createInMemoryFirebase();
  const initialHash = await hashPassword('AdminPass123');
  const adminToken = mockFb.seedUser({
    uid: 'admin-1',
    email: 'admin@shop.test',
    name: 'Admin User',
    role: 'Admin',
    businessId: 'biz-1',
    businessName: 'Patel Mart',
    passwordHash: initialHash,
  });
  const managerToken = mockFb.seedUser({
    uid: 'mgr-1',
    email: 'mgr@shop.test',
    name: 'Manager User',
    role: 'Manager',
    businessId: 'biz-1',
    businessName: 'Patel Mart',
  });
  const staffToken = mockFb.seedUser({
    uid: 'staff-1',
    email: 'staff@shop.test',
    name: 'Staff User',
    role: 'Staff',
    businessId: 'biz-1',
    businessName: 'Patel Mart',
  });
  const otherBizToken = mockFb.seedUser({
    uid: 'admin-2',
    email: 'other@shop.test',
    name: 'Other Admin',
    role: 'Admin',
    businessId: 'biz-2',
    businessName: 'Other Store',
  });

  const sentEmails = [];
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
      sendOtpEmail: async (to, otp, name) => {
        sentEmails.push({ type: 'otp', to, otp, name });
        return { usingReal: true, previewUrl: null, smtpError: null };
      },
      sendResetOtpEmail: async (to, otp, name) => {
        sentEmails.push({ type: 'reset', to, otp, name });
        return { usingReal: true, previewUrl: null, smtpError: null };
      },
      sendStockAlertEmail: async () => ({ usingReal: true }),
      isSmtpConfigured: () => true,
    },
  };

  const app = require('../server/index');
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await test('Security', 'Unauthenticated requests blocked with 401 & security headers present', async () => {
      const r1 = await reqJson(baseUrl, 'GET', '/api/products');
      const r2 = await reqJson(baseUrl, 'GET', '/api/bills');
      const r3 = await reqJson(baseUrl, 'GET', '/api/analytics/overview');
      assert.strictEqual(r1.status, 401);
      assert.strictEqual(r2.status, 401);
      assert.strictEqual(r3.status, 401);
      assert.strictEqual(r1.headers.get('x-content-type-options'), 'nosniff');
      assert.strictEqual(r1.headers.get('x-frame-options'), 'DENY');
    });

    await test('Module:Auth', 'Forgot Password OTP -> Reset writes new PBKDF2 hash verified by crypto', async () => {
      const s = await reqJson(baseUrl, 'POST', '/api/auth/forgot-password/send-otp', {
        body: { email: 'admin@shop.test' },
      });
      assert.strictEqual(s.status, 200);
      const otpRec = mockFb.store.get('otpStore/reset:admin@shop.test');
      assert(otpRec && otpRec.otp, 'Reset OTP not stored');

      const bad = await reqJson(baseUrl, 'POST', '/api/auth/forgot-password/reset', {
        body: { email: 'admin@shop.test', otp: '000000', newPassword: 'NewPassword99' },
      });
      assert.strictEqual(bad.status, 400);

      const ok = await reqJson(baseUrl, 'POST', '/api/auth/forgot-password/reset', {
        body: { email: 'admin@shop.test', otp: otpRec.otp, newPassword: 'NewPassword99' },
      });
      assert.strictEqual(ok.status, 200);
      const updatedUser = mockFb.store.get('users/admin-1');
      assert.strictEqual(await verifyPassword('NewPassword99', updatedUser.passwordHash), true);
    });

    let sugarId = null;
    let syrupId = null;

    await test('Module:Products+Inventory', 'Create products with units & pictures; RBAC blocks Staff create', async () => {
      const staffTry = await reqJson(baseUrl, 'POST', '/api/products', {
        token: staffToken,
        body: { name: 'Blocked', categoryName: 'Food & Beverage', unitPrice: 10, costPrice: 5, reorderLevel: 2, initialStock: 5 },
      });
      assert.strictEqual(staffTry.status, 403);

      const p1 = await reqJson(baseUrl, 'POST', '/api/products', {
        token: adminToken,
        body: {
          name: 'Sugar <b>Bag</b>',
          categoryName: 'Food & Beverage',
          unit: 'kg',
          unitPrice: 60,
          costPrice: 45,
          initialStock: 20,
          reorderLevel: 5,
          imageUrl: 'https://example.com/sugar.jpg',
          expiryDate: new Date(Date.now() + 5 * 86400000).toISOString(),
        },
      });
      assert.strictEqual(p1.status, 200);
      sugarId = p1.data.productId;
      assert.strictEqual(mockFb.store.get(`businesses/biz-1/products/${sugarId}`).name, 'Sugar bBag/b');

      const p2 = await reqJson(baseUrl, 'POST', '/api/products', {
        token: adminToken,
        body: {
          name: 'Cough Syrup',
          categoryName: 'Pharmaceuticals & Healthcare',
          unit: 'L',
          unitPrice: 100,
          costPrice: 60,
          initialStock: 10,
          reorderLevel: 2,
          expiryDate: new Date(Date.now() + 20 * 86400000).toISOString(),
        },
      });
      assert.strictEqual(p2.status, 200);
      syrupId = p2.data.productId;
    });

    await test('Module:Sales', 'Log Sale deducts 500 g from 20 kg Sugar -> 19.5 kg', async () => {
      const s = await reqJson(baseUrl, 'POST', '/api/sales', {
        token: managerToken,
        body: { productId: sugarId, quantitySold: 500, saleUnit: 'g' },
      });
      assert.strictEqual(s.status, 200);
      assert.strictEqual(s.data.newStock, 19.5);
      assert.strictEqual(s.data.totalAmount, 30);
    });

    let billId = null;

    await test('Module:Billing', 'Create multi-item bill (500g Sugar + 250ml Syrup, 10% disc, 18% GST)', async () => {
      const b = await reqJson(baseUrl, 'POST', '/api/bills', {
        token: managerToken,
        body: {
          customerName: 'Rohan Patel',
          customerPhone: '7567454695',
          paymentMethod: 'UPI',
          discountType: 'percent',
          discountValue: 10,
          taxPercent: 18,
          items: [
            { productId: sugarId, quantitySold: 500, saleUnit: 'g' },
            { productId: syrupId, quantitySold: 250, saleUnit: 'ml' },
          ],
        },
      });
      assert.strictEqual(b.status, 200);
      const bill = b.data.bill;
      billId = bill.id;
      assert.strictEqual(bill.subtotal, 55);
      assert.strictEqual(bill.discountAmount, 5.5);
      assert.strictEqual(bill.taxAmount, 8.91);
      assert.strictEqual(bill.grandTotal, 58.41);

      const invRes = await reqJson(baseUrl, 'GET', '/api/inventory', { token: adminToken });
      const sugarInv = invRes.data.find((x) => x.id === sugarId);
      const syrupInv = invRes.data.find((x) => x.id === syrupId);
      assert.strictEqual(sugarInv.currentStock, 19);
      assert.strictEqual(syrupInv.currentStock, 9.75);
    });

    await test('Module:BillingGuards', 'Rejects over-stock bill atomically & blocks incompatible units & multi-tenant leak', async () => {
      const over = await reqJson(baseUrl, 'POST', '/api/bills', {
        token: managerToken,
        body: { items: [{ productId: sugarId, quantitySold: 50, saleUnit: 'kg' }] },
      });
      assert.strictEqual(over.status, 400);
      assert.strictEqual(mockFb.store.get(`businesses/biz-1/inventory/${sugarId}`).currentStock, 19);

      const incompat = await reqJson(baseUrl, 'POST', '/api/bills', {
        token: managerToken,
        body: { items: [{ productId: sugarId, quantitySold: 100, saleUnit: 'ml' }] },
      });
      assert.strictEqual(incompat.status, 400);

      const crossBiz = await reqJson(baseUrl, 'GET', `/api/bills/${billId}`, { token: otherBizToken });
      assert.strictEqual(crossBiz.status, 404);
    });

    await test('Module:AnalyticsOverview', 'Single-pass /api/analytics/overview returns KPIs, trend, categories & expiringSoon', async () => {
      const ov = await reqJson(baseUrl, 'GET', '/api/analytics/overview', { token: adminToken });
      assert.strictEqual(ov.status, 200);
      assert.strictEqual(ov.data.summary.totalProducts, 2);
      assert(Array.isArray(ov.data.expiringSoon?.expiring) && ov.data.expiringSoon.expiring.length === 2, 'Expected 2 expiring products');
      assert(Array.isArray(ov.data.byCategory?.categories) && ov.data.byCategory.categories.length >= 2);
      const totalSalesRev = (ov.data.salesTrend?.totals || []).reduce((a, b) => a + b, 0);
      assert.strictEqual(totalSalesRev, 85); // 30 + 30 + 25 pre-discount sales lines
    });

    await test('Module:BillingVoid', 'Manager forbidden to void (403); Admin void restores stock & logs audit', async () => {
      const mgrVoid = await reqJson(baseUrl, 'DELETE', `/api/bills/${billId}`, { token: managerToken });
      assert.strictEqual(mgrVoid.status, 403);

      const adminVoid = await reqJson(baseUrl, 'DELETE', `/api/bills/${billId}`, { token: adminToken });
      assert.strictEqual(adminVoid.status, 200);
      assert.strictEqual(mockFb.store.get(`businesses/biz-1/inventory/${sugarId}`).currentStock, 19.5);
      assert.strictEqual(mockFb.store.get(`businesses/biz-1/inventory/${syrupId}`).currentStock, 10);

      // Voided bill sales entries must also be removed from Reports & Sales
      const repAfterVoid = await reqJson(baseUrl, 'GET', '/api/reports/sales?range=month', { token: adminToken });
      assert.strictEqual(repAfterVoid.status, 200);
      assert.strictEqual(repAfterVoid.data.totals.totalRevenue, 30);

      const secondVoid = await reqJson(baseUrl, 'DELETE', `/api/bills/${billId}`, { token: adminToken });
      assert.strictEqual(secondVoid.status, 400);

      const logs = await reqJson(baseUrl, 'GET', '/api/audit-logs', { token: adminToken });
      assert.strictEqual(logs.status, 200);
      assert(Array.isArray(logs.data.logs) && logs.data.logs.some((l) => l.action === 'BILL_VOIDED'), 'Expected BILL_VOIDED audit log');
    });

    await test('Module:Inventory+ProductsUpdate+Seed', 'Inventory restock, product update, and Admin-only Seed endpoint work', async () => {
      const invPut = await reqJson(baseUrl, 'PUT', `/api/inventory/${sugarId}`, {
        token: managerToken,
        body: { currentStock: 25, reorderLevel: 6 },
      });
      assert.strictEqual(invPut.status, 200);
      assert.strictEqual(mockFb.store.get(`businesses/biz-1/inventory/${sugarId}`).currentStock, 25);

      const prodPut = await reqJson(baseUrl, 'PUT', `/api/products/${sugarId}`, {
        token: managerToken,
        body: { unitPrice: 64 },
      });
      assert.strictEqual(prodPut.status, 200);
      assert.strictEqual(mockFb.store.get(`businesses/biz-1/inventory/${sugarId}`).unitPrice, 64);

      const staffSeed = await reqJson(baseUrl, 'POST', '/api/seed', { token: managerToken });
      assert.strictEqual(staffSeed.status, 403);
      const adminSeed = await reqJson(baseUrl, 'POST', '/api/seed', { token: adminToken });
      assert.strictEqual(adminSeed.status, 200);
      assert(adminSeed.data.productsCreated >= 30, 'Expected demo seed products created');
    });

    await test('Module:Notices+Notifications+Reports', 'Notices CRUD, notifications feed, and reports endpoint work', async () => {
      const nPost = await reqJson(baseUrl, 'POST', '/api/notices', {
        token: adminToken,
        body: { title: 'Shift Handover', body: 'Count sugar stock before closing.', pinned: true },
      });
      assert.strictEqual(nPost.status, 200);

      const nList = await reqJson(baseUrl, 'GET', '/api/notices', { token: managerToken });
      assert.strictEqual(nList.status, 200);
      assert(Array.isArray(nList.data.notices) && nList.data.notices.length >= 1);

      const notif = await reqJson(baseUrl, 'GET', '/api/notifications', { token: managerToken });
      assert.strictEqual(notif.status, 200);

      const rep = await reqJson(baseUrl, 'GET', '/api/reports/sales?range=month', { token: adminToken });
      assert.strictEqual(rep.status, 200);
      assert(rep.data && rep.data.totals && Array.isArray(rep.data.sales), 'Expected report totals & sales');
    });
  } finally {
    server.close();
  }

  console.log('\n=== 4. CLOUDFLARE EDGE API & EMAIL TESTS ===');
  const { handleApiRequest } = await import('../cloudflare/apiRouter.js');
  const { sendOtpEmailEdge } = await import('../cloudflare/emailEdge.js');
  const mockEnv = { FIREBASE_PROJECT_ID: 'stocksense-be728', SMTP_FROM_NAME: 'StockSense' };
  const mockCtx = { waitUntil: (p) => Promise.resolve(p).catch(() => {}) };

  await test('Email:Edge', 'Edge email handles missing provider cleanly and sends via Resend/Brevo HTTP API', async () => {
    const noKey = await sendOtpEmailEdge('shop@example.com', '123456', 'Shop', 'register', {});
    assert.strictEqual(noKey.usingReal, false);
    assert(noKey.smtpError.includes('RESEND_API_KEY') || noKey.smtpError.includes('BREVO_API_KEY'));

    const origFetch = global.fetch;
    try {
      let capturedUrl = '';
      global.fetch = async (url) => {
        capturedUrl = url;
        return new Response(JSON.stringify({ id: 'msg_123' }), { status: 200 });
      };
      const resendRes = await sendOtpEmailEdge('shop@example.com', '654321', 'Shop', 'password_reset', { RESEND_API_KEY: 're_test_123' });
      assert.strictEqual(resendRes.usingReal, true);
      assert.strictEqual(capturedUrl, 'https://api.resend.com/emails');
    } finally {
      global.fetch = origFetch;
    }
  });

  await test('Edge', 'GET /api/health returns 200 cloudflare-workers', async () => {
    const resp = await handleApiRequest(new Request('https://edge.local/api/health'), mockEnv, mockCtx);
    assert.strictEqual(resp.status, 200);
    const body = await resp.json();
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.runtime, 'cloudflare-workers');
  });

  await test('Edge', 'OPTIONS /api/bills returns 204 CORS headers, custom domain works, & unauthenticated routes return 401', async () => {
    const opt = await handleApiRequest(
      new Request('https://edge.local/api/bills', { method: 'OPTIONS', headers: { Origin: 'https://stocksense-smart-inventory.netlify.app' } }),
      mockEnv,
      mockCtx
    );
    assert.strictEqual(opt.status, 204);
    assert(opt.headers.get('Access-Control-Allow-Methods').includes('DELETE'));

    // Any free-for-dev custom domain pointed to the Worker works cleanly on same-origin
    const customOpt = await handleApiRequest(
      new Request('https://myshop.dpdns.org/api/health', { method: 'GET', headers: { Origin: 'https://myshop.dpdns.org' } }),
      mockEnv,
      mockCtx
    );
    assert.strictEqual(customOpt.status, 200);
    assert.strictEqual(customOpt.headers.get('Access-Control-Allow-Origin'), 'https://myshop.dpdns.org');

    const r1 = await handleApiRequest(new Request('https://edge.local/api/bills'), mockEnv, mockCtx);
    const r2 = await handleApiRequest(new Request('https://edge.local/api/analytics/overview'), mockEnv, mockCtx);
    assert.strictEqual(r1.status, 401);
    assert.strictEqual(r2.status, 401);

    const badReset = await handleApiRequest(
      new Request('https://edge.local/api/auth/forgot-password/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'bad', otp: '12', newPassword: '123' }),
      }),
      mockEnv,
      mockCtx
    );
    assert.strictEqual(badReset.status, 400);
  });

  console.log(`\nSUMMARY: ${results.passed} passed, ${results.failed} failed`);
  process.exit(results.failed > 0 ? 1 : 0);
})();
