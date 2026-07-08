const { supabaseAdmin } = require('../config/supabase');

async function authenticateToken(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authorization header missing or malformed' });
    }

    const token = authHeader.split(' ')[1];

    const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);

    if (error || !user) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    req.user = user;
    req.token = token;
    next();

  } catch (err) {
    console.error('[Auth Middleware]', err.message);
    return res.status(500).json({ error: 'Authentication error' });
  }
}

module.exports = { authenticateToken };