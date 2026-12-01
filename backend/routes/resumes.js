// Routes for uploading, tracking versions, editing, and extracting data from candidate resumes
const express = require('express');
const multer = require('multer');
const pdfParse = require('pdf-parse');
const mammoth = require('mammoth');
const pool = require('../db');
const auth = require('../middleware/auth');
const { extractResumeData } = require('../services/claude');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
});

// Check the real file content (not just the extension)
function detectType(buf) {
  if (buf.slice(0, 4).toString() === '%PDF') return 'pdf';
  if (buf[0] === 0x50 && buf[1] === 0x4b) return 'docx'; // zip signature "PK"
  return null;
}

// POST /api/resumes  (form field "file", optional "resume_id" to add a new version)
router.post('/', auth, upload.single('file'), async (req, res) => {
  if (req.user.role !== 'candidate') {
    return res.status(403).json({ error: 'Only candidates can upload resumes' });
  }
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  const type = detectType(req.file.buffer);
  if (!type) return res.status(400).json({ error: 'Only PDF or DOCX files are allowed' });

  let text;
  try {
    if (type === 'pdf') {
      text = (await pdfParse(req.file.buffer)).text;
    } else {
      text = (await mammoth.extractRawText({ buffer: req.file.buffer })).value;
    }
  } catch {
    return res.status(400).json({ error: 'Could not read the file' });
  }

  text = (text || '').trim();
  if (!text) return res.status(400).json({ error: 'No text found in the file' });

  try {
    let resumeId = req.body.resume_id;

    if (resumeId) {
      const own = await pool.query(
        'SELECT id FROM resumes WHERE id = $1 AND user_id = $2',
        [resumeId, req.user.id]
      );
      if (!own.rows[0]) return res.status(404).json({ error: 'Resume not found' });
    } else {
      const created = await pool.query(
        'INSERT INTO resumes (user_id, title) VALUES ($1, $2) RETURNING id',
        [req.user.id, req.file.originalname]
      );
      resumeId = created.rows[0].id;
    }

    const version = await pool.query(
      `INSERT INTO resume_versions (resume_id, version_number, file_name, parsed_text)
       VALUES ($1,
               COALESCE((SELECT MAX(version_number) FROM resume_versions WHERE resume_id = $1), 0) + 1,
               $2, $3)
       RETURNING id, resume_id, version_number, file_name, created_at`,
      [resumeId, req.file.originalname, text]
    );

    res.status(201).json(version.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/resumes  (all resumes with their versions)
router.get('/', auth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT r.id AS resume_id, r.title, v.id AS version_id, v.version_number, v.file_name, v.created_at
       FROM resumes r
       JOIN resume_versions v ON v.resume_id = r.id
       WHERE r.user_id = $1
       ORDER BY r.id, v.version_number`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Return a clear error for oversized files
router.use((err, req, res, next) => {
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'File too large (max 10 MB)' });
  }
  next(err);
});

// DELETE /api/resumes/versions/:versionId
// Delete a version unless it is already used in an application
router.delete('/versions/:versionId', auth, async (req, res) => {
  if (req.user.role !== 'candidate') return res.status(403).json({ error: 'Candidates only' });
  try {
    const v = await pool.query(
      `SELECT v.id, v.resume_id FROM resume_versions v
       JOIN resumes r ON r.id = v.resume_id
       WHERE v.id = $1 AND r.user_id = $2`,
      [req.params.versionId, req.user.id]
    );
    if (!v.rows[0]) return res.status(404).json({ error: 'Version not found' });

    const used = await pool.query('SELECT 1 FROM applications WHERE resume_version_id = $1 LIMIT 1', [v.rows[0].id]);
    if (used.rows[0]) {
      return res.status(409).json({ error: 'This version is used in an application. Apply with another version first.' });
    }
    await pool.query('DELETE FROM resume_versions WHERE id = $1', [v.rows[0].id]);

    // no versions left: remove the empty resume too
    const left = await pool.query('SELECT 1 FROM resume_versions WHERE resume_id = $1 LIMIT 1', [v.rows[0].resume_id]);
    if (!left.rows[0]) await pool.query('DELETE FROM resumes WHERE id = $1', [v.rows[0].resume_id]);

    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/resumes/versions/:id/data
// Load saved JSON profile data for the skill editor
router.get('/versions/:id/data', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT v.structured_data FROM resume_versions v
       JOIN resumes r ON r.id = v.resume_id
       WHERE v.id = $1 AND r.user_id = $2`,
      [req.params.id, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Version not found' });
    res.json({ data: rows[0].structured_data || null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/resumes/versions/:id/edit
// Save manual skill/experience edits as an new version
router.post('/versions/:id/edit', auth, async (req, res) => {
  if (req.user.role !== 'candidate') return res.status(403).json({ error: 'Candidates only' });
  try {
    const body = req.body || {};
    const skills = [...new Set((body.skills || []).map((s) => String(s).trim()).filter(Boolean))].slice(0, 100);
    const years = Math.min(60, Math.max(0, Number(body.years_of_experience) || 0));
    const education = (body.education || [])
      .map((e) => ({
        degree: String(e.degree || '').trim(),
        field: String(e.field || '').trim(),
        institution: String(e.institution || '').trim(),
      }))
      .filter((e) => e.degree || e.field || e.institution);

    const src = await pool.query(
      `SELECT v.resume_id, v.file_name, v.parsed_text, v.structured_data FROM resume_versions v
       JOIN resumes r ON r.id = v.resume_id
       WHERE v.id = $1 AND r.user_id = $2`,
      [req.params.id, req.user.id]
    );
    if (!src.rows.length) return res.status(404).json({ error: 'Version not found' });
    const s = src.rows[0];

    // Mark as edited so scoring ignores old PDF text 
    // /extract will not overwrite manual changes
    const data = { ...(s.structured_data || {}), skills, years_of_experience: years, education, edited: true };
    const { rows } = await pool.query(
      `INSERT INTO resume_versions (resume_id, version_number, file_name, parsed_text, structured_data)
       VALUES ($1, (SELECT COALESCE(MAX(version_number), 0) + 1 FROM resume_versions WHERE resume_id = $1), $2, $3, $4)
       RETURNING id, version_number, resume_id`,
      [s.resume_id, s.file_name, s.parsed_text, data]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// DELETE /api/resumes/:resumeId
// Delete an entire resume and all versions if none were submitted
router.delete('/:resumeId', auth, async (req, res) => {
  if (req.user.role !== 'candidate') return res.status(403).json({ error: 'Candidates only' });
  try {
    const own = await pool.query('SELECT id FROM resumes WHERE id = $1 AND user_id = $2', [req.params.resumeId, req.user.id]);
    if (!own.rows[0]) return res.status(404).json({ error: 'Resume not found' });

    const used = await pool.query(
      `SELECT 1 FROM applications a JOIN resume_versions v ON v.id = a.resume_version_id
       WHERE v.resume_id = $1 LIMIT 1`, [own.rows[0].id]
    );
    if (used.rows[0]) {
      return res.status(409).json({ error: 'A version of this resume is used in an application.' });
    }
    await pool.query('DELETE FROM resumes WHERE id = $1', [own.rows[0].id]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/resumes/versions/:versionId/extract
/// Parse resume text via Claude (skips if manually edited)
router.post('/versions/:versionId/extract', auth, async (req, res) => {
  try {
    const found = await pool.query(
      `SELECT v.id, v.parsed_text, v.structured_data FROM resume_versions v
       JOIN resumes r ON r.id = v.resume_id
       WHERE v.id = $1 AND r.user_id = $2`,
      [req.params.versionId, req.user.id]
    );
    if (!found.rows[0]) return res.status(404).json({ error: 'Version not found' });
    if (found.rows[0].structured_data?.edited) return res.json(found.rows[0].structured_data);

    const data = await extractResumeData(found.rows[0].parsed_text);

    await pool.query(
      'UPDATE resume_versions SET structured_data = $1 WHERE id = $2',
      [JSON.stringify(data), req.params.versionId]
    );
    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Extraction failed' });
  }
});

module.exports = router;