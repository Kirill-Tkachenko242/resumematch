// Frontend API client stores the JWT session in localStorage and wraps all backend fetch calls
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

// Helpers for reading, saving, and clearing the user's login session
export const getToken = () => localStorage.getItem('token');
export const getUser = () => JSON.parse(localStorage.getItem('user') || 'null');

export function setSession(token, user) {
  localStorage.setItem('token', token);
  localStorage.setItem('user', JSON.stringify(user));
}

export function logout() {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
}

// Automatically attach the Bearer JWT token
async function request(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_URL}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// Helper for sending JSON request bodies
const json = (body, method = 'POST') => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

// All backend endpoints grouped in one object for the React pages
export const api = {
  register: (body) => request('/api/auth/register', json(body)),
  login: (body) => request('/api/auth/login', json(body)),
  listResumes: () => request('/api/resumes'),
  uploadResume: (file, resumeId) => {
    const fd = new FormData();
    fd.append('file', file);
    if (resumeId) fd.append('resume_id', resumeId);
    return request('/api/resumes', { method: 'POST', body: fd });
  },
  extract: (versionId) =>
    request(`/api/resumes/versions/${versionId}/extract`, { method: 'POST' }),
    listJobs: () => request('/api/jobs'),
  myJobs: () => request('/api/jobs/mine'),
  categories: () => request('/api/jobs/categories'),
  postJob: (body) => request('/api/jobs', json(body)),
  updateJob: (id, data) =>
    request(`/api/jobs/${id}`, json(data, 'PUT')),
  // Change job status
  setJobStatus: (id, status) =>
    request(`/api/jobs/${id}/status`, json({ status }, 'PATCH')),
  // Delete a job
  deleteJob: (id) =>
    request(`/api/jobs/${id}`, { method: 'DELETE' }),
  // Delete one resume version
  deleteVersion: (id) =>
    request(`/api/resumes/versions/${id}`, { method: 'DELETE' }),
  // Delete an entire resume
  deleteResume: (id) =>
    request(`/api/resumes/${id}`, { method: 'DELETE' }),
  score: (body) => request('/api/scores', json(body)),
  history: (resumeId, jobId) =>
    request(`/api/scores/history?resume_id=${resumeId}&job_id=${jobId}`),
  apply: (resume_version_id, job_id) =>
    request('/api/applications', json({ resume_version_id, job_id })),
  myApplications: () => request('/api/applications/mine'),
  applicants: (jobId) => request(`/api/applications/job/${jobId}`),
  adminCategories: () => request('/api/admin/categories'),
  adminSaveCategory: (id, data) =>
    request(`/api/admin/categories/${id}`, {...json(data), method: 'PUT', }),
  adminStats: () => request('/api/admin/stats'),
  versionData: (id) => request(`/api/resumes/versions/${id}/data`),
  editVersion: (id, body) => request(`/api/resumes/versions/${id}/edit`, json(body)),
  adminCreateCategory: (name) => request('/api/admin/categories', json({ name })),
  adminDeleteCategory: (id) => request(`/api/admin/categories/${id}`, json({}, 'DELETE')),
};