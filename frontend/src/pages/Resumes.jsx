// Candidate wall for uploading resumes, editing parsed skills, and running match analyses
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, getUser, logout } from '../api';

const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

const newestId = (list) => (list.length ? Math.max(...list.map((x) => x.version_id)) : null);

export default function Resumes() {
  const navigate = useNavigate();
  const user = getUser();
  const fileInput = useRef(null);

  const [rows, setRows] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [resumeId, setResumeId] = useState(''); // '' = new resume
  const [uploading, setUploading] = useState(false);
  const [selected, setSelected] = useState(null);
  const [jobId, setJobId] = useState('');
  const [jobText, setJobText] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [loadingProfileId, setLoadingProfileId] = useState(null);
  const [editor, setEditor] = useState(null); // profile editor for one version
  const [savingEdit, setSavingEdit] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Redirect to login if the JWT token expired or show the error message
  function handleError(err) {
    if (err.message.includes('token')) {
      logout();
      navigate('/login');
      return;
    }
    setError(err.message);
  }

  // Load the candidate resume versions and active jobs when the page opens
  useEffect(() => {
    let cancelled = false;
    Promise.all([api.listResumes(), api.listJobs()])
      .then(([r, j]) => {
        if (cancelled) return;
        setRows(r);
        setJobs(j);
        setSelected((cur) => cur ?? newestId(r));
      })
      .catch((err) => {
        if (cancelled) return;
        if (err.message.includes('token')) {
          logout();
          navigate('/login');
        } else {
          setError(err.message);
        }
      });
    return () => { cancelled = true; };
  }, [navigate]);

  // reload the list; keep the selection if it still exists, otherwise pick the newest version
  async function reload(forceNewest = false) {
    const r = await api.listResumes();
    setRows(r);
    setSelected((cur) => (!forceNewest && r.some((x) => x.version_id === cur) ? cur : newestId(r)));
  }

  // Quick client-side extension check before uploading (the server also checks real file bytes)
  function chooseFile(f) {
    if (!f) return;
    if (!/\.(pdf|docx)$/i.test(f.name)) {
      setError('Only PDF or DOCX files are supported.');
      return;
    }
    setError('');
    setFile(f);
  }

  // Upload a new PDF/DOCX or save it as the next version of an existing resume
  async function upload() {
    if (!file) return;
    setError('');
    setNotice('');
    setUploading(true);
    try {
      await api.uploadResume(file, resumeId || undefined);
      setFile(null);
      if (fileInput.current) fileInput.current.value = '';
      setEditor(null);
      await reload(true);
    } catch (err) {
      handleError(err);
    } finally {
      setUploading(false);
    }
  }

  // Score a selected resume against a job and pass the result to the Match page via router state
  async function analyze() {
    setError('');
    setAnalyzing(true);
    try {
      const text = jobText.trim();
      const body = { resume_version_id: Number(selected) };
      if (text) body.job_text = text;
      else body.job_id = Number(jobId);
      const result = await api.score(body);
      navigate('/match', {
        state: {
          result,
          versionId: selected,
          jobId: text ? null : jobId,
          pasted: Boolean(text),
          analyzedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      handleError(err);
    } finally {
      setAnalyzing(false);
    }
  }

  // Open the profile editor: stored data first, AI extraction only if nothing is stored yet
  async function openEditor(r) {
    setError('');
    setNotice('');
    setLoadingProfileId(r.version_id);
    try {
      let { data } = await api.versionData(r.version_id);
      if (!data) data = await api.extract(r.version_id);
      setEditor({
        row: r,
        edited: Boolean(data.edited),
        summary: data.summary || '',
        years: String(data.years_of_experience ?? 0),
        skills: data.skills || [],
        education: (data.education || []).map((e) => ({
          degree: e.degree || '', field: e.field || '', institution: e.institution || '',
        })),
        newSkill: '',
      });
    } catch (err) {
      handleError(err);
    } finally {
      setLoadingProfileId(null);
    }
  }

  const patchEditor = (patch) => setEditor((e) => ({ ...e, ...patch }));

  function addSkill() {
    const s = editor.newSkill.trim();
    if (!s) return;
    if (editor.skills.some((x) => x.toLowerCase() === s.toLowerCase())) {
      patchEditor({ newSkill: '' });
      return;
    }
    patchEditor({ skills: [...editor.skills, s], newSkill: '' });
  }

  const patchEducation = (i, field, value) =>
    patchEditor({ education: editor.education.map((e, idx) => (idx === i ? { ...e, [field]: value } : e)) });

  // Save manual skill edits as a new version
  async function saveEditor() {
    setError('');
    setNotice('');
    setSavingEdit(true);
    try {
      const created = await api.editVersion(editor.row.version_id, {
        skills: editor.skills,
        years_of_experience: Number(editor.years) || 0,
        education: editor.education,
      });
      setEditor(null);
      await reload(true);
      setNotice(`Saved as version ${created.version_number}. Your earlier version and its scores are kept. Choose a job and press Analyze to see the new score.`);
    } catch (err) {
      handleError(err);
    } finally {
      setSavingEdit(false);
    }
  }

  // Delete one version
  async function removeVersion(r) {
    if (!window.confirm(`Delete ${r.title} v${r.version_number}?`)) return;
    setError('');
    try {
      await api.deleteVersion(r.version_id);
      if (editor?.row.version_id === r.version_id) setEditor(null);
      await reload();
    } catch (err) {
      handleError(err);
    }
  }

  // Delete an entire resume and all its versions
  async function removeResume(r) {
    if (!window.confirm(`Delete "${r.title}" with all its versions?`)) return;
    setError('');
    try {
      await api.deleteResume(r.resume_id);
      setEditor(null);
      if (resumeId === String(r.resume_id)) setResumeId('');
      await reload();
    } catch (err) {
      handleError(err);
    }
  }

  // One entry per resume for the dropdown, and the latest version number of each resume
  const resumes = [...new Map(rows.map((r) => [r.resume_id, r.title])).entries()];
  const latest = {};
  rows.forEach((r) => { latest[r.resume_id] = Math.max(latest[r.resume_id] || 0, r.version_number); });

  const selectedRow = rows.find((r) => r.version_id === selected);
  const canAnalyze = selected && (jobText.trim() || jobId) && !analyzing;

  return (
    <div className="page">
      <h1 className="page-title">Upload &amp; analyze your resume</h1>
      <p className="lead">Compare your resume with a job description to identify relevant skills and gaps.</p>

      {user?.role !== 'candidate' && (
        <p className="error">Only candidate accounts can upload resumes.</p>
      )}

      <div className="layout-side">
        {/* left: versions */}
        <aside className="versions">
          <h2 style={{ fontSize: 24 }}>My resume versions</h2>
          <p className="muted" style={{ margin: '12px 0 20px' }}>
            {rows.length} file{rows.length === 1 ? '' : 's'} uploaded
          </p>
          {rows.length === 0 && <p className="muted">No resumes uploaded yet.</p>}
          {rows.map((r) => (
            <div
              key={r.version_id}
              className={`version${selected === r.version_id ? ' selected' : ''}`}
              onClick={() => setSelected(r.version_id)}
            >
              <div className="name">{r.file_name || r.title}</div>
              <div className="meta">{fmtDate(r.created_at)}</div>
              <div className="meta">
                {r.title} • v{r.version_number}{latest[r.resume_id] === r.version_number ? ' • Latest version' : ''}
              </div>
              <div className="links" onClick={(e) => e.stopPropagation()}>
                <button className="linkbtn" onClick={() => openEditor(r)} disabled={loadingProfileId === r.version_id}>
                  {loadingProfileId === r.version_id ? 'Loading...' : 'Edit skills & experience →'}
                </button>
                <button className="linkbtn danger" onClick={() => removeVersion(r)}>Delete version</button>
                <button className="linkbtn danger" onClick={() => removeResume(r)}>Delete resume</button>
              </div>
            </div>
          ))}
        </aside>

        {/* right: upload and analyze */}
        <section>
          <div className="step">
            <div className="step-head">
              <span className="step-num">1</span>
              <div>
                <h2>Upload a resume</h2>
                <p className="muted">Add a new resume or a new version of an existing one.</p>
              </div>
            </div>

          <div className="field">
            <span className="label">Resume file</span>
            <div
              className={`dropzone${dragging ? ' drag' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => { e.preventDefault(); setDragging(false); chooseFile(e.dataTransfer.files[0]); }}
            >
              <div className="arrow">↑</div>
              <div className="title">{file ? file.name : 'Drag and drop your resume here'}</div>
              <p className="hint">PDF or DOCX • Maximum file size 10 MB</p>
              <div className="row" style={{ justifyContent: 'center' }}>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".pdf,.docx"
                  hidden
                  onChange={(e) => chooseFile(e.target.files[0])}
                />
                <button className="btn" type="button" onClick={() => fileInput.current?.click()}>Browse files</button>
                {file && (
                  <button className="btn primary" type="button" onClick={upload} disabled={uploading}>
                    {uploading ? 'Uploading...' : 'Upload'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="field">
            <label htmlFor="saveas">Save the uploaded file as</label>
            <select id="saveas" value={resumeId} onChange={(e) => setResumeId(e.target.value)}>
              <option value="">New resume</option>
              {resumes.map(([id, title]) => (
                <option key={id} value={id}>New version of: {title}</option>
              ))}
            </select>
          </div>

          </div>

          <div className="step">
            <div className="step-head">
              <span className="step-num">2</span>
              <div>
                <h2>Check the match</h2>
                <p className="muted">
                  {selectedRow
                    ? `Selected: ${selectedRow.title} • v${selectedRow.version_number}`
                    : 'Select a resume version on the left.'}
                </p>
              </div>
            </div>

          <div className="field">
            <label htmlFor="job">Select a job</label>
            <select id="job" value={jobId} onChange={(e) => setJobId(e.target.value)}>
              <option value="">Choose a job...</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>{j.title}{j.company_name ? ` — ${j.company_name}` : ''}</option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="jobtext">Or paste a job description</label>
            <textarea
              id="jobtext"
              rows={7}
              value={jobText}
              onChange={(e) => setJobText(e.target.value)}
              placeholder="Paste the job description here, including required skills, responsibilities and experience..."
            />
          </div>

          <div className="row">
            <button className="btn primary" onClick={analyze} disabled={!canAnalyze}>
              {analyzing ? 'Analyzing...' : 'Analyze'}
            </button>
            <span className="muted">
              {jobText.trim()
                ? 'The pasted description will be used instead of the selected job.'
                : 'Choose a resume version on the left, then choose or paste a job description.'}
            </span>
          </div>

          </div>

          {error && <p className="error">{error}</p>}
          {notice && <p style={{ marginTop: 12 }}>{notice}</p>}

          {editor && (
            <div className="panel" style={{ marginTop: 32 }}>
              <h3 style={{ marginBottom: 6 }}>
                Resume profile: {editor.row.title} - v{editor.row.version_number}
              </h3>
              <p className="muted" style={{ margin: '0 0 20px' }}>
                {editor.edited ? 'This version was edited manually. ' : 'These values were extracted by the AI from your file. '}
                Correct or extend them, for example after learning a new skill. Saving creates a new version, so your
                earlier version and its score history stay as they were.
              </p>
              {editor.summary && <p><em>{editor.summary}</em></p>}

              <div className="field">
                <label htmlFor="years">Years of experience</label>
                <input id="years" type="number" min="0" max="60" step="0.5" value={editor.years}
                  onChange={(e) => patchEditor({ years: e.target.value })} style={{ maxWidth: 160 }} />
              </div>

              <div className="field">
                <span className="label">Skills</span>
                <div>
                  {editor.skills.length === 0 && <span className="muted">No skills yet.</span>}
                  {editor.skills.map((s) => (
                    <span key={s} className="badge">
                      {s}{' '}
                      <button className="linkbtn" type="button" aria-label={`Remove ${s}`}
                        onClick={() => patchEditor({ skills: editor.skills.filter((x) => x !== s) })}>×</button>
                    </span>
                  ))}
                </div>
                <div className="row">
                  <input type="text" placeholder="Add a skill, e.g. Docker" value={editor.newSkill} style={{ maxWidth: 320 }}
                    onChange={(e) => patchEditor({ newSkill: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addSkill(); } }} />
                  <button className="btn" type="button" onClick={addSkill}>Add skill</button>
                </div>
              </div>

              <div className="field">
                <span className="label">Education</span>
                {editor.education.map((e, i) => (
                  <div className="weights-row" style={{ gridTemplateColumns: '1fr 1fr 1fr 36px' }} key={i}>
                    <input type="text" placeholder="Degree" value={e.degree} onChange={(ev) => patchEducation(i, 'degree', ev.target.value)} />
                    <input type="text" placeholder="Field" value={e.field} onChange={(ev) => patchEducation(i, 'field', ev.target.value)} />
                    <input type="text" placeholder="Institution" value={e.institution} onChange={(ev) => patchEducation(i, 'institution', ev.target.value)} />
                    <button className="btn small" type="button" aria-label="Remove education"
                      onClick={() => patchEditor({ education: editor.education.filter((_, idx) => idx !== i) })}>×</button>
                  </div>
                ))}
                <div>
                  <button className="btn small" type="button"
                    onClick={() => patchEditor({ education: [...editor.education, { degree: '', field: '', institution: '' }] })}>
                    + Add education
                  </button>
                </div>
              </div>

              <div className="row">
                <button className="btn primary" onClick={saveEditor} disabled={savingEdit}>
                  {savingEdit ? 'Saving...' : 'Save as new version'}
                </button>
                <button className="btn" onClick={() => setEditor(null)}>Cancel</button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
