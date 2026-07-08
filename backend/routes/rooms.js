const express = require('express');
const router = express.Router();
const { createRoom, listRooms, getRoom, endRoom, deleteRoom, getRoomMessages, getRoomFiles } = require('../controllers/roomController');
const { authenticateToken } = require('../middleware/auth');
const { roomLimiter } = require('../middleware/rateLimiter');

router.post('/', authenticateToken, roomLimiter, createRoom);
router.get('/', authenticateToken, listRooms);
router.get('/:roomCode', authenticateToken, getRoom);
router.patch('/:roomId/end', authenticateToken, endRoom);
router.delete('/:roomId', authenticateToken, deleteRoom);
router.get('/:roomId/messages', authenticateToken, getRoomMessages);
router.get('/:roomId/files', authenticateToken, getRoomFiles);

module.exports = router;
