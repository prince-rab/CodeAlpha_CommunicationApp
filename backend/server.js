require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');

const corsOptions = require('./config/corsOptions');
const { apiLimiter } = require('./middleware/rateLimiter');
const { sanitizeInputs } = require('./middleware/validate');
const { requestLogger, logger } = require('./utils/logger');
const { initSocketServer } = require('./socket/socketServer');

const authRoutes = require('./routes/auth');
const roomRoutes = require('./routes/rooms');
const profileRoutes = require('./routes/profiles');
const fileRoutes = require('./routes/files');
const scheduleRoutes = require('./routes/schedule');
const clientConfigRoute = require('./routes/clientConfig');
const vendorLibsRoute = require('./routes/vendorLibs');

const app = express();
const server = http.createServer(app);

// ── Security & Middleware ───────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "'self'",
        "'unsafe-inline'",
        "'unsafe-eval'",       // needed for Supabase ESM bundle
        'cdn.jsdelivr.net',    // Supabase JS CDN
        'cdnjs.cloudflare.com',
        'cdn.socket.io',
        'blob:'                // blob: workers used by some bundlers
      ],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'fonts.googleapis.com'],
      fontSrc: ["'self'", 'fonts.gstatic.com', 'data:'],
      mediaSrc: ["'self'", 'blob:', '*.supabase.co'],
      connectSrc: [
        "'self'",
        '*.supabase.co',
        'wss:',
        'ws:',
        'https:',              // allow all HTTPS connections (Supabase realtime)
        process.env.SUPABASE_URL || ''
      ].filter(Boolean),
      imgSrc: ["'self'", 'data:', 'blob:', '*.supabase.co'],
      workerSrc: ["'self'", 'blob:']
    }
  },
  crossOriginEmbedderPolicy: false,
  hsts: process.env.NODE_ENV === 'production'
}));

app.use(cors(corsOptions));
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(sanitizeInputs);
app.use(requestLogger);
app.use(apiLimiter);

// ── Static Frontend ─────────────────────────────────────────
app.use(express.static(path.join(__dirname, '..', 'frontend'), {
  maxAge: process.env.NODE_ENV === 'production' ? '1d' : 0
}));

// ── API Routes ───────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/profiles', profileRoutes);
app.use('/api/files', fileRoutes);

app.use('/api/schedule', scheduleRoutes);

// Client config (injects Supabase public keys to browser)
app.use('/config.js', clientConfigRoute);

// Vendor libraries served from node_modules
app.use('/vendor', vendorLibsRoute);

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    version: process.env.npm_package_version || '1.0.0'
  });
});

// ── SPA Catch-All ───────────────────────────────────────────
app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ error: 'API endpoint not found' });
  }
  res.sendFile(path.join(__dirname, '..', 'frontend', 'index.html'));
});

// ── Global Error Handler ────────────────────────────────────
app.use((err, req, res, next) => {
  logger.error('Unhandled error', { message: err.message, stack: err.stack });
  if (err.message?.includes('CORS')) {
    return res.status(403).json({ error: 'CORS error: Origin not allowed' });
  }
  res.status(500).json({ error: 'Internal server error' });
});

// ── Socket.io ────────────────────────────────────────────────
const io = new Server(server, {
  cors: corsOptions,
  pingTimeout: 60000,
  pingInterval: 25000,
  maxHttpBufferSize: 5e6 // 5MB max message size
});

initSocketServer(io);

// ── Start Server ─────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  logger.info(`ConnectHub server running on port ${PORT}`);
  logger.info(`Environment: ${process.env.NODE_ENV || 'development'}`);
  logger.info(`Frontend: http://localhost:${PORT}`);
});

module.exports = { app, server, io };
