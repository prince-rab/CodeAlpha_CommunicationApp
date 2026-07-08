const express = require('express');
const router = express.Router();
const multer = require('multer');
const { uploadFile, deleteFile, listUserFiles } = require('../controllers/fileController');
const { authenticateToken } = require('../middleware/auth');
const { uploadLimiter } = require('../middleware/rateLimiter');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }
});

router.post('/upload', authenticateToken, uploadLimiter, upload.single('file'), uploadFile);
router.get('/', authenticateToken, listUserFiles);
router.delete('/:fileId', authenticateToken, deleteFile);

module.exports = router;
