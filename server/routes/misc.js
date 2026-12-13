const cfg = require('../config');
const { User, Notification, PushSubscription, Upload } = require('../models');
const { isId, bad, contactIds, serialize } = require('../services');
const { ownedUpload } = require('./uploads');

module.exports = (app) => {
  const { fastify, guard } = app;
  const me = (u) => ({ id: String(u._id), username: u.username, color: u.color, avatar: u.avatar || null, bio: u.bio || '' });

  fastify.get('/api/me', { preHandler: guard }, async (req) => { const u = await User.findById(req.user.id).lean(); if (!u) throw bad(401, 'Please sign in again'); return me(u); });
  fastify.patch('/api/me', { preHandler: guard }, async (req) => {
    const b = req.body || {}; const set = {}, unset = {};
    if (b.bio !== undefined) set.bio = String(b.bio).trim().slice(0, 200);
    if (b.avatar !== undefined) { if (b.avatar === null) unset.avatar = ''; else set.avatar = (await ownedUpload(b.avatar, req.user.id, ['image'])).url; }
    const u = await User.findByIdAndUpdate(req.user.id, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { new: true }).lean();
    return me(u);
  });
  fastify.get('/api/users/:id', { preHandler: guard }, async (req) => {
    if (!isId(req.params.id)) throw bad(404, 'User not found');
    const u = await User.findById(req.params.id).lean(); if (!u) throw bad(404, 'User not found');
    const self = String(u._id) === req.user.id;
    const contact = self || (await contactIds(req.user.id)).has(String(u._id));
    return { ...me(u), bio: contact ? (u.bio || '') : '', contact, memberSince: u.createdAt, online: app.online.has(String(u._id)) };
  });

  // ---------------- notifications
  fastify.get('/api/notifications', { preHandler: guard }, async (req) => {
    const { before } = req.query || {};
    const list = await Notification.find({ user: req.user.id, ...(before ? { updatedAt: { $lt: new Date(before) } } : {}) }).sort({ updatedAt: -1 }).limit(30).lean();
    return { items: list.map(serialize), unread: await Notification.countDocuments({ user: req.user.id, read: false }) };
  });
  fastify.post('/api/notifications/read', { preHandler: guard }, async (req) => {
    const ids = Array.isArray((req.body || {}).ids) ? req.body.ids.filter(isId) : null;
    await Notification.updateMany({ user: req.user.id, read: false, ...(ids ? { _id: { $in: ids } } : {}) }, { $set: { read: true } });
    return { ok: true };
  });
  fastify.delete('/api/notifications', { preHandler: guard }, async (req) => { await Notification.deleteMany({ user: req.user.id }); return { ok: true }; });

  // ---------------- web push
  fastify.get('/api/push/key', { preHandler: guard }, async () => ({ enabled: cfg.pushEnabled, key: cfg.pushEnabled ? cfg.VAPID_PUBLIC_KEY : null }));
  fastify.post('/api/push/subscribe', { preHandler: guard, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req) => {
    if (!cfg.pushEnabled) throw bad(503, 'Push notifications are not configured on this server');
    const sub = (req.body || {}).subscription;
    if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) throw bad(400, 'Invalid subscription');
    await PushSubscription.updateOne({ endpoint: sub.endpoint }, { $set: { user: req.user.id, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) } } }, { upsert: true });
    return { ok: true };
  });
  fastify.post('/api/push/unsubscribe', { preHandler: guard }, async (req) => { await PushSubscription.deleteOne({ user: req.user.id, endpoint: String((req.body || {}).endpoint || '') }); return { ok: true }; });

  // capabilities the UI uses to show honest states instead of dead buttons
  fastify.get('/api/capabilities', { preHandler: guard }, async () => ({ livekit: cfg.livekitEnabled, push: cfg.pushEnabled, cloudinary: cfg.cloudinaryEnabled, turn: cfg.TURN_URLS.length > 0, maxImageMb: cfg.MAX_IMAGE_MB, maxVideoMb: cfg.MAX_VIDEO_MB, storyHours: cfg.STORY_TTL_HOURS }));
};
