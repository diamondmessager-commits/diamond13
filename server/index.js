const path = require('path');
const fs = require('fs');
const cfg = require('./config');
const fastify = require('fastify')({
  logger: cfg.PROD ? { level: process.env.LOG_LEVEL || 'info', redact: ['req.headers.authorization'] } : false,
  trustProxy: true,            // Railway terminates TLS in front of us: needed for correct client IPs / rate limits
  bodyLimit: 1 * 1024 * 1024
});
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { Server } = require('socket.io');
const { User, Room, Message } = require('./models');
const { makeNotifier, bad } = require('./services');

const SECRET = cfg.JWT_SECRET;
if (!SECRET) throw new Error('JWT_SECRET is required in production');
if (cfg.PROD && SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters in production');
const sign = (u) => jwt.sign({ id: String(u._id), name: u.username, color: u.color }, SECRET, { expiresIn: '30d' });
const pub = (u) => ({ id: String(u._id), username: u.username, color: u.color, avatar: u.avatar || null });
const ser = (m) => { const o = m.toObject ? m.toObject() : m; return { ...o, roomId: String(o.roomId) }; };

// ---------------------------------------------------------------- security middleware
const liveHost = cfg.LIVEKIT_URL ? [cfg.LIVEKIT_URL, cfg.LIVEKIT_URL.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:')] : [];
fastify.register(require('@fastify/helmet'), {
  contentSecurityPolicy: cfg.PROD ? { directives: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
    imgSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'], mediaSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
    connectSrc: ["'self'", 'ws:', 'wss:', ...liveHost], workerSrc: ["'self'", 'blob:'], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"]
  } } : false,
  crossOriginEmbedderPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' }
});
fastify.addHook('onSend', async (req, reply) => { // let the app (only) use mic, camera and screen capture
  reply.header('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), notifications=(self), fullscreen=(self)');
});
fastify.register(require('@fastify/rate-limit'), { global: true, max: cfg.GLOBAL_RATE_MAX, timeWindow: '1 minute', allowList: (req) => req.url === '/health' });
fastify.register(require('@fastify/multipart'), { limits: { fileSize: cfg.MAX_VIDEO_MB * 1024 * 1024, files: 1, fields: 5 } });

// Tolerate empty JSON bodies (POST/DELETE with no payload) instead of failing with a 400
fastify.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 1024 * 1024 }, (req, body, done) => {
  if (!body) return done(null, {});
  try { done(null, JSON.parse(body)); } catch { done(bad(400, 'Invalid JSON')); }
});
fastify.setErrorHandler((err, req, reply) => {
  const code = err.statusCode || (err.name === 'ValidationError' || err.name === 'CastError' ? 400 : 500);
  if (code >= 500) req.log.error(err);
  const msg = code >= 500 && !err.expose ? 'Something went wrong' : err.name === 'ValidationError' ? 'Invalid input' : (err.code === 'FST_REQ_FILE_TOO_LARGE' ? `File too large (max ${cfg.MAX_VIDEO_MB} MB)` : err.message);
  reply.code(code).send({ error: msg, ...(err.code && typeof err.code === 'string' && err.code.startsWith('livekit') ? { code: err.code } : {}) });
});

const DIST = path.join(__dirname, '../client/dist');
if (fs.existsSync(DIST)) fastify.register(require('@fastify/static'), { root: DIST });
if (!cfg.cloudinaryEnabled) fastify.register(require('@fastify/static'), { root: cfg.LOCAL_UPLOAD_DIR, prefix: '/media/', decorateReply: false, maxAge: '365d', immutable: true });
fastify.setNotFoundHandler((req, reply) =>
  (req.url.startsWith('/api') || req.url.startsWith('/media/')) ? reply.code(404).send({ error: 'Not found' }) : (fs.existsSync(DIST) ? reply.sendFile('index.html') : reply.code(404).send({ error: 'Frontend not built' })));

