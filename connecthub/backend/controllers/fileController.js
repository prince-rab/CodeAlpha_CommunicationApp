const { supabaseAdmin } = require('../config/supabase');
const { isValidUUID } = require('../middleware/validate');

const ALLOWED_TYPES = [
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'application/pdf', 'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/zip', 'video/mp4', 'audio/mpeg'
];

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB

// POST /api/files/upload
async function uploadFile(req, res) {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file provided' });
    }

    const { room_id } = req.body;
    if (room_id && !isValidUUID(room_id)) {
      return res.status(400).json({ error: 'Invalid room ID' });
    }

    if (!ALLOWED_TYPES.includes(req.file.mimetype)) {
      return res.status(400).json({ error: 'File type not allowed' });
    }

    if (req.file.size > MAX_FILE_SIZE) {
      return res.status(400).json({ error: 'File exceeds 50MB limit' });
    }

    const timestamp = Date.now();
    const safeName = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `${req.user.id}/${timestamp}_${safeName}`;

    const { error: uploadError } = await supabaseAdmin.storage
      .from('meeting-files')
      .upload(storagePath, req.file.buffer, {
        contentType: req.file.mimetype,
        upsert: false
      });

    if (uploadError) throw uploadError;

    const { data: { publicUrl } } = supabaseAdmin.storage
      .from('meeting-files')
      .getPublicUrl(storagePath);

    const { data: fileRecord, error: dbError } = await supabaseAdmin
      .from('shared_files')
      .insert({
        room_id: room_id || null,
        uploader_id: req.user.id,
        file_name: req.file.originalname,
        file_size: req.file.size,
        file_type: req.file.mimetype,
        storage_path: storagePath,
        public_url: publicUrl
      })
      .select()
      .single();

    if (dbError) throw dbError;

    res.status(201).json({ file: fileRecord });
  } catch (err) {
    console.error('[uploadFile]', err);
    res.status(500).json({ error: 'Failed to upload file' });
  }
}

// DELETE /api/files/:fileId
async function deleteFile(req, res) {
  try {
    const { fileId } = req.params;
    if (!isValidUUID(fileId)) {
      return res.status(400).json({ error: 'Invalid file ID' });
    }

    const { data: file } = await supabaseAdmin
      .from('shared_files')
      .select('uploader_id, storage_path')
      .eq('id', fileId)
      .single();

    if (!file) return res.status(404).json({ error: 'File not found' });
    if (file.uploader_id !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized to delete this file' });
    }

    await supabaseAdmin.storage.from('meeting-files').remove([file.storage_path]);
    await supabaseAdmin
      .from('shared_files')
      .update({ is_deleted: true })
      .eq('id', fileId);

    res.json({ message: 'File deleted' });
  } catch (err) {
    console.error('[deleteFile]', err);
    res.status(500).json({ error: 'Failed to delete file' });
  }
}

// GET /api/files — List uploaded user files
async function listUserFiles(req, res) {
  try {
    const { data: files, error } = await supabaseAdmin
      .from('shared_files')
      .select('*')
      .eq('uploader_id', req.user.id)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false });

    if (error) throw error;
    res.json({ files });
  } catch (err) {
    console.error('[listUserFiles]', err);
    res.status(500).json({ error: 'Failed to retrieve files' });
  }
}

module.exports = { uploadFile, deleteFile, listUserFiles };
