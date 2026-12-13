// Group voice / video / screen-share rooms backed by LiveKit (SFU). Our DB (VoiceSession) is the source of truth for
// "who is in which channel"; LiveKit carries the media. Tokens are minted server-side after a permission check.
const cfg = require('../config');
const { VoiceSession, Channel, User } = require('../models');
const P = require('../permissions');
const { isId, bad, socketLimit } = require('../services');

let lk = null, rooms = null, receiver = null;
if (cfg.livekitEnabled) {
  lk = require('livekit-server-sdk');
  rooms = new lk.RoomServiceClient(cfg.LIVEKIT_URL.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:'), cfg.LIVEKIT_API_KEY, cfg.LIVEKIT_API_SECRET);
  receiver = new lk.WebhookReceiver(cfg.LIVEKIT_API_KEY, cfg.LIVEKIT_API_SECRET);
}
const roomName = (cid) => `voice:${cid}`;

module.exports = (app) => {
  const { fastify, io, guard } = app;
  const { emitServer } = app.access;

  const brief = async (sessions) => {
    const users = await User.find({ _id: { $in: sessions.map((x) => x.user) } }, 'username color avatar').lean();
    const uMap = new Map(users.map((u) => [String(u._id), u]));
    return sessions.map((x) => { const u = uMap.get(String(x.user)) || {}; return { userId: String(x.user), username: u.username || 'Unknown', color: u.color || '#777', avatar: u.avatar || null, muted: x.muted, deafened: x.deafened, serverMuted: x.serverMuted, joinedAt: x.joinedAt }; });
  };
  async function participantsFor(channelIds) {
    const list = await VoiceSession.find({ channel: { $in: channelIds }, active: true }).sort({ joinedAt: 1 }).lean();
    const out = {}; const b = await brief(list);
    list.forEach((x, i) => { (out[String(x.channel)] = out[String(x.channel)] || []).push(b[i]); });
    return out;
  }
  async function broadcast(serverId, channelId) {
    const p = (await participantsFor([channelId]))[String(channelId)] || [];
    emitServer(serverId, 'voice:participants', { serverId: String(serverId), channelId: String(channelId), participants: p });
  }

  /** What may this person publish/subscribe to right now? Re-evaluated on every role/override/timeout change. */
  function grantFor(perms, session) {
    const sources = [];
    if (perms.has('SPEAK') && !session.serverMuted) sources.push(lk.TrackSource.MICROPHONE);
    if (perms.has('VIDEO') && !session.serverMuted) sources.push(lk.TrackSource.CAMERA);
    if (perms.has('STREAM') && !session.serverMuted) sources.push(lk.TrackSource.SCREEN_SHARE, lk.TrackSource.SCREEN_SHARE_AUDIO);
    return { canPublish: sources.length > 0, canPublishSources: sources, canSubscribe: !session.serverDeafened, canPublishData: false };
  }

  async function endSession(session, reason = 'left') {
    const s = await VoiceSession.findOneAndUpdate({ _id: session._id, active: true }, { $set: { active: false, leftAt: new Date() } });
    if (!s) return false;
    if (rooms) rooms.removeParticipant(roomName(s.channel), String(s.user)).catch(() => {});
    const u = await User.findById(s.user, 'username color').lean();
    emitServer(s.server, 'voice:left', { serverId: String(s.server), channelId: String(s.channel), user: { id: String(s.user), username: u && u.username }, reason });
    io.to(`user:${s.user}`).emit('voice:ended', { channelId: String(s.channel), reason });
    await broadcast(s.server, s.channel);
    return true;
  }

  app.voice = {
    participantsFor,
    async evictUser(serverId, userId) { for (const s of await VoiceSession.find({ server: serverId, user: userId, active: true })) await endSession(s, 'removed'); },
    async endChannel(channelId) { for (const s of await VoiceSession.find({ channel: channelId, active: true })) await endSession(s, 'channel_deleted'); },
    async endAll(serverId) { for (const s of await VoiceSession.find({ server: serverId, active: true })) await endSession(s, 'server_deleted'); },
    async refreshUser(serverId, userId) {
      for (const s of await VoiceSession.find({ server: serverId, user: userId, active: true }).lean()) {
        const a = await P.channelAccess(s.channel, userId);
        if (!a || !a.perms.has('CONNECT')) { await endSession(s, 'permission_revoked'); continue; }
        if (rooms) rooms.updateParticipant(roomName(s.channel), String(userId), undefined, grantFor(a.perms, s)).catch(() => {});
        io.to(`user:${userId}`).emit('voice:permissions', { channelId: String(s.channel), perms: [...a.perms] });
      }
    },
    async refreshServer(serverId) { for (const s of await VoiceSession.find({ server: serverId, active: true }).lean()) await this.refreshUser(serverId, s.user); }
  };

  // Heartbeat reaper: sessions whose client stopped pinging (crash, lost network) are cleaned up automatically.
  app.jobs.push(async () => {
    const stale = await VoiceSession.find({ active: true, lastSeen: { $lt: new Date(Date.now() - cfg.VOICE_STALE_MS) } }).limit(100);
    for (const s of stale) await endSession(s, 'timeout');
    return stale.length;
  });

  const notConfigured = () => { throw bad(503, 'Group voice is not configured on this server (LiveKit credentials missing).', { code: 'livekit_not_configured' }); };

  fastify.post('/api/channels/:cid/voice/token', { preHandler: guard, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    if (!cfg.livekitEnabled) notConfigured();
    const uid = req.user.id; const a = await P.channelAccess(req.params.cid, uid); if (!a) throw bad(404, 'Channel not found');
    const { ctx, channel, perms } = a;
    if (channel.type !== 'voice') throw bad(400, 'Not a voice channel');
    if (!perms.has('CONNECT')) throw bad(403, 'You do not have permission to join this voice channel');
    const sock = io.sockets.sockets.get(String((req.body || {}).socketId || ''));
    if (!sock || sock.data.uid !== uid) throw bad(400, 'Realtime connection not ready. Please retry.');
    // leave any other voice channel first (one voice session per user)
    for (const old of await VoiceSession.find({ user: uid, active: true })) if (String(old.channel) !== String(channel._id)) await endSession(old, 'switched');
    let session = await VoiceSession.findOne({ user: uid, channel: channel._id, active: true });
    const rejoin = !!session;
    if (session) { session.socketId = sock.id; session.lastSeen = new Date(); await session.save(); }
    else {
      session = await VoiceSession.create({ server: ctx.server._id, channel: channel._id, user: uid, socketId: sock.id });
      if (channel.userLimit) { // capacity: deterministic ordering by _id makes concurrent joins safe
        const ahead = await VoiceSession.countDocuments({ channel: channel._id, active: true, user: { $ne: uid }, _id: { $lt: session._id } });
        if (ahead >= channel.userLimit) { await VoiceSession.deleteOne({ _id: session._id }); throw bad(409, `This voice channel is full (${channel.userLimit} max)`); }
      }
    }
    const g = grantFor(perms, session);
    const at = new lk.AccessToken(cfg.LIVEKIT_API_KEY, cfg.LIVEKIT_API_SECRET, { identity: uid, name: ctx.member.nickname || req.user.name, ttl: '4h', metadata: JSON.stringify({ color: req.user.color }) });
    at.addGrant({ room: roomName(channel._id), roomJoin: true, ...g });
    const token = await at.toJwt();
    if (!rejoin) {
      emitServer(ctx.server._id, 'voice:joined', { serverId: String(ctx.server._id), channelId: String(channel._id), user: { id: uid, username: req.user.name, color: req.user.color } });
    }
    await broadcast(ctx.server._id, channel._id);
    return { url: cfg.LIVEKIT_URL, token, room: roomName(channel._id), perms: [...perms], serverMuted: session.serverMuted };
  });

  fastify.post('/api/channels/:cid/voice/leave', { preHandler: guard }, async (req) => {
    const s = await VoiceSession.findOne({ user: req.user.id, channel: isId(req.params.cid) ? req.params.cid : null, active: true });
    if (s) await endSession(s, 'left'); return { ok: true };
  });

  // Moderator controls: server-mute, server-deafen, disconnect. Hierarchy and permissions are enforced server-side.
  fastify.post('/api/channels/:cid/voice/moderate', { preHandler: guard, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const a = await P.channelAccess(req.params.cid, req.user.id); if (!a) throw bad(404, 'Channel not found');
    const { userId, action } = req.body || {};
    if (!isId(userId) || !['mute', 'unmute', 'deafen', 'undeafen', 'disconnect'].includes(action)) throw bad(400, 'Invalid request');
    const allowed = action === 'disconnect' ? (a.perms.has('MUTE_MEMBERS') || a.ctx.perms.has('KICK_MEMBERS')) : a.perms.has('MUTE_MEMBERS');
    if (!allowed) throw bad(403, 'Missing permission');
    if (userId === req.user.id) throw bad(400, 'Use your own controls for yourself');
    const t = await P.loadCtx(a.ctx.server._id, userId); if (!t) throw bad(404, 'Member not found');
    if (t.isOwner) throw bad(403, 'The server owner cannot be moderated');
    if (!P.outranks(a.ctx, t)) throw bad(403, 'You can only moderate members below your highest role');
    const s = await VoiceSession.findOne({ channel: a.channel._id, user: userId, active: true }); if (!s) throw bad(404, 'That user is not in this voice channel');
    if (action === 'disconnect') { await endSession(s, 'disconnected_by_moderator'); return { ok: true }; }
    if (action === 'mute' || action === 'unmute') s.serverMuted = action === 'mute';
    if (action === 'deafen' || action === 'undeafen') s.serverDeafened = action === 'deafen';
    if (action === 'mute') s.muted = true;
    await s.save();
    const ta = await P.channelAccess(a.channel._id, userId);
    if (rooms && ta) {
      const g = grantFor(ta.perms, s); if (s.serverDeafened) g.canSubscribe = false;
      rooms.updateParticipant(roomName(a.channel._id), userId, undefined, g).catch(() => {});
    }
    io.to(`user:${userId}`).emit('voice:moderated', { channelId: String(a.channel._id), serverMuted: s.serverMuted, serverDeafened: !!s.serverDeafened, by: req.user.name });
    app.notify(userId, { type: 'moderation', title: `A moderator ${action}d you in #${a.channel.name}`.replace('disconnectd', 'disconnected'), body: a.ctx.server.name, data: { serverId: String(a.ctx.server._id) } }).catch(() => {});
    await broadcast(a.ctx.server._id, a.channel._id);
    return { ok: true };
  });

  fastify.get('/api/voice/status', { preHandler: guard }, async () => ({ enabled: cfg.livekitEnabled }));

  // LiveKit webhooks → reconcile participant leave events (browser crash, network drop, etc.)
  fastify.addContentTypeParser('application/webhook+json', { parseAs: 'string' }, (req, body, done) => done(null, body));
  fastify.post('/api/livekit/webhook', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!receiver) return reply.code(404).send({ error: 'Not configured' });
    let ev; try { ev = await receiver.receive(req.body, req.headers.authorization); } catch { return reply.code(401).send({ error: 'Bad signature' }); }
    if (ev.event === 'participant_left' && ev.room && ev.participant) {
      const cid = String(ev.room.name).replace(/^voice:/, ''); const uid = ev.participant.identity;
      if (isId(cid) && isId(uid)) {
        // ignore the "left" of a connection that was just replaced by a quick reconnect (LiveKit may deliver it late)
        const s = await VoiceSession.findOne({ channel: cid, user: uid, active: true });
        if (s && Date.now() - +s.lastSeen > 8000) await endSession(s, 'disconnected');
      }
    }
    return { ok: true };
  });

  // ---------------------------------------------------------------- socket events
  io.on('connection', (s) => {
    const uid = s.user.id;
    const on = (ev, max, win, fn) => s.on(ev, async (d, ack) => {
      const done = (r) => { if (typeof ack === 'function') ack(r); };
      try { if (!socketLimit(s, ev, max, win)) return done({ error: 'Slow down' }); await fn(d && typeof d === 'object' ? d : {}, done); } catch (e) { done({ error: 'Something went wrong' }); app.log.error(e); }
    });
    on('voice:ping', 10, 20000, async ({ channelId }, done) => { await VoiceSession.updateOne({ user: uid, channel: isId(channelId) ? channelId : null, active: true }, { $set: { lastSeen: new Date(), socketId: s.id } }); done({ ok: true }); });
    on('voice:state', 40, 10000, async ({ channelId, muted, deafened }, done) => {
      const sess = await VoiceSession.findOne({ user: uid, channel: isId(channelId) ? channelId : null, active: true }); if (!sess) return done({ error: 'Not in this voice channel' });
      if (typeof muted === 'boolean') sess.muted = muted; if (typeof deafened === 'boolean') { sess.deafened = deafened; if (deafened) sess.muted = true; }
      await sess.save(); await broadcast(sess.server, sess.channel); done({ ok: true });
    });
    on('voice:leave', 10, 10000, async ({ channelId }, done) => { const sess = await VoiceSession.findOne({ user: uid, channel: isId(channelId) ? channelId : null, active: true }); if (sess) await endSession(sess, 'left'); done({ ok: true }); });
    // after a socket reconnect the client re-binds its voice session to the new socket
    on('voice:resume', 10, 20000, async ({ channelId }, done) => {
      const r = await VoiceSession.updateOne({ user: uid, channel: isId(channelId) ? channelId : null, active: true }, { $set: { socketId: s.id, lastSeen: new Date() } });
      done({ ok: !!r.modifiedCount || !!r.matchedCount });
    });
    s.on('disconnect', () => {
      // 25 s grace so a brief network blip doesn't kick someone out of voice
      setTimeout(async () => {
        try { for (const sess of await VoiceSession.find({ user: uid, socketId: s.id, active: true })) await endSession(sess, 'disconnected'); } catch (e) { app.log.error(e); }
      }, cfg.VOICE_GRACE_MS).unref();
    });
  });
};
