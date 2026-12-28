require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const authRoutes = require('./routes/auth');
const productsRoutes = require('./routes/products');
const inventoryRoutes = require('./routes/inventory');
const salesRoutes = require('./routes/sales');
const analyticsRoutes = require('./routes/analytics');
const seedRoutes = require('./routes/seed');
const noticesRoutes = require('./routes/notices');
const reportsRoutes = require('./routes/reports');
const notificationsRoutes = require('./routes/notifications');
const auditLogsRoutes = require('./routes/auditLogs');
const billsRoutes = require('./routes/bills');
const { securityHeaders, createRateLimiter, buildCorsOptions } = require('./middleware/security');
const { startAlertScheduler } = require('./scheduler');

const app = express();
const PORT = process.env.PORT || 5000;

app.disable('x-powered-by');

// Middleware
app.use(securityHeaders);
app.use(cors(buildCorsOptions()));
app.use(express.json({ limit: '5mb' }));
app.use('/api', createRateLimiter({ windowMs: 60_000, max: 180, keyPrefix: 'api' }));

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/products', productsRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/sales', salesRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/seed', seedRoutes);
app.use('/api/notices', noticesRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/audit-logs', auditLogsRoutes);
app.use('/api/bills', billsRoutes);

// Static files with cache-control tuning (long cache for icons, quick revalidation for app shell)
app.use(express.static(path.join(__dirname, '../public'), {
  setHeaders(res, filePath) {
    if (/\.(png|svg|ico|webp)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=86400');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    }
  }
}));

// Catch-all for SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../public', 'index.html'));
});

// Global Error Handler
app.use((err, req, res, next) => {
  const status = err.status || (err.message?.startsWith('CORS policy:') ? 403 : 500);
  if (status >= 500) console.error(err.stack);
  res.status(status).json({ error: err.message || 'Internal Server Error' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server started. Listening on http://localhost:${PORT}`);
    startAlertScheduler();
  });
}

module.exports = app;
