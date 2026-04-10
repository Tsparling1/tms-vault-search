require('dotenv').config();

const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const path = require('path');
const { processChat } = require('./src/claude');
const { healthCheckAll } = require('./src/sources/index');

const app = express();
const PORT = process.env.PORT || 3000;

// ── Middleware ──────────────────────────────────────────────────────────────

app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '50kb' }));

// Allow iframe embedding from any origin (required for GoHighLevel)
app.use((req, res, next) => {
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', "frame-ancestors *");
  next();
});

// Rate limiting — 30 requests per minute per IP
const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and try again.' }
});
app.use('/api/', limiter);

// Serve frontend
app.use(express.static(path.join(__dirname, 'public')));

// ── API Routes ──────────────────────────────────────────────────────────────

/**
 * POST /api/chat
 * Body: { message: string, history?: [{role, content}] }
 * Returns: { answer: string, sources: Array, toolCalls: Array }
 */
app.post('/api/chat', async (req, res) => {
  const { message, history } = req.body;

  if (!message || typeof message !== 'string' || message.trim().length === 0) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  if (message.length > 2000) {
    return res.status(400).json({ error: 'Message is too long (max 2000 characters).' });
  }

  // Validate and sanitize history
  const safeHistory = Array.isArray(history)
    ? history
        .filter(m => m && typeof m.role === 'string' && typeof m.content === 'string')
        .slice(-10) // Keep last 10 messages to manage context size
        .map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content }))
    : [];

  try {
    const result = await processChat(message.trim(), safeHistory);
    res.json(result);
  } catch (err) {
    console.error('[/api/chat] Error:', err);

    if (err.status === 401 || err.message?.includes('authentication')) {
      return res.status(500).json({ error: 'API authentication failed. Please contact TMS Solutions support.' });
    }
    if (err.status === 429 || err.message?.includes('rate limit')) {
      return res.status(429).json({ error: 'Service is temporarily busy. Please try again in a moment.' });
    }

    res.status(500).json({
      error: 'An error occurred while searching. Please try again.',
      ...(process.env.NODE_ENV === 'development' && { details: err.message })
    });
  }
});

/**
 * GET /api/health
 * Returns connection status for all data sources.
 */
app.get('/api/health', async (req, res) => {
  const checks = await healthCheckAll();
  const allOk = checks.every(c => c.ok);
  res.status(allOk ? 200 : 503).json({
    status: allOk ? 'healthy' : 'degraded',
    timestamp: new Date().toISOString(),
    sources: checks
  });
});

// ── Catchall — serve frontend for any non-API route ────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ── Start ───────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`TMS Vault Search running on http://localhost:${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
});
