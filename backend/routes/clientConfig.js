/**
 * ConnectHub — Express Route: Serve client-side configuration
 * Injects SUPABASE_URL and SUPABASE_ANON_KEY into the browser
 * safely (only the public anon key, never service role key)
 */
const express = require('express');
const router = express.Router();

/**
 * GET /config.js
 * Returns a JavaScript snippet that sets window config variables.
 * The browser imports this as a <script src="/config.js"> tag.
 */
router.get('/', (req, res) => {
  const host = req.get('host');
  const requestOrigin = host ? `${req.protocol}://${host}` : '';
  const socketUrl = process.env.FRONTEND_URL && !process.env.FRONTEND_URL.includes('localhost')
    ? process.env.FRONTEND_URL
    : (requestOrigin || process.env.FRONTEND_URL || '');

  const config = {
    SUPABASE_URL: process.env.SUPABASE_URL || '',
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || '',
    SOCKET_URL: socketUrl,
    API_BASE: '/api'
  };

  res.set('Content-Type', 'application/javascript');
  res.set('Cache-Control', 'public, max-age=300'); // Cache 5 min

  res.send(`
// ConnectHub Client Configuration
window.__SUPABASE_URL__ = ${JSON.stringify(config.SUPABASE_URL)};
window.__SUPABASE_ANON_KEY__ = ${JSON.stringify(config.SUPABASE_ANON_KEY)};
window.CONNECTHUB_CONFIG = {
  SUPABASE_URL: ${JSON.stringify(config.SUPABASE_URL)},
  SUPABASE_ANON_KEY: ${JSON.stringify(config.SUPABASE_ANON_KEY)},
  SOCKET_URL: ${JSON.stringify(config.SOCKET_URL)},
  API_BASE: '/api'
};
`);
});

module.exports = router;