fastify.get('/health', async (req, reply) => {
  const ok = mongoose.connection.readyState === 1;
  return reply.code(ok ? 200 : 503).send({ status: ok ? 'ok' : 'degraded', db: ok, uptime: Math.round(process.uptime()) });
});

// ---------------------------------------------------------------- Socket.IO (created early so feature modules can use it)
const allowedOrigins = cfg.CLIENT_ORIGINS;
const io = new Server(fastify.server, {
  transports: ['websocket'], maxHttpBufferSize: 8e6,
  cors: { origin: cfg.PROD ? (allowedOrigins.length ? allowedOrigins : false) : true },
  // Production: only same-origin pages (or CLIENT_ORIGINS) may open a socket
  allowRequest: (req, cb) => {
    const o = req.headers.origin; if (!cfg.PROD || !o) return cb(null, true);
    try { const u = new URL(o); cb(null, u.host === req.headers.host || allowedOrigins.includes(o)); } catch { cb(null, false); }
  }
});
const online = new Map();

fastify.decorateRequest('user', null);
// Routes live inside a plugin so they are registered AFTER rate-limit / helmet / multipart have loaded (Fastify loads plugins asynchronously).
const jobs = [];
function registerRoutes(fastify) {
const guard = async (req, reply) => {
  try { req.user = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), SECRET); }
  catch { return reply.code(401).send({ error: 'Please sign in again' }); }
};

fastify.post('/api/auth/signup', { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req, reply) => {
  const { username, email, password, color } = req.body || {};
  const cleanUsername = String(username || '').trim().slice(0, 24);
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPassword = typeof password === 'string' ? password : '';
  if (cleanUsername.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanPassword.length < 6 || cleanPassword.length > 128)
    return reply.code(400).send({ error: 'Enter a valid username, email and password (6–128 characters)' });
  if (await User.findOne({ $or: [{ username: cleanUsername }, { email: cleanEmail }] }))
    return reply.code(409).send({ error: 'Username or email is already taken' });
  const u = await User.create({ username: cleanUsername, email: cleanEmail, password: await bcrypt.hash(cleanPassword, 10), color: /^#[0-9a-fA-F]{6}$/.test(color || '') ? color : '#7c5cff' });
  return { token: sign(u), user: pub(u) };
});

fastify.post('/api/auth/login', { config: { rateLimit: { max: 15, timeWindow: '10 minutes' } } }, async (req, reply) => {
  const { email, password } = req.body || {};
  const u = await User.findOne({ email: String(email || '').trim().toLowerCase() });
  if (!u || !(await bcrypt.compare(typeof password === 'string' ? password : '', u.password)))
    return reply.code(401).send({ error: 'Wrong email or password' });
  return { token: sign(u), user: pub(u) };
});

const populate = (q) => q.populate('members', 'username color');
const makeCode = async () => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    const c = Array.from({ length: 6 }, () => A[Math.floor(Math.random() * A.length)]).join('');
    if (!(await Room.exists({ code: c }))) return c;
  }
};

fastify.get('/api/rooms', { preHandler: guard }, async (req) =>
  populate(Room.find({ members: req.user.id }).sort({ updatedAt: -1 })).lean());

fastify.post('/api/rooms', { preHandler: guard }, async (req, reply) => {
  const name = String((req.body || {}).name || '').trim();
  if (!name) return reply.code(400).send({ error: 'Room name is required' });
  const r = await Room.create({ name, code: await makeCode(), owner: req.user.id, members: [req.user.id] });
  return populate(Room.findById(r._id)).lean();
});

fastify.post('/api/rooms/join', { preHandler: guard }, async (req, reply) => {
  const code = String((req.body || {}).code || '').trim().toUpperCase();
  const r = await Room.findOneAndUpdate({ code }, { $addToSet: { members: req.user.id } }, { new: true });
  if (!r) return reply.code(404).send({ error: 'No room found with that code' });
  const full = await populate(Room.findById(r._id)).lean();
  io.to(String(r._id)).emit('room:updated', full);
  return full;
});

