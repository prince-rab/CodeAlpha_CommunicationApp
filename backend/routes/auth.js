const express = require('express');
const router = express.Router();
const { signup, login, logout, forgotPassword, getMe } = require('../controllers/authController');
const { authenticateToken } = require('../middleware/auth');
const { authLimiter } = require('../middleware/rateLimiter');
const { requireFields } = require('../middleware/validate');

router.post('/signup',          authLimiter, requireFields(['email', 'password', 'username']), signup);
router.post('/login',           authLimiter, requireFields(['email', 'password']), login);
router.post('/logout',          authenticateToken, logout);
router.post('/forgot-password', authLimiter, requireFields(['email']), forgotPassword);
router.get('/me',               authenticateToken, getMe);

module.exports = router;