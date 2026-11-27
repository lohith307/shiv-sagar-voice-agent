/**
 * server.js — Express entry point for the Shiv Sagar Voice Reservation Agent backend
 *
 * Sprint 1: stub routes with mock responses
 * Sprint 3: Gemini integration added in routes/turn.js
 * Sprint 4: TTS added, frontend fully wired
 * Sprint 5: MCP calendar/sheets, full edge cases
 * Sprint 6: Security headers, rate limiting, final hardening
 */

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const logger = require('./utils/logger');
const piiRedact = require('./middleware/piiRedact');

const sessionRouter = require('./routes/session');
const turnRouter    = require('./routes/turn');

const app = express();
const PORT = process.env.PORT || 3001;

// ─── CORS ────────────────────────────────────────────────────────────────────
// Allow the frontend (served from filesystem or a dev server) to call the API
const corsOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',')
  : ['http://localhost:3000', 'http://127.0.0.1:3000', 'null']; // 'null' = file://

app.use(cors({
  origin: (origin, cb) => {
    // Allow requests with no origin (e.g. curl, Postman, file://)
    if (!origin || corsOrigins.includes(origin)) return cb(null, true);
    cb(new Error(`CORS: origin ${origin} not allowed`));
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

// ─── Body parsing & PII sanitization ─────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(piiRedact);

// ─── Security headers & Content Security Policy (Sprint 6 Hardening) ──────────
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; " +
    "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://fonts.googleapis.com; " +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src 'self' https://fonts.gstatic.com data:; " +
    "connect-src 'self' https://api.sarvam.ai; " +
    "img-src 'self' data: https:; " +
    "media-src 'self' blob: data:;"
  );
  next();
});

// ─── Block direct access to sensitive backend files (Sprint 6 Hardening) ─────
app.use((req, res, next) => {
  const urlPath = req.path.toLowerCase();
  if (
    urlPath.includes('/data/') ||
    urlPath.endsWith('.json') ||
    urlPath.includes('.env') ||
    urlPath.includes('/secrets/') ||
    urlPath.includes('/backend/')
  ) {
    return res.status(403).json({ error: 'Access denied' });
  }
  next();
});

// ─── Static frontend serving (optional convenience) ───────────────────────────
// Supports both public/ (Vercel native) and frontend/ (local dev)
const frontendCandidates = [
  path.resolve(__dirname, '..', 'public'),
  path.resolve(process.cwd(), 'public'),
  path.resolve(__dirname, '..', 'frontend'),
  path.resolve(process.cwd(), 'frontend')
];
const frontendPath = frontendCandidates.find(p => fs.existsSync(p)) || path.resolve(__dirname, '..', 'frontend');
app.use(express.static(frontendPath));

// ─── API routes ───────────────────────────────────────────────────────────────
app.use('/api/session', sessionRouter);
app.use('/api/turn',    turnRouter);

// ─── Analytics endpoint (stub — logs events server-side) ─────────────────────
app.post('/api/analytics', (req, res) => {
  const event = req.body;
  logger.info('analytics_event', event);
  res.status(204).end();
});

// ─── Health check ─────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'shiv-sagar-voice-agent',
    version: '1.0.0-sprint1',
    timestamp: new Date().toISOString(),
  });
});

// ─── Catch-all: serve frontend for SPA routing ────────────────────────────────
app.get('*', (req, res) => {
  // Don't catch /api/* routes
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API endpoint not found' });
  }
  res.sendFile(path.join(frontendPath, 'index.html'));
});

// ─── Error handler ────────────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  logger.error('unhandled_error', { message: err.message, url: req.url });
  res.status(500).json({ error: 'Internal server error' });
});

// ─── Start ────────────────────────────────────────────────────────────────────
if (require.main === module) {
  app.listen(PORT, () => {
    logger.info('server_started', { port: PORT, env: process.env.NODE_ENV || 'development' });
    console.log(`\n🍛  Shiv Sagar Voice Agent backend running at http://localhost:${PORT}`);
    console.log(`    Frontend: http://localhost:${PORT}/index.html`);
    console.log(`    Health:   http://localhost:${PORT}/api/health\n`);
  });
}

module.exports = app;

