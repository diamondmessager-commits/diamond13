// 1:1 audio/video calls. Socket.IO is ONLY the signaling channel; audio/video flows peer-to-peer over WebRTC (STUN/TURN for NAT traversal).
const crypto = require('crypto');
const cfg = require('../config');
const { CallHistory, User, PushSubscription } = require('../models');
const { isId, bad, contactIds, socketLimit } = require('../services');

const RING_MS = cfg.CALL_RING_MS, GRACE_MS = cfg.CALL_GRACE_MS;

function iceServers(uid) {
  const out = [];
  if (cfg.STUN_URLS.length) out.push({ urls: cfg.STUN_URLS });
  if (cfg.TURN_URLS.length) {
    if (cfg.TURN_SECRET) { // coturn "use-auth-secret": short-lived HMAC credentials, the long-term secret never leaves the server
      const username = `${Math.floor(Date.now() / 1000) + cfg.TURN_TTL_SECONDS}:${uid}`;
      out.push({ urls: cfg.TURN_URLS, username, credential: crypto.createHmac('sha1', cfg.TURN_SECRET).update(username).digest('base64') });
    } else if (cfg.TURN_USERNAME) out.push({ urls: cfg.TURN_URLS, username: cfg.TURN_USERNAME, credential: cfg.TURN_CREDENTIAL });
  }
  return out;
}

