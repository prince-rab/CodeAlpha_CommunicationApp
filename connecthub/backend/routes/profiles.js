const express = require('express');
const router = express.Router();
const multer = require('multer');
const { getMyProfile, getProfile, updateProfile, uploadAvatar } = require('../controllers/profileController');
const { authenticateToken } = require('../middleware/auth');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    cb(null, allowed.includes(file.mimetype));
  }
});

// /me MUST come before /:userId to avoid "me" being treated as a UUID
router.get('/me', authenticateToken, getMyProfile);
router.patch('/me', authenticateToken, updateProfile);
router.post('/avatar', authenticateToken, upload.single('avatar'), uploadAvatar);
router.get('/:userId', getProfile);

module.exports = router;