fastify.get('/api/rooms/:id/messages', { preHandler: guard }, async (req, reply) => {
  if (!(await Room.exists({ _id: req.params.id, members: req.user.id }))) return reply.code(403).send({ error: 'Not a member' });
  const { before } = req.query;
  const list = await Message.find({ roomId: req.params.id, deletedFor: { $ne: req.user.id }, ...(before ? { createdAt: { $lt: new Date(before) } } : {}) })
    .select('-deletedFor').sort({ createdAt: -1 }).limit(40).lean();
  return list.reverse().map((m) => ({ ...m, roomId: String(m.roomId) }));
});

io.use((s, next) => {
  try { s.user = jwt.verify(s.handshake.auth.token, SECRET); next(); } catch { next(new Error('auth')); }
});

io.on('connection', async (s) => {
  const uid = s.user.id;
  online.set(uid, (online.get(uid) || 0) + 1);
  const ready = Room.find({ members: uid }, '_id').lean().then((l) => l.forEach((r) => s.join(String(r._id)))).catch(() => {});
  s.join(`user:${uid}`); // personal channel: keeps "delete for me" in sync across the user's own devices
  s.emit('presence:all', [...online.keys()]);
  io.emit('presence', { userId: uid, online: true });

  s.on('room:join', async (id) => { await ready; if (await Room.exists({ _id: id, members: uid })) s.join(String(id)); });

  s.on('message:send', async (d, ack) => {
    await ready;
    if (!d || !s.rooms.has(String(d.roomId))) return;
    const type = ['image', 'audio'].includes(d.type) ? d.type : 'text';
    const text = String(d.text || '').slice(0, 4000);
    if (type === 'text' && !text.trim()) return;
    const media = typeof d.media === 'string' && d.media.length <= 7_500_000 ? d.media : undefined;
    if (type !== 'text' && !media) { if (typeof ack === 'function') ack({ error: 'Media is missing or too large (maximum 5 MB)' }); return; }
    const msg = ser(await Message.create({
      roomId: d.roomId, sender: uid, name: s.user.name, color: s.user.color, type, text,
      media: type === 'text' ? undefined : media, duration: Number.isFinite(Number(d.duration)) ? Math.max(0, Math.min(600, Number(d.duration))) : undefined,
      replyTo: d.replyTo ? { id: d.replyTo.id, name: d.replyTo.name, text: String(d.replyTo.text || '').slice(0, 120) } : undefined
    }));
    s.to(String(d.roomId)).emit('message:new', msg);
    if (typeof ack === 'function') ack(msg);
  });

  s.on('message:react', async ({ id, emoji } = {}) => {
    await ready;
    if (typeof emoji !== 'string' || emoji.length > 16) return;
    const msg = await Message.findById(id).catch(() => null);
    if (!msg || msg.deleted || !s.rooms.has(String(msg.roomId))) return;
    const r = { ...msg.reactions };
    const a = r[emoji] || [];
    r[emoji] = a.includes(uid) ? a.filter((x) => x !== uid) : [...a, uid];
    if (!r[emoji].length) delete r[emoji];
    msg.reactions = r; msg.markModified('reactions');
    await msg.save();
    io.to(String(msg.roomId)).emit('message:reaction', { id, reactions: r });
  });

  // Delete one of your own messages: scope 'me' hides it only for you, 'everyone' removes it for the whole room.
  s.on('message:delete', async (d, ack) => {
    const done = (r) => { if (typeof ack === 'function') ack(r); };
    await ready;
    try {
      const { id, scope } = d && typeof d === 'object' ? d : {};
      if (scope !== 'me' && scope !== 'everyone') return done({ error: 'Invalid delete option' });
      const msg = await Message.findById(id).select('roomId sender').lean().catch(() => null);
      if (!msg) return done({ error: 'Message not found' });
      if (!s.rooms.has(String(msg.roomId))) return done({ error: 'Not a member' });
      if (msg.sender !== uid) return done({ error: 'You can only delete your own messages' });
      const roomId = String(msg.roomId);
      if (scope === 'everyone') {
        // Keep the document (so the room shows "This message was deleted") but wipe its content.
        await Message.updateOne({ _id: id, sender: uid }, {
          $set: { deleted: true, text: '', reactions: {} },
          $unset: { media: '', duration: '', replyTo: '' }
        });
        io.to(roomId).emit('message:deleted', { id: String(id), roomId, scope: 'everyone' });
      } else {
        await Message.updateOne({ _id: id, sender: uid }, { $addToSet: { deletedFor: uid } });
        io.to(`user:${uid}`).emit('message:deleted', { id: String(id), roomId, scope: 'me' });
      }
      done({ ok: true });
    } catch (e) { done({ error: 'Could not delete the message' }); }
  });

  s.on('typing', async (roomId) => { await ready; if (s.rooms.has(String(roomId))) s.to(String(roomId)).emit('typing', { roomId, userId: uid, name: s.user.name }); });

  s.on('disconnect', () => {
    const n = (online.get(uid) || 1) - 1;
    if (n <= 0) { online.delete(uid); io.emit('presence', { userId: uid, online: false }); } else online.set(uid, n);
  });
});


