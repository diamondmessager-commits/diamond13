const { io } = require('socket.io-client');
const BASE = process.env.TEST_BASE || 'http://127.0.0.1:5055';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(40)]);

async function api(method, path, token, body) {
  const res = await fetch(BASE + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, body: data };
}
async function upload(token, buf, name = 'f.bin', type = 'application/octet-stream', purpose = 'story') {
  const fd = new FormData(); fd.append('file', new Blob([buf], { type }), name);
  const res = await fetch(`${BASE}/api/uploads?purpose=${purpose}`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: fd });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
let n = 0; const run = Date.now().toString(36);
async function signup(name) {
  const r = await api('POST', '/auth/signup', null, { username: `${name}${run}`.slice(0, 24), email: `${name}${run}@test.dev`, password: 'secret123', color: '#22d3ee' });
  if (r.status !== 200) throw new Error('signup failed ' + JSON.stringify(r));
  return { ...r.body.user, token: r.body.token, email: `${name}${run}@test.dev` };
}
function connect(token) {
  return new Promise((resolve, reject) => {
    const s = io(BASE, { transports: ['websocket'], auth: { token }, reconnection: false });
    const log = [];
    s.onAny((ev, d) => log.push({ ev, d, t: Date.now() }));
    s.ack = (ev, data) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error(`ack timeout for ${ev} ${JSON.stringify(data).slice(0, 120)}`)), 6000); s.emit(ev, data, (r) => { clearTimeout(t); res(r); }); });
    s.wait = (ev, pred = () => true, ms = 4000) => new Promise((res, rej) => {
      const hit = log.find((x) => x.ev === ev && !x.used && pred(x.d)); if (hit) { hit.used = true; return res(hit.d); }
      const t = setTimeout(() => { s.off(ev, h); rej(new Error(`timeout waiting for ${ev}`)); }, ms);
      const h = (d) => { if (pred(d)) { clearTimeout(t); s.off(ev, h); const e = log.find((x) => x.ev === ev && x.d === d); if (e) e.used = true; res(d); } };
      s.on(ev, h);
    });
    s.flush = () => log.forEach((x) => { x.used = true; });
    s.never = async (ev, pred = () => true, ms = 600) => { try { await s.wait(ev, pred, ms); } catch { return true; } throw new Error(`unexpected ${ev}`); };
    s.on('connect', () => resolve(s)); s.on('connect_error', reject);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = { api, upload, signup, connect, sleep, PNG, MP4, BASE };
