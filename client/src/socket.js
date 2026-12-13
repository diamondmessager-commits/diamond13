import { io } from 'socket.io-client';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
export const socket = io(API_BASE || undefined, { autoConnect: false, transports: ['websocket', 'polling'], reconnectionDelayMax: 5000 });
export const connect = (token) => { socket.auth = { token }; socket.connect(); };
export const mediaUrl = (u) => (u && u.startsWith('/') ? API_BASE + u : u);

export async function api(path, token, body, method) {
  const m = method || (body !== undefined ? 'POST' : 'GET');
  const res = await fetch(`${API_BASE}/api${path}`, {
    method: m,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status, code: data.code });
  return data;
}
export const patch = (p, t, b) => api(p, t, b, 'PATCH');
export const put = (p, t, b) => api(p, t, b, 'PUT');
export const del = (p, t, b) => api(p, t, b === undefined ? {} : b, 'DELETE');

/** Socket.IO emit that resolves with the ack (or {error}) and never hangs. */
export const emitAck = (ev, data) => new Promise((resolve) => {
  if (!socket.connected) return resolve({ error: 'Not connected. Reconnecting…' });
  socket.timeout(10000).emit(ev, data, (err, r) => resolve(err ? { error: 'The server did not respond in time' } : (r || {})));
});

/** Multipart upload with real progress + cancel. Resolves { url, kind, size }. */
export function uploadFile(token, file, purpose = 'misc', onProgress) {
  let xhr;
  const p = new Promise((resolve, reject) => {
    xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/api/uploads?purpose=${encodeURIComponent(purpose)}`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => { let d = {}; try { d = JSON.parse(xhr.responseText); } catch { /* ignore */ } xhr.status >= 200 && xhr.status < 300 ? resolve(d) : reject(new Error(d.error || `Upload failed (${xhr.status})`)); };
    xhr.onerror = () => reject(new Error('Network error during upload. Check your connection and retry.'));
    xhr.onabort = () => reject(Object.assign(new Error('Upload cancelled'), { cancelled: true }));
    const fd = new FormData(); fd.append('file', file); xhr.send(fd);
  });
  p.cancel = () => xhr && xhr.abort();
  return p;
}