// ---------------------------------------------------------------- Phase 2 feature modules
const app = { fastify, io, online, cfg, jobs, log: fastify.log };
app.guard = guard;
Object.assign(app, makeNotifier(io, (uid) => online.has(String(uid))));
app.log = { error: (...a) => (fastify.log && fastify.log.error ? fastify.log.error(...a) : console.error(...a)) };
require('./routes/uploads')(app);
require('./routes/servers')(app);   // must precede channels / voice (they use app.access)
require('./routes/channels')(app);
require('./routes/voice')(app);
require('./routes/calls')(app);
require('./routes/stories')(app);
require('./routes/misc')(app);

}
fastify.register(async (f) => registerRoutes(f));

// ---------------------------------------------------------------- startup, jobs, graceful shutdown
const log = (...a) => console.log(new Date().toISOString(), ...a);
const MONGO_URI = cfg.MONGO_URI;
if (!MONGO_URI) {
  console.error('ERROR: MONGO_URI is missing in .env file!');
  process.exit(1);
}

let jobTimer;
const runJobs = async () => { for (const j of jobs) { try { await j(); } catch (e) { console.error('job failed', e.message); } } };

async function shutdown(sig) {
  log(`${sig} received, shutting down gracefully`);
  const force = setTimeout(() => process.exit(1), 10000); force.unref();
  try {
    clearInterval(jobTimer);
    io.emit('server:shutdown'); await new Promise((r) => io.close(r));   // closes websockets + http server
    await fastify.close().catch(() => {});
    await mongoose.disconnect();
  } catch (e) { console.error(e); }
  process.exit(0);
}
['SIGTERM', 'SIGINT'].forEach((sig) => process.on(sig, () => shutdown(sig)));
process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));

mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 15000 })
  .then(async () => {
    log('MongoDB Connected Successfully');
    await require('./migrate')(mongoose, log);
    return fastify.listen({ port: cfg.PORT, host: '0.0.0.0' });
  })
  .then((address) => {
    log(`Diamond Messenger server listening at ${address} | media: ${cfg.cloudinaryEnabled ? 'cloudinary' : 'local disk (dev only)'} | livekit: ${cfg.livekitEnabled ? 'on' : 'OFF'} | push: ${cfg.pushEnabled ? 'on' : 'off'} | turn: ${cfg.TURN_URLS.length ? 'on' : 'off'}`);
    runJobs(); jobTimer = setInterval(runJobs, cfg.JOB_INTERVAL_MS); jobTimer.unref();
  })
  .catch((e) => {
    console.error('Database connection or Server startup error:', e);
    process.exit(1);
  });