module.exports = (app) => {
  const { fastify, io, guard, notify, online } = app;
  const calls = new Map();      // callId -> call
  const userCall = new Map();   // userId -> callId (one call per user)

  fastify.get('/api/rtc/config', { preHandler: guard }, async (req) => ({ iceServers: iceServers(req.user.id), turnConfigured: cfg.TURN_URLS.length > 0 && !!(cfg.TURN_SECRET || cfg.TURN_USERNAME) }));

  fastify.get('/api/calls', { preHandler: guard }, async (req) => {
    const uid = req.user.id; const { before } = req.query || {};
    const list = await CallHistory.find({ $or: [{ caller: uid }, { callee: uid }], ...(before ? { createdAt: { $lt: new Date(before) } } : {}) }).sort({ createdAt: -1 }).limit(40).lean();
    const ids = [...new Set(list.flatMap((c) => [String(c.caller), String(c.callee)]))];
    const users = await User.find({ _id: { $in: ids } }, 'username color avatar').lean(); const uMap = new Map(users.map((u) => [String(u._id), u]));
    return list.map((c) => { const out = String(c.caller) === uid; const peer = uMap.get(String(out ? c.callee : c.caller)) || {};
      return { _id: String(c._id), direction: out ? 'outgoing' : 'incoming', type: c.type, status: c.status, duration: c.duration, createdAt: c.createdAt, answeredAt: c.answeredAt, peer: { id: String(out ? c.callee : c.caller), username: peer.username || 'Unknown', color: peer.color || '#777', avatar: peer.avatar || null } }; });
  });

  const finish = async (call, status, reason, by) => {
    if (call.over) return; call.over = true; clearTimeout(call.ring); clearTimeout(call.grace);
    calls.delete(call.id); if (userCall.get(call.caller) === call.id) userCall.delete(call.caller); if (userCall.get(call.callee) === call.id) userCall.delete(call.callee);
    const duration = call.answeredAt ? Math.round((Date.now() - call.answeredAt) / 1000) : 0;
    await CallHistory.updateOne({ _id: call.id }, { $set: { status, endedAt: new Date(), duration, ...(by ? { endedBy: by } : {}) } }).catch(() => {});
    const payload = { callId: call.id, reason, duration, status };
    io.to(`user:${call.caller}`).emit('call:ended', payload); io.to(`user:${call.callee}`).emit('call:ended', payload);
    if (status === 'missed' || (status === 'cancelled' && !call.answeredAt)) {
      const caller = await User.findById(call.caller, 'username').lean();
      notify(call.callee, { type: 'call', title: `Missed ${call.type} call`, body: `from ${caller ? caller.username : 'someone'}`, data: { callId: call.id, peerId: call.caller } }).catch(() => {});
    }
  };

  io.on('connection', (s) => {
    const uid = s.user.id;
    const on = (ev, max, win, fn) => s.on(ev, async (d, ack) => {
      const done = (r) => { if (typeof ack === 'function') ack(r); };
      try { if (!socketLimit(s, ev, max, win)) return done({ error: 'Slow down' }); if (!d || typeof d !== 'object') return done({ error: 'Invalid request' }); await fn(d, done); }
      catch (e) { done({ error: e.statusCode && e.statusCode < 500 ? e.message : 'Call error' }); if (!e.statusCode) app.log.error(e); }
    });
    const mine = (callId) => { const c = calls.get(String(callId)); return c && (c.caller === uid || c.callee === uid) ? c : null; };
    const peerSock = (c) => (c.caller === uid ? c.calleeSock : c.callerSock);

    // caller: ring someone
    on('call:invite', 12, 60000, async ({ to, type }, done) => {
      if (!isId(to) || to === uid) return done({ error: 'Invalid user' });
      if (!['audio', 'video'].includes(type)) return done({ error: 'Invalid call type' });
      if (userCall.has(uid)) return done({ error: 'You are already in a call' });
      const contacts = await contactIds(uid); if (!contacts.has(String(to))) return done({ error: 'You can only call people you share a room or server with' });
      const callee = await User.findById(to, 'username').lean(); if (!callee) return done({ error: 'User not found' });
      const rec = await CallHistory.create({ caller: uid, callee: to, type });
      const call = { id: String(rec._id), caller: uid, callee: String(to), type, callerSock: s.id, calleeSock: null, answeredAt: null, over: false };
      if (userCall.has(call.callee)) { calls.set(call.id, call); await finish(call, 'busy', 'busy'); return done({ error: `${callee.username} is on another call` }); }
      calls.set(call.id, call); userCall.set(uid, call.id);
      if (!online.has(call.callee)) {
        // Offline: we can't connect them. Wake them with a push (if subscribed) and log it as missed.
        const subs = await PushSubscription.countDocuments({ user: to });
        await finish(call, 'missed', 'offline');
        return done({ error: subs ? `${callee.username} is offline. They were notified.` : `${callee.username} is offline` });
      }
      userCall.set(call.callee, call.id);
      call.ring = setTimeout(() => finish(call, 'missed', 'no_answer'), RING_MS);
      io.to(`user:${to}`).emit('call:incoming', { callId: call.id, type, from: { id: uid, username: s.user.name, color: s.user.color } });
      done({ ok: true, callId: call.id });
    });

    on('call:accept', 10, 60000, async ({ callId }, done) => {
      const c = mine(callId); if (!c || c.callee !== uid || c.answeredAt || c.over) return done({ error: 'Call no longer available' });
      clearTimeout(c.ring); c.answeredAt = Date.now(); c.calleeSock = s.id;
      await CallHistory.updateOne({ _id: c.id }, { $set: { status: 'accepted', answeredAt: new Date() } });
      io.to(`user:${uid}`).except(s.id).emit('call:handled', { callId: c.id }); // stop ringing on the callee's other devices
      io.to(c.callerSock).emit('call:accepted', { callId: c.id });
      done({ ok: true });
    });
    on('call:reject', 10, 60000, async ({ callId }, done) => {
      const c = mine(callId); if (!c || c.callee !== uid || c.answeredAt) return done({ error: 'Call no longer available' });
      io.to(`user:${uid}`).except(s.id).emit('call:handled', { callId: c.id });
      await finish(c, 'rejected', 'rejected', uid); done({ ok: true });
    });
    on('call:cancel', 10, 60000, async ({ callId }, done) => {
      const c = mine(callId); if (!c || c.caller !== uid || c.answeredAt) return done({ error: 'Call no longer available' });
      await finish(c, 'cancelled', 'cancelled', uid); done({ ok: true });
    });
    on('call:end', 10, 60000, async ({ callId }, done) => {
      const c = mine(callId); if (!c) return done({ ok: true });
      await finish(c, c.answeredAt ? 'ended' : (c.caller === uid ? 'cancelled' : 'rejected'), 'ended', uid); done({ ok: true });
    });

    // WebRTC signaling relay (offer / answer / ICE candidates), only between the two parties of an accepted call
    on('call:signal', 300, 10000, async ({ callId, data }, done) => {
      const c = mine(callId); if (!c || !c.answeredAt) return done({ error: 'No active call' });
      if (!data || typeof data !== 'object' || !['offer', 'answer', 'candidate'].includes(data.kind) || JSON.stringify(data).length > 24000) return done({ error: 'Invalid signal' });
      const to = peerSock(c); if (to) io.to(to).emit('call:signal', { callId: c.id, data }); done({ ok: true });
    });
    on('call:media', 60, 10000, async ({ callId, muted, video }, done) => {
      const c = mine(callId); if (!c) return done({ ok: true });
      const to = peerSock(c); if (to) io.to(to).emit('call:media', { callId: c.id, muted: !!muted, video: !!video }); done({ ok: true });
    });
    // after a socket reconnect, re-attach to the call and ask the peer to restart ICE
    on('call:resume', 6, 60000, async ({ callId }, done) => {
      const c = mine(callId); if (!c || c.over) return done({ error: 'Call has ended' });
      clearTimeout(c.grace);
      if (c.caller === uid) c.callerSock = s.id; else c.calleeSock = s.id;
      const to = peerSock(c); if (to) io.to(to).emit('call:peer-reconnected', { callId: c.id });
      done({ ok: true, active: !!c.answeredAt, role: c.caller === uid ? 'caller' : 'callee' });
    });

    s.on('disconnect', () => {
      const id = userCall.get(uid); const c = id && calls.get(id); if (!c) return;
      if (c.callerSock !== s.id && c.calleeSock !== s.id) return;
      if (!c.answeredAt && c.caller === uid) return finish(c, 'cancelled', 'cancelled', uid);
      if (!c.answeredAt) return; // callee had a ringing screen on another socket; ring timer handles it
      const to = peerSock(c); if (to) io.to(to).emit('call:peer-disconnected', { callId: c.id });
      clearTimeout(c.grace);
      c.grace = setTimeout(() => { if ((c.caller === uid ? c.callerSock : c.calleeSock) === s.id) finish(c, 'ended', 'connection_lost'); }, GRACE_MS);
      c.grace.unref();
    });
  });
  app.calls = { calls };
};
