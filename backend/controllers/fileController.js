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
      .select(`
        *,
        meeting_rooms ( id, room_code, title )
      `)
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

// POST /api/files/access — Record file access when user saves it
async function recordFileAccess(req, res) {
  try {
    const { file_id, room_id } = req.body;
    if (!file_id || !isValidUUID(file_id)) {
      return res.status(400).json({ error: 'Invalid or missing file ID' });
    }
    if (room_id && !isValidUUID(room_id)) {
      return res.status(400).json({ error: 'Invalid room ID' });
    }

    const { data: accessRecord, error } = await supabaseAdmin
      .from('file_accesses')
      .insert({
        file_id,
        accessor_id: req.user.id,
        room_id: room_id || null
      })
      .select()
      .single();

    if (error) throw error;
    res.status(201).json({ access: accessRecord });
  } catch (err) {
    console.error('[recordFileAccess]', err);
    res.status(500).json({ error: 'Failed to record file access' });
  }
}

// GET /api/files/accessed — List files accessed/saved by user
async function listAccessedFiles(req, res) {
  try {
    const { data: accesses, error } = await supabaseAdmin
      .from('file_accesses')
      .select(`
        id,
        created_at,
        shared_files (
          id,
          file_name,
          file_size,
          file_type,
          public_url,
          profiles:uploader_id ( id, username, full_name )
        ),
        meeting_rooms ( id, room_code, title )
      `)
      .eq('accessor_id', req.user.id)
      .order('created_at', { ascending: false });

    if (error) throw error;

    const formattedAccesses = accesses.map(acc => {
      const file = acc.shared_files || {};
      const room = acc.meeting_rooms || {};
      const owner = file.profiles || {};
      return {
        id: acc.id,
        accessed_at: acc.created_at,
        file_id: file.id,
        file_name: file.file_name,
        file_size: file.file_size,
        file_type: file.file_type,
        public_url: file.public_url,
        owner_name: owner.full_name || owner.username || 'Unknown',
        meeting_code: room.room_code || 'N/A',
        meeting_title: room.title || 'N/A'
      };
    });

    res.json({ accesses: formattedAccesses });
  } catch (err) {
    console.error('[listAccessedFiles]', err);
    res.status(500).json({ error: 'Failed to retrieve accessed files' });
  }
}

module.exports = { uploadFile, deleteFile, listUserFiles, recordFileAccess, listAccessedFiles };
