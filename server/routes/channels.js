const M = require('../models');
const { Channel, Message, Report, ServerMember, User, Upload } = M;
const P = require('../permissions');
const storage = require('../storage');
const { isId, bad, socketLimit } = require('../services');
const { ownedUpload } = require('./uploads');

const normName = (v, type) => {
  let n = String(v || '').trim();
  if (type !== 'voice') n = n.toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '');
  n = n.slice(0, 40);
  if (n.length < 1) throw bad(400, 'Channel name is required');
  return n;
};
const ser = (m) => { const o = m.toObject ? m.toObject() : m; return { ...o, roomId: String(o.roomId), serverId: o.serverId ? String(o.serverId) : undefined }; };

module.exports = (app) => {
  const { fastify, io, guard, notify } = app;
  const { needCtx, need, emitServer } = app.access;
  const slow = new Map(); // `${channel}:${user}` -> last message time (slowmode)

  const chanAccess = async (cid, uid) => { const a = await P.channelAccess(cid, uid); if (!a) throw bad(404, 'Channel not found'); return a; };
  const emitChannels = (sid) => { emitServer(sid, 'server:channels', { serverId: String(sid) }); app.revalidate(sid).catch(() => {}); };

  // ---------------------------------------------------------------- channel CRUD
  fastify.post('/api/servers/:id/channels', { preHandler: guard, config: { rateLimit: { max: 40, timeWindow: '1 hour' } } }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id); need(ctx, 'MANAGE_CHANNELS');
    const b = req.body || {}; const type = ['text', 'voice', 'announcement'].includes(b.type) ? b.type : 'text';
    if ((await Channel.countDocuments({ server: ctx.server._id })) >= 100) throw bad(400, 'Channel limit reached');
    const last = await Channel.findOne({ server: ctx.server._id }).sort({ position: -1 }).lean();
    const c = await Channel.create({ server: ctx.server._id, name: normName(b.name, type), type, description: String(b.description || '').slice(0, 300),
      position: last ? last.position + 1 : 0, userLimit: type === 'voice' ? Math.max(0, Math.min(99, Math.floor(Number(b.userLimit) || 0))) : 0 });
    emitChannels(ctx.server._id);
    return P.publicChannel(c, new Set(P.ALL));
  });

  fastify.patch('/api/channels/:cid', { preHandler: guard }, async (req) => {
    const { ctx, channel } = await chanAccess(req.params.cid, req.user.id); need(ctx, 'MANAGE_CHANNELS');
    const b = req.body || {}; const set = {};
    if (b.name !== undefined) set.name = normName(b.name, channel.type);
    if (b.description !== undefined) set.description = String(b.description).slice(0, 300);
    if (b.userLimit !== undefined && channel.type === 'voice') set.userLimit = Math.max(0, Math.min(99, Math.floor(Number(b.userLimit) || 0)));
    if (b.slowmodeSeconds !== undefined && channel.type !== 'voice') set.slowmodeSeconds = Math.max(0, Math.min(21600, Math.floor(Number(b.slowmodeSeconds) || 0)));
    const c = await Channel.findByIdAndUpdate(channel._id, { $set: set }, { new: true, runValidators: true }).lean();
    emitChannels(ctx.server._id);
    return P.publicChannel(c, new Set(P.ALL));
  });

  fastify.delete('/api/channels/:cid', { preHandler: guard }, async (req) => {
    const { ctx, channel } = await chanAccess(req.params.cid, req.user.id); need(ctx, 'MANAGE_CHANNELS');
    if (channel.type === 'voice' && app.voice) await app.voice.endChannel(channel._id).catch(() => {});
    io.in(`ch:${channel._id}`).emit('channel:revoked', { channelId: String(channel._id), deleted: true });
    await Message.deleteMany({ roomId: channel._id, serverId: ctx.server._id });
    await Report.deleteMany({ channel: channel._id });
    await Channel.deleteOne({ _id: channel._id });
    io.in(`ch:${channel._id}`).socketsLeave(`ch:${channel._id}`);
    emitChannels(ctx.server._id);
    return { ok: true };
  });

  // Channel-specific permission overrides. Anti-escalation: you can only ALLOW what you hold, and only touch roles/members below you.
  fastify.put('/api/channels/:cid/overwrites', { preHandler: guard }, async (req) => {
    const { ctx, channel, perms } = await chanAccess(req.params.cid, req.user.id); need(ctx, 'MANAGE_CHANNELS');
    const list = Array.isArray((req.body || {}).overwrites) ? req.body.overwrites : null; if (!list || list.length > 60) throw bad(400, 'Invalid overwrites');
    const clean = [];
    for (const o of list) {
      if (!['role', 'member'].includes(o.targetType) || !isId(o.targetId)) throw bad(400, 'Invalid overwrite target');
      if (!P.validPerms(o.allow || [], P.CHANNEL_PERMS) || !P.validPerms(o.deny || [], P.CHANNEL_PERMS)) throw bad(400, 'Invalid permission in overwrite');
      const allow = [...new Set(o.allow || [])], deny = [...new Set(o.deny || [])].filter((x) => !allow.includes(x));
      const prev = (channel.overwrites || []).find((x) => x.targetType === o.targetType && String(x.targetId) === String(o.targetId));
      const changed = JSON.stringify([allow.slice().sort(), deny.slice().sort()]) !== JSON.stringify([(prev ? prev.allow : []).slice().sort(), (prev ? prev.deny : []).slice().sort()]);
      if (changed) {
        if (o.targetType === 'role') { const r = ctx.byId.get(String(o.targetId)); if (!r) throw bad(400, 'Unknown role'); if (!P.canManageRole(ctx, r) && r.system !== 'member') throw bad(403, `You cannot edit overrides for "${r.name}"`); }
        else { const t = await P.loadCtx(ctx.server._id, o.targetId); if (!t) throw bad(400, 'Unknown member'); if (!ctx.isOwner && String(o.targetId) !== req.user.id && !P.outranks(ctx, t)) throw bad(403, 'You cannot edit overrides for that member'); }
        const added = allow.filter((x) => !(prev && prev.allow.includes(x)));
        if (!ctx.isOwner && !added.every((x) => perms.has(x))) throw bad(403, 'You cannot allow permissions you do not have');
      }
      if (allow.length || deny.length) clean.push({ targetType: o.targetType, targetId: o.targetId, allow, deny });
    }
    await Channel.updateOne({ _id: channel._id }, { $set: { overwrites: clean } });
    emitChannels(ctx.server._id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- message history, pins, reports
  fastify.get('/api/channels/:cid/messages', { preHandler: guard }, async (req) => {
    const { channel, perms } = await chanAccess(req.params.cid, req.user.id);
    if (channel.type === 'voice') throw bad(400, 'Voice channels have no text history');
    if (!perms.has('READ_HISTORY')) return [];
    const { before } = req.query || {};
    const list = await Message.find({ roomId: channel._id, deletedFor: { $ne: req.user.id }, ...(before ? { createdAt: { $lt: new Date(before) } } : {}) }).select('-deletedFor').sort({ createdAt: -1 }).limit(40).lean();
    return list.reverse().map(ser);
  });
  fastify.get('/api/channels/:cid/pins', { preHandler: guard }, async (req) => {
    const { channel, perms } = await chanAccess(req.params.cid, req.user.id);
    if (!perms.has('READ_HISTORY')) return [];
    return (await Message.find({ roomId: channel._id, pinned: true, deleted: { $ne: true } }).select('-deletedFor').sort({ pinnedAt: -1 }).limit(50).lean()).map(ser);
  });
  fastify.post('/api/channels/:cid/messages/:mid/report', { preHandler: guard, config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req) => {
    const { ctx, channel } = await chanAccess(req.params.cid, req.user.id);
    const msg = isId(req.params.mid) && await Message.findOne({ _id: req.params.mid, roomId: channel._id }).lean(); if (!msg || msg.deleted) throw bad(404, 'Message not found');
    if (msg.sender === req.user.id) throw bad(400, 'You cannot report your own message');
    if (await Report.exists({ message: msg._id, reporter: req.user.id, status: 'open' })) throw bad(409, 'You already reported this message');
    const r = await Report.create({ server: ctx.server._id, channel: channel._id, message: msg._id, reporter: req.user.id, reason: String((req.body || {}).reason || '').slice(0, 300), snapshot: { name: msg.name, text: (msg.text || (msg.media ? '[media]' : '')).slice(0, 300) } });
    // alert everyone who can handle reports (owner + holders of a role with HANDLE_REPORTS/ADMINISTRATOR)
    const roleIds = ctx.roles.filter((x) => x.permissions.includes('HANDLE_REPORTS') || x.permissions.includes('ADMINISTRATOR')).map((x) => x._id);
    const mods = await ServerMember.find({ server: ctx.server._id, $or: [{ user: ctx.server.owner }, { roles: { $in: roleIds } }] }, 'user').limit(30).lean();
    mods.forEach((m) => String(m.user) !== req.user.id && notify(m.user, { type: 'moderation', title: `New report in ${ctx.server.name}`, body: `#${channel.name}: ${r.snapshot.text.slice(0, 80)}`, data: { serverId: String(ctx.server._id), channelId: String(channel._id), reportId: String(r._id) } }).catch(() => {}));
    io.to(`server:${ctx.server._id}`).emit('report:new', { serverId: String(ctx.server._id) });
    return { ok: true };
  });

  // ---------------------------------------------------------------- real-time (Socket.IO)
  io.on('connection', async (s) => {
    const uid = s.user.id; s.data.uid = uid; s.data.chServer = {};
    ServerMember.find({ user: uid }, 'server').lean().then((l) => l.forEach((m) => s.join(`server:${m.server}`))).catch(() => {});

    const guardEv = (name, max, win, fn) => s.on(name, async (d, ack) => {
      const done = (r) => { if (typeof ack === 'function') ack(r); };
      try {
        if (!socketLimit(s, name, max, win)) return done({ error: 'Slow down' });
        if (!d || typeof d !== 'object') return done({ error: 'Invalid request' });
        await fn(d, done);
      } catch (e) { done({ error: e.statusCode && e.statusCode < 500 ? e.message : 'Something went wrong' }); if (!e.statusCode) app.log.error(e); }
    });

    guardEv('channel:join', 60, 60000, async ({ channelId }, done) => {
      const a = await P.channelAccess(channelId, uid); if (!a) return done({ error: 'No access to this channel' });
      s.join(`ch:${channelId}`); s.data.chServer[String(channelId)] = String(a.channel.server);
      done({ ok: true, perms: [...a.perms] });
    });
    guardEv('channel:leave', 60, 60000, async ({ channelId }, done) => { s.leave(`ch:${channelId}`); done({ ok: true }); });

    guardEv('channel:message:send', 25, 10000, async (d, done) => {
      const a = await P.channelAccess(d.channelId, uid); if (!a) return done({ error: 'No access to this channel' });
      const { ctx, channel, perms } = a;
      if (channel.type === 'voice') return done({ error: 'You cannot post in a voice channel' });
      if (P.timedOut(ctx)) return done({ error: 'You are timed out and cannot send messages' });
      if (!perms.has('SEND_MESSAGES')) return done({ error: 'You do not have permission to send messages here' });
      if (channel.type === 'announcement' && !perms.has('MANAGE_MESSAGES')) return done({ error: 'Only moderators can post in announcement channels' });
      if (channel.slowmodeSeconds && !perms.has('MANAGE_MESSAGES')) {
        const k = `${channel._id}:${uid}`; const wait = (slow.get(k) || 0) + channel.slowmodeSeconds * 1000 - Date.now();
        if (wait > 0) return done({ error: `Slowmode: wait ${Math.ceil(wait / 1000)}s` });
        slow.set(k, Date.now());
      }
      const text = String(d.text || '').slice(0, 4000);
      let type = 'text', media;
      if (d.media) {
        if (!perms.has('ATTACH_FILES')) return done({ error: 'You cannot upload files here' });
        const up = await ownedUpload(d.media, uid, ['image', 'video']); type = up.kind === 'video' ? 'video' : 'image'; media = up.url;
      }
      if (!text.trim() && !media) return done({ error: 'Message is empty' });
      let replyTo;
      if (d.replyTo && isId(d.replyTo.id)) { const r = await Message.findOne({ _id: d.replyTo.id, roomId: channel._id }).lean(); if (r) replyTo = { id: String(r._id), name: r.name, text: String(r.text || (r.media ? 'Attachment' : '')).slice(0, 120) }; }
      const msg = ser(await Message.create({ roomId: channel._id, serverId: ctx.server._id, sender: uid, name: ctx.member.nickname || s.user.name, color: s.user.color, type, text, media, replyTo }));
      s.to(`ch:${channel._id}`).emit('channel:message:new', msg);
      done(msg);
      fanout(ctx, channel, msg, s.user.name).catch((e) => app.log.error(e));
    });

    /** Unread indicators + notifications for members who can see the channel (and aren't currently viewing it). */
    async function fanout(ctx, channel, msg, senderName) {
      const members = await ServerMember.find({ server: ctx.server._id, user: { $ne: msg.sender } }).limit(2000).lean();
      const roles = ctx.roles; const mentioned = new Set((String(msg.text).match(/@([\w.-]{2,24})/g) || []).map((x) => x.slice(1).toLowerCase()));
      const users = mentioned.size ? await User.find({ _id: { $in: members.map((m) => m.user) } }, 'username').lean() : [];
      const mentionIds = new Set(users.filter((u) => mentioned.has(u.username.toLowerCase())).map((u) => String(u._id)));
      const inRoom = new Set((await io.in(`ch:${channel._id}`).fetchSockets()).map((x) => x.data.uid));
      for (const m of members) {
        const byId = new Map(roles.map((r) => [String(r._id), r]));
        const base = roles.find((r) => r.system === 'member');
        const mine = [...new Set([...(base ? [String(base._id)] : []), ...m.roles.map(String)])].map((id) => byId.get(id)).filter(Boolean);
        const mctx = { ...ctx, userId: String(m.user), member: m, mine, isOwner: String(ctx.server.owner) === String(m.user), perms: new Set(mine.flatMap((r) => r.permissions)) };
        if (mctx.isOwner || mctx.perms.has('ADMINISTRATOR')) P.ALL.forEach((p) => mctx.perms.add(p));
        if (!P.channelPerms(mctx, channel).has('VIEW_CHANNEL')) continue;
        io.to(`user:${m.user}`).emit('channel:activity', { serverId: String(ctx.server._id), channelId: String(channel._id), messageId: msg._id, mention: mentionIds.has(String(m.user)) });
        if (inRoom.has(String(m.user))) continue;
        const mention = mentionIds.has(String(m.user));
        notify(m.user, { type: 'channel_message', title: mention ? `${senderName} mentioned you in #${channel.name}` : `New messages in ${ctx.server.name} #${channel.name}`,
          body: `${senderName}: ${(msg.text || 'Attachment').slice(0, 100)}`, data: { serverId: String(ctx.server._id), channelId: String(channel._id), url: '/', mention },
          collapse: mention ? undefined : { key: 'channelId', value: String(channel._id) } }).catch(() => {});
      }
    }

    guardEv('channel:message:delete', 30, 10000, async ({ id }, done) => {
      const msg = isId(id) && await Message.findById(id).lean(); if (!msg || !msg.serverId) return done({ error: 'Message not found' });
      const a = await P.channelAccess(msg.roomId, uid); if (!a) return done({ error: 'No access' });
      const own = msg.sender === uid;
      if (!own && !a.perms.has('MANAGE_MESSAGES')) return done({ error: 'You can only delete your own messages' });
      if (!own) { const t = await P.loadCtx(a.ctx.server._id, msg.sender); if (t && t.isOwner) return done({ error: "You cannot delete the owner's messages" }); if (t && !P.outranks(a.ctx, t) && !a.ctx.isOwner) return done({ error: 'You can only moderate members below your highest role' }); }
      if (msg.media) { const up = await Upload.findOne({ url: msg.media }).lean(); if (up) { await storage.remove(up); await Upload.deleteOne({ _id: up._id }); } }
      await Message.updateOne({ _id: id }, { $set: { deleted: true, text: '', reactions: {}, pinned: false }, $unset: { media: '', replyTo: '' } });
      io.to(`ch:${msg.roomId}`).emit('channel:message:deleted', { id: String(id), roomId: String(msg.roomId), by: uid });
      if (!own) notify(msg.sender, { type: 'moderation', title: `A moderator removed your message in ${a.ctx.server.name}`, body: `#${a.channel.name}`, data: { serverId: String(a.ctx.server._id) } }).catch(() => {});
      done({ ok: true });
    });

    guardEv('channel:message:react', 60, 10000, async ({ id, emoji }, done) => {
      if (typeof emoji !== 'string' || !emoji || emoji.length > 16) return done({ error: 'Invalid emoji' });
      const msg = isId(id) && await Message.findById(id); if (!msg || msg.deleted || !msg.serverId) return done({ error: 'Message not found' });
      const a = await P.channelAccess(msg.roomId, uid); if (!a || !a.perms.has('ADD_REACTIONS')) return done({ error: 'You cannot react here' });
      const r = { ...msg.reactions }; const arr = r[emoji] || [];
      r[emoji] = arr.includes(uid) ? arr.filter((x) => x !== uid) : [...arr, uid]; if (!r[emoji].length) delete r[emoji];
      msg.reactions = r; msg.markModified('reactions'); await msg.save();
      io.to(`ch:${msg.roomId}`).emit('channel:message:reaction', { id: String(id), roomId: String(msg.roomId), reactions: r }); done({ ok: true });
    });

    guardEv('channel:message:pin', 30, 60000, async ({ id, pinned }, done) => {
      const msg = isId(id) && await Message.findById(id); if (!msg || msg.deleted || !msg.serverId) return done({ error: 'Message not found' });
      const a = await P.channelAccess(msg.roomId, uid); if (!a || !a.perms.has('PIN_MESSAGES')) return done({ error: 'You cannot pin messages here' });
      if (pinned && (await Message.countDocuments({ roomId: msg.roomId, pinned: true })) >= 50) return done({ error: 'Pin limit reached (50)' });
      msg.pinned = !!pinned; msg.pinnedAt = pinned ? new Date() : undefined; msg.pinnedBy = pinned ? uid : undefined; await msg.save();
      io.to(`ch:${msg.roomId}`).emit('channel:message:pinned', { id: String(id), roomId: String(msg.roomId), pinned: !!pinned, by: s.user.name }); done({ ok: true });
    });

    guardEv('channel:read', 120, 60000, async ({ channelId }, done) => {
      const a = await P.channelAccess(channelId, uid); if (!a) return done({ error: 'No access' });
      await ServerMember.updateOne({ server: a.ctx.server._id, user: uid }, { $set: { [`lastRead.${channelId}`]: new Date().toISOString() } });
      await require('../models').Notification.updateMany({ user: uid, type: 'channel_message', read: false, 'data.channelId': String(channelId) }, { $set: { read: true } });
      done({ ok: true });
    });
    guardEv('channel:typing', 30, 10000, async ({ channelId }, done) => {
      if (s.rooms.has(`ch:${channelId}`)) s.to(`ch:${channelId}`).emit('channel:typing', { channelId, userId: uid, name: s.user.name }); done({ ok: true });
    });
  });
};
