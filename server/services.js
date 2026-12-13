const cfg = require('./config');
const { Room, ServerMember, Notification, PushSubscription } = require('./models');

let webpush = null;
if (cfg.pushEnabled) { webpush = require('web-push'); webpush.setVapidDetails(cfg.VAPID_SUBJECT, cfg.VAPID_PUBLIC_KEY, cfg.VAPID_PRIVATE_KEY); }

const isId = (v) => /^[0-9a-f]{24}$/i.test(String(v));
// Intentional, user-safe errors (expose:true keeps their message even for 5xx like 503 "service not configured")
const bad = (code, error, extra) => Object.assign(new Error(error), { statusCode: code, expose: true, ...extra });

/** Users who share at least one room or server with `uid` ("contacts"). */
async function contactIds(uid) {
  const out = new Set();
  const rooms = await Room.find({ members: uid }, 'members').lean();
  rooms.forEach((r) => r.members.forEach((m) => out.add(String(m))));
  const mine = await ServerMember.find({ user: uid }, 'server').lean();
  if (mine.length) {
    const others = await ServerMember.find({ server: { $in: mine.map((x) => x.server) } }, 'user').limit(5000).lean();
    others.forEach((o) => out.add(String(o.user)));
  }
  out.delete(String(uid));
  return out;
}

function makeNotifier(io, isOnline) {
  /** Create (or collapse into) a stored notification, push it over Socket.IO, and send a web-push if the user is offline. */
  async function notify(userId, { type, title, body, data = {}, collapse }) {
    userId = String(userId);
    let n;
    if (collapse) {
      n = await Notification.findOneAndUpdate({ user: userId, type, read: false, [`data.${collapse.key}`]: collapse.value },
        { $inc: { count: 1 }, $set: { title, body, data } }, { new: true });
    }
    if (!n) n = await Notification.create({ user: userId, type, title, body, data });
    io.to(`user:${userId}`).emit('notification:new', serialize(n));
    if (webpush && !isOnline(userId)) pushTo(userId, { title, body, data: { ...data, type, url: data.url || '/' }, tag: collapse ? `${type}:${collapse.value}` : undefined });
    return n;
  }
  async function pushTo(userId, payload) {
    const subs = await PushSubscription.find({ user: userId }).lean();
    await Promise.all(subs.map((s) => webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(payload)).catch(async (e) => {
      if (e.statusCode === 404 || e.statusCode === 410) await PushSubscription.deleteOne({ _id: s._id });
    })));
  }
  return { notify, pushTo };
}
const serialize = (n) => { const o = n.toObject ? n.toObject() : n; return { _id: String(o._id), type: o.type, title: o.title, body: o.body, data: o.data, count: o.count, read: o.read, createdAt: o.createdAt, updatedAt: o.updatedAt }; };

// tiny per-socket rate limiter for Socket.IO events
function socketLimit(s, key, max, windowMs) {
  const now = Date.now(); s.data.rl = s.data.rl || {};
  const b = s.data.rl[key] || (s.data.rl[key] = { n: 0, t: now });
  if (now - b.t > windowMs) { b.n = 0; b.t = now; }
  return ++b.n <= max;
}

module.exports = { isId, bad, contactIds, makeNotifier, serialize, socketLimit };
