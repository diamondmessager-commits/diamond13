const crypto = require('crypto');
const M = require('../models');
const { Server, Role, Channel, ServerMember, ServerBan, Invitation, Report, Message, User, VoiceSession } = M;
const P = require('../permissions');
const { isId, bad, contactIds } = require('../services');
const { ownedUpload } = require('./uploads');

const str = (v, min, max, label) => { const s = String(v == null ? '' : v).trim(); if (s.length < min || s.length > max) throw bad(400, `${label} must be ${min}–${max} characters`); return s; };
const COLOR = /^#[0-9a-fA-F]{6}$/;
const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const makeCode = (n = 8) => Array.from({ length: n }, () => A[crypto.randomInt(A.length)]).join('');

module.exports = (app) => {
  const { fastify, io, guard, notify, online } = app;

  // ---------------------------------------------------------------- shared helpers
  const needCtx = async (serverId, uid) => { const c = await P.loadCtx(serverId, uid); if (!c) throw bad(404, 'Server not found'); return c; };
  const need = (ctx, perm) => { if (!P.has(ctx, perm)) throw bad(403, `Missing permission: ${perm}`); };
  const toServer = (s) => ({ _id: String(s._id), name: s.name, description: s.description, icon: s.icon || null, banner: s.banner || null, owner: String(s.owner), isPublic: s.isPublic, memberCount: s.memberCount, createdAt: s.createdAt });
  const toMember = (m, u) => ({ userId: String(m.user), username: u ? u.username : 'Unknown', color: u ? u.color : '#777', avatar: u && u.avatar || null, nickname: m.nickname || null, roles: m.roles.map(String), timeoutUntil: m.timeoutUntil || null, joinedAt: m.joinedAt, online: online.has(String(m.user)) });
  const emitServer = (sid, ev, payload) => io.to(`server:${sid}`).emit(ev, payload);

  /** Remove a user's sockets from a server's rooms (after kick/ban/leave/delete) and drop them from voice. */
  async function evictUser(serverId, userId) {
    const socks = await io.in(`user:${userId}`).fetchSockets();
    for (const s of socks) {
      s.leave(`server:${serverId}`);
      for (const r of s.rooms) if (r.startsWith('ch:') && (s.data.chServer || {})[r.slice(3)] === String(serverId)) s.leave(r);
    }
    if (app.voice) await app.voice.evictUser(serverId, userId).catch(() => {});
  }
  /** After any permission-affecting change, drop sockets that lost access to a channel room. */
  async function revalidate(serverId) {
    const socks = await io.in(`server:${serverId}`).fetchSockets();
    const chans = new Map((await Channel.find({ server: serverId }).lean()).map((c) => [String(c._id), c]));
    const ctxCache = new Map();
    for (const s of socks) {
      const uid = s.data.uid;
      if (!ctxCache.has(uid)) ctxCache.set(uid, await P.loadCtx(serverId, uid));
      const ctx = ctxCache.get(uid);
      for (const r of s.rooms) {
        if (!r.startsWith('ch:')) continue; const cid = r.slice(3); const ch = chans.get(cid);
        if (!ch) { if ((s.data.chServer || {})[cid] === String(serverId)) { s.leave(r); s.emit('channel:revoked', { channelId: cid }); } continue; }
        if (!ctx || !P.channelPerms(ctx, ch).has('VIEW_CHANNEL')) { s.leave(r); s.emit('channel:revoked', { channelId: cid }); }
      }
    }
    if (app.voice) app.voice.refreshServer(serverId).catch(() => {});
  }
  app.revalidate = revalidate; app.evictUser = evictUser;

  async function addMember(server, userId) {
    try { await ServerMember.create({ server: server._id, user: userId, roles: [] }); }
    catch (e) { if (e.code === 11000) return false; throw e; }
    await Server.updateOne({ _id: server._id }, { $inc: { memberCount: 1 } });
    io.in(`user:${userId}`).socketsJoin(`server:${server._id}`);
    const u = await User.findById(userId, 'username color avatar').lean();
    emitServer(server._id, 'server:member:joined', { serverId: String(server._id), member: toMember({ user: userId, roles: [], joinedAt: new Date() }, u) });
    return true;
  }

  async function unreadMap(ctx, channels) {
    const out = {};
    await Promise.all(channels.filter((c) => c.type !== 'voice').map(async (c) => {
      const since = (ctx.member.lastRead || {})[String(c._id)] || ctx.member.joinedAt;
      out[String(c._id)] = await Message.countDocuments({ roomId: c._id, createdAt: { $gt: new Date(since) }, sender: { $ne: ctx.userId }, deleted: { $ne: true } });
    }));
    return out;
  }

  // ---------------------------------------------------------------- servers CRUD
  fastify.get('/api/servers', { preHandler: guard }, async (req) => {
    const ms = await ServerMember.find({ user: req.user.id }).lean();
    const servers = await Server.find({ _id: { $in: ms.map((m) => m.server) } }).lean();
    const result = await Promise.all(servers.map(async (s) => {
      const ctx = await P.loadCtx(s._id, req.user.id); if (!ctx) return null;
      const chans = (await Channel.find({ server: s._id }).lean()).filter((c) => P.channelPerms(ctx, c).has('VIEW_CHANNEL'));
      const un = await unreadMap(ctx, chans);
      return { ...toServer(s), unread: Object.values(un).reduce((a, b) => a + b, 0) };
    }));
    return result.filter(Boolean);
  });

  fastify.get('/api/servers/discover', { preHandler: guard }, async (req) => {
    const q = String((req.query || {}).q || '').trim().slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const list = await Server.find({ isPublic: true, ...(q ? { name: { $regex: q, $options: 'i' } } : {}) }).sort({ memberCount: -1 }).limit(30).lean();
    const mine = new Set((await ServerMember.find({ user: req.user.id, server: { $in: list.map((s) => s._id) } }, 'server').lean()).map((m) => String(m.server)));
    return list.map((s) => ({ ...toServer(s), joined: mine.has(String(s._id)) }));
  });

  fastify.post('/api/servers', { preHandler: guard, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req) => {
    const b = req.body || {}; const uid = req.user.id;
    if ((await ServerMember.countDocuments({ user: uid })) >= 100) throw bad(400, 'You have reached the maximum number of servers');
    const doc = { name: str(b.name, 2, 60, 'Server name'), description: String(b.description || '').trim().slice(0, 300), owner: uid, isPublic: !!b.isPublic, memberCount: 1 };
    if (b.icon) doc.icon = (await ownedUpload(b.icon, uid, ['image'])).url;
    if (b.banner) doc.banner = (await ownedUpload(b.banner, uid, ['image'])).url;
    const server = await Server.create(doc);
    try {
      const roles = await Role.insertMany(P.DEFAULT_ROLES.map((r) => ({ ...r, server: server._id })));
      const ownerRole = roles.find((r) => r.system === 'owner');
      await ServerMember.create({ server: server._id, user: uid, roles: [ownerRole._id] });
      await Channel.insertMany([
        { server: server._id, name: 'welcome', type: 'announcement', description: 'Announcements from the team', position: 0 },
        { server: server._id, name: 'general', type: 'text', description: 'General chat', position: 1 },
        { server: server._id, name: 'General Voice', type: 'voice', description: 'Hang out', position: 2 }
      ]);
    } catch (e) { await Promise.all([Server.deleteOne({ _id: server._id }), Role.deleteMany({ server: server._id }), ServerMember.deleteMany({ server: server._id }), Channel.deleteMany({ server: server._id })]); throw e; }
    io.in(`user:${uid}`).socketsJoin(`server:${server._id}`);
    return toServer(server);
  });

  fastify.get('/api/servers/:id', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id);
    const all = await Channel.find({ server: ctx.server._id }).sort({ position: 1, _id: 1 }).lean();
    const visible = all.map((c) => ({ c, perms: P.channelPerms(ctx, c) })).filter((x) => x.perms.has('VIEW_CHANNEL'));
    const un = await unreadMap(ctx, visible.map((x) => x.c));
    const voice = app.voice ? await app.voice.participantsFor(visible.filter((x) => x.c.type === 'voice').map((x) => x.c._id)) : {};
    return {
      server: toServer(ctx.server), isOwner: ctx.isOwner, perms: [...ctx.perms], topPosition: ctx.isOwner ? 100000 : ctx.topPos,
      roles: ctx.roles.sort((a, b) => b.position - a.position).map(P.publicRole),
      channels: visible.map(({ c, perms }) => ({ ...P.publicChannel(c, perms), unread: un[String(c._id)] || 0, voice: voice[String(c._id)] || [],
        overwrites: P.has(ctx, 'MANAGE_CHANNELS') ? c.overwrites : undefined })),
      me: { roles: ctx.member.roles.map(String), nickname: ctx.member.nickname || null, timeoutUntil: ctx.member.timeoutUntil || null }
    };
  });

  fastify.patch('/api/servers/:id', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id); need(ctx, 'MANAGE_SERVER');
    const b = req.body || {}; const set = {}; const unset = {};
    if (b.name !== undefined) set.name = str(b.name, 2, 60, 'Server name');
    if (b.description !== undefined) set.description = String(b.description).trim().slice(0, 300);
    if (b.isPublic !== undefined) set.isPublic = !!b.isPublic;
    for (const k of ['icon', 'banner']) if (b[k] !== undefined) { if (b[k] === null) unset[k] = ''; else set[k] = (await ownedUpload(b[k], req.user.id, ['image'])).url; }
    const s = await Server.findByIdAndUpdate(ctx.server._id, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { new: true, runValidators: true }).lean();
    emitServer(s._id, 'server:updated', toServer(s));
    return toServer(s);
  });

  fastify.delete('/api/servers/:id', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id);
    if (!ctx.isOwner) throw bad(403, 'Only the owner can delete the server');
    if (String((req.body || {}).confirmName || '') !== ctx.server.name) throw bad(400, 'Type the server name exactly to confirm deletion');
    const sid = ctx.server._id;
    if (app.voice) await app.voice.endAll(sid).catch(() => {});
    emitServer(sid, 'server:deleted', { serverId: String(sid) });
    const chans = await Channel.find({ server: sid }, '_id').lean();
    await Promise.all([Message.deleteMany({ roomId: { $in: chans.map((c) => c._id) }, serverId: sid }), Channel.deleteMany({ server: sid }), Role.deleteMany({ server: sid }), ServerMember.deleteMany({ server: sid }),
      ServerBan.deleteMany({ server: sid }), Invitation.deleteMany({ server: sid }), Report.deleteMany({ server: sid }), VoiceSession.deleteMany({ server: sid }), Server.deleteOne({ _id: sid })]);
    io.in(`server:${sid}`).socketsLeave(`server:${sid}`);
    return { ok: true };
  });

  fastify.post('/api/servers/:id/leave', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id);
    if (ctx.isOwner) throw bad(400, 'Owners cannot leave. Transfer ownership or delete the server first.');
    await ServerMember.deleteOne({ server: ctx.server._id, user: req.user.id });
    await Server.updateOne({ _id: ctx.server._id }, { $inc: { memberCount: -1 } });
    await evictUser(ctx.server._id, req.user.id);
    emitServer(ctx.server._id, 'server:member:left', { serverId: String(ctx.server._id), userId: req.user.id });
    return { ok: true };
  });

  fastify.post('/api/servers/:id/transfer', { preHandler: guard, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id);
    if (!ctx.isOwner) throw bad(403, 'Only the owner can transfer ownership');
    const { userId, confirmName } = req.body || {};
    if (!isId(userId) || userId === req.user.id) throw bad(400, 'Choose another member');
    if (confirmName !== ctx.server.name) throw bad(400, 'Type the server name exactly to confirm the transfer');
    const target = await ServerMember.findOne({ server: ctx.server._id, user: userId });
    if (!target) throw bad(404, 'That user is not a member');
    const ownerRole = ctx.roles.find((r) => r.system === 'owner'); const adminRole = ctx.roles.find((r) => r.system === 'admin');
    await Server.updateOne({ _id: ctx.server._id }, { $set: { owner: userId } });
    await ServerMember.updateOne({ server: ctx.server._id, user: userId }, { $pull: { roles: adminRole._id } });
    await ServerMember.updateOne({ server: ctx.server._id, user: userId }, { $addToSet: { roles: ownerRole._id } });
    await ServerMember.updateOne({ server: ctx.server._id, user: req.user.id }, { $pull: { roles: ownerRole._id } });
    await ServerMember.updateOne({ server: ctx.server._id, user: req.user.id }, { $addToSet: { roles: adminRole._id } });
    emitServer(ctx.server._id, 'server:updated', { ...toServer(ctx.server), owner: userId });
    emitServer(ctx.server._id, 'server:refresh', { serverId: String(ctx.server._id) });
    notify(userId, { type: 'role', title: `You are now the owner of ${ctx.server.name}`, body: `${req.user.name} transferred ownership to you`, data: { serverId: String(ctx.server._id) } }).catch(() => {});
    revalidate(ctx.server._id).catch(() => {});
    return { ok: true };
  });

  // ---------------------------------------------------------------- members + moderation
  fastify.get('/api/servers/:id/members', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id);
    const after = (req.query || {}).after; const limit = Math.min(Number((req.query || {}).limit) || 100, 200);
    const list = await ServerMember.find({ server: ctx.server._id, ...(isId(after) ? { _id: { $gt: after } } : {}) }).sort({ _id: 1 }).limit(limit).lean();
    const users = await User.find({ _id: { $in: list.map((m) => m.user) } }, 'username color avatar').lean();
    const uMap = new Map(users.map((u) => [String(u._id), u]));
    return { members: list.map((m) => toMember(m, uMap.get(String(m.user)))), next: list.length === limit ? String(list[list.length - 1]._id) : null };
  });

  /** Shared guard for actions against another member: permission + hierarchy + never the owner. */
  async function targetCtx(req, perm) {
    const ctx = await needCtx(req.params.id, req.user.id); need(ctx, perm);
    const uid = req.params.uid; if (!isId(uid)) throw bad(404, 'Member not found');
    if (uid === req.user.id) throw bad(400, 'You cannot do that to yourself');
    const t = await P.loadCtx(ctx.server._id, uid); if (!t) throw bad(404, 'Member not found');
    if (t.isOwner) throw bad(403, 'The server owner cannot be targeted');
    if (!P.outranks(ctx, t)) throw bad(403, 'You can only manage members below your highest role');
    return { ctx, t };
  }
  const modNotify = (uid, ctx, title, body) => notify(uid, { type: 'moderation', title, body, data: { serverId: String(ctx.server._id) } }).catch(() => {});

  fastify.post('/api/servers/:id/members/:uid/kick', { preHandler: guard }, async (req) => {
    const { ctx } = await targetCtx(req, 'KICK_MEMBERS');
    await ServerMember.deleteOne({ server: ctx.server._id, user: req.params.uid });
    await Server.updateOne({ _id: ctx.server._id }, { $inc: { memberCount: -1 } });
    await evictUser(ctx.server._id, req.params.uid);
    io.to(`user:${req.params.uid}`).emit('server:removed', { serverId: String(ctx.server._id), reason: 'kicked' });
    emitServer(ctx.server._id, 'server:member:left', { serverId: String(ctx.server._id), userId: req.params.uid });
    modNotify(req.params.uid, ctx, `You were removed from ${ctx.server.name}`, String((req.body || {}).reason || '').slice(0, 200));
    return { ok: true };
  });

  fastify.post('/api/servers/:id/members/:uid/ban', { preHandler: guard }, async (req) => {
    const { ctx } = await targetCtx(req, 'BAN_MEMBERS');
    await ServerBan.updateOne({ server: ctx.server._id, user: req.params.uid }, { $set: { by: req.user.id, reason: String((req.body || {}).reason || '').slice(0, 200) } }, { upsert: true });
    if ((await ServerMember.deleteOne({ server: ctx.server._id, user: req.params.uid })).deletedCount) await Server.updateOne({ _id: ctx.server._id }, { $inc: { memberCount: -1 } });
    await evictUser(ctx.server._id, req.params.uid);
    io.to(`user:${req.params.uid}`).emit('server:removed', { serverId: String(ctx.server._id), reason: 'banned' });
    emitServer(ctx.server._id, 'server:member:left', { serverId: String(ctx.server._id), userId: req.params.uid });
    modNotify(req.params.uid, ctx, `You were banned from ${ctx.server.name}`, String((req.body || {}).reason || '').slice(0, 200));
    return { ok: true };
  });

  fastify.get('/api/servers/:id/bans', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id); need(ctx, 'BAN_MEMBERS');
    const bans = await ServerBan.find({ server: ctx.server._id }).sort({ createdAt: -1 }).limit(200).lean();
    const users = await User.find({ _id: { $in: bans.map((b) => b.user) } }, 'username color').lean(); const uMap = new Map(users.map((u) => [String(u._id), u]));
    return bans.map((b) => ({ userId: String(b.user), username: (uMap.get(String(b.user)) || {}).username || 'Unknown', reason: b.reason || '', createdAt: b.createdAt }));
  });
  fastify.delete('/api/servers/:id/bans/:uid', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id); need(ctx, 'BAN_MEMBERS');
    await ServerBan.deleteOne({ server: ctx.server._id, user: isId(req.params.uid) ? req.params.uid : null });
    return { ok: true };
  });

  fastify.post('/api/servers/:id/members/:uid/timeout', { preHandler: guard }, async (req) => {
    const { ctx } = await targetCtx(req, 'TIMEOUT_MEMBERS');
    const minutes = Math.max(0, Math.min(40320, Math.floor(Number((req.body || {}).minutes) || 0)));
    const until = minutes ? new Date(Date.now() + minutes * 60000) : null;
    await ServerMember.updateOne({ server: ctx.server._id, user: req.params.uid }, until ? { $set: { timeoutUntil: until } } : { $unset: { timeoutUntil: '' } });
    emitServer(ctx.server._id, 'server:member:updated', { serverId: String(ctx.server._id), userId: req.params.uid, timeoutUntil: until });
    io.to(`user:${req.params.uid}`).emit('server:refresh', { serverId: String(ctx.server._id) });
    modNotify(req.params.uid, ctx, until ? `You were timed out in ${ctx.server.name}` : `Your timeout in ${ctx.server.name} was lifted`, until ? `For ${minutes} minute(s)` : '');
    if (app.voice) app.voice.refreshUser(ctx.server._id, req.params.uid).catch(() => {});
    return { ok: true, timeoutUntil: until };
  });

  fastify.patch('/api/servers/:id/members/:uid', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id); const uid = req.params.uid;
    if (!isId(uid)) throw bad(404, 'Member not found');
    const nick = String((req.body || {}).nickname || '').trim().slice(0, 32);
    if (uid !== req.user.id) {
      need(ctx, 'MANAGE_MEMBERS'); const t = await P.loadCtx(ctx.server._id, uid);
      if (!t) throw bad(404, 'Member not found'); if (!P.outranks(ctx, t)) throw bad(403, 'You can only manage members below your highest role');
    }
    await ServerMember.updateOne({ server: ctx.server._id, user: uid }, nick ? { $set: { nickname: nick } } : { $unset: { nickname: '' } });
    emitServer(ctx.server._id, 'server:member:updated', { serverId: String(ctx.server._id), userId: uid, nickname: nick || null });
    return { ok: true };
  });

  // ---------------------------------------------------------------- roles
  const roleBody = (b, ctx, existing) => {
    const out = {};
    if (b.name !== undefined) out.name = str(b.name, 1, 32, 'Role name');
    if (b.color !== undefined) { if (!COLOR.test(b.color)) throw bad(400, 'Invalid color'); out.color = b.color; }
    if (b.permissions !== undefined) {
      if (!P.validPerms(b.permissions)) throw bad(400, 'Unknown permission');
      const next = [...new Set(b.permissions)]; const prev = existing ? existing.permissions : [];
      const added = next.filter((p) => !prev.includes(p));
      if (!P.canGrant(ctx, added)) throw bad(403, 'You cannot grant permissions you do not have');
      out.permissions = next;
    }
    return out;
  };

  fastify.post('/api/servers/:id/roles', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id); need(ctx, 'MANAGE_ROLES');
    if ((await Role.countDocuments({ server: ctx.server._id })) >= 50) throw bad(400, 'Role limit reached');
    const b = req.body || {}; str(b.name, 1, 32, 'Role name'); const data = roleBody({ color: '#99aab5', permissions: [], ...b }, ctx, null);
    const top = ctx.isOwner ? 999 : ctx.topPos;
    const position = Math.max(1, Math.min(top - 1, Number.isFinite(Number(b.position)) ? Number(b.position) : top - 1));
    const r = await Role.create({ ...data, server: ctx.server._id, position, system: null });
    emitServer(ctx.server._id, 'server:roles', { serverId: String(ctx.server._id) });
    return P.publicRole(r);
  });

  fastify.patch('/api/servers/:id/roles/:rid', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id); need(ctx, 'MANAGE_ROLES');
    const role = isId(req.params.rid) && await Role.findOne({ _id: req.params.rid, server: ctx.server._id }).lean(); if (!role) throw bad(404, 'Role not found');
    if (!P.canManageRole(ctx, role)) throw bad(403, 'You can only edit roles below your highest role');
    const b = req.body || {}; const set = roleBody(b, ctx, role);
    if (b.position !== undefined && role.system !== 'member') {
      const pos = Math.floor(Number(b.position)); const top = ctx.isOwner ? 999 : ctx.topPos - 1;
      if (!Number.isFinite(pos) || pos < 1) throw bad(400, 'Invalid position'); set.position = Math.min(pos, top);
    }
    const r = await Role.findByIdAndUpdate(role._id, { $set: set }, { new: true }).lean();
    emitServer(ctx.server._id, 'server:roles', { serverId: String(ctx.server._id) });
    revalidate(ctx.server._id).catch(() => {});
    return P.publicRole(r);
  });

  fastify.delete('/api/servers/:id/roles/:rid', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id); need(ctx, 'MANAGE_ROLES');
    const role = isId(req.params.rid) && await Role.findOne({ _id: req.params.rid, server: ctx.server._id }).lean(); if (!role) throw bad(404, 'Role not found');
    if (role.system) throw bad(400, 'Built-in roles cannot be deleted');
    if (!P.canManageRole(ctx, role)) throw bad(403, 'You can only delete roles below your highest role');
    await Role.deleteOne({ _id: role._id });
    await ServerMember.updateMany({ server: ctx.server._id }, { $pull: { roles: role._id } });
    await Channel.updateMany({ server: ctx.server._id }, { $pull: { overwrites: { targetType: 'role', targetId: role._id } } });
    emitServer(ctx.server._id, 'server:roles', { serverId: String(ctx.server._id) });
    revalidate(ctx.server._id).catch(() => {});
    return { ok: true };
  });

  fastify.put('/api/servers/:id/members/:uid/roles', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id); need(ctx, 'MANAGE_ROLES');
    const uid = req.params.uid; if (!isId(uid)) throw bad(404, 'Member not found');
    const t = await P.loadCtx(ctx.server._id, uid); if (!t) throw bad(404, 'Member not found');
    if (t.isOwner) throw bad(403, "The owner's roles cannot be changed");
    if (uid !== req.user.id && !P.outranks(ctx, t)) throw bad(403, 'You can only manage members below your highest role');
    const wanted = (Array.isArray((req.body || {}).roles) ? req.body.roles : []).filter(isId).map(String);
    const byId = ctx.byId; const current = t.member.roles.map(String);
    for (const id of wanted) if (!byId.has(id)) throw bad(400, 'Unknown role');
    const changed = [...wanted.filter((x) => !current.includes(x)), ...current.filter((x) => !wanted.includes(x))];
    for (const id of changed) {
      const r = byId.get(id) || ctx.roles.find((x) => String(x._id) === id);
      if (!r) continue;
      if (r.system === 'owner' || r.system === 'member') throw bad(400, `The ${r.system} role cannot be assigned manually`);
      if (!P.canManageRole(ctx, r)) throw bad(403, `You cannot assign or remove the "${r.name}" role`);
      if (wanted.includes(id) && !P.canGrant(ctx, r.permissions)) throw bad(403, 'You cannot grant permissions you do not have'); // anti-escalation
    }
    await ServerMember.updateOne({ server: ctx.server._id, user: uid }, { $set: { roles: wanted } });
    emitServer(ctx.server._id, 'server:member:updated', { serverId: String(ctx.server._id), userId: uid, roles: wanted });
    io.to(`user:${uid}`).emit('server:refresh', { serverId: String(ctx.server._id) });
    if (changed.length && uid !== req.user.id) {
      const names = wanted.map((id) => (byId.get(id) || {}).name).filter(Boolean).join(', ') || 'no extra roles';
      notify(uid, { type: 'role', title: `Your roles changed in ${ctx.server.name}`, body: `You now have: ${names}`, data: { serverId: String(ctx.server._id) } }).catch(() => {});
    }
    revalidate(ctx.server._id).catch(() => {});
    return { ok: true, roles: wanted };
  });

  // ---------------------------------------------------------------- invitations
  const invPublic = (i) => ({ code: i.code, uses: i.uses, maxUses: i.maxUses, expiresAt: i.expiresAt || null, createdBy: String(i.createdBy), createdAt: i.createdAt, targeted: !!i.targetUser });
  fastify.post('/api/servers/:id/invites', { preHandler: guard, config: { rateLimit: { max: 30, timeWindow: '1 hour' } } }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id); need(ctx, 'CREATE_INVITES');
    const b = req.body || {}; const hours = Math.max(0, Math.min(720, Number(b.expiresInHours) || 0));
    const inv = await Invitation.create({ server: ctx.server._id, code: makeCode(), createdBy: req.user.id, maxUses: Math.max(0, Math.min(1000, Math.floor(Number(b.maxUses) || 0))), expiresAt: hours ? new Date(Date.now() + hours * 3600e3) : undefined });
    return invPublic(inv);
  });
  fastify.get('/api/servers/:id/invites', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id);
    const manage = P.has(ctx, 'MANAGE_INVITES'); if (!manage) need(ctx, 'CREATE_INVITES');
    const list = await Invitation.find({ server: ctx.server._id, revoked: false, targetUser: { $exists: false }, ...(manage ? {} : { createdBy: req.user.id }) }).sort({ createdAt: -1 }).limit(100).lean();
    return list.filter((i) => !i.expiresAt || i.expiresAt > new Date()).map(invPublic);
  });
  fastify.delete('/api/servers/:id/invites/:code', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id);
    const inv = await Invitation.findOne({ server: ctx.server._id, code: String(req.params.code) }).lean(); if (!inv) throw bad(404, 'Invite not found');
    if (!P.has(ctx, 'MANAGE_INVITES') && String(inv.createdBy) !== req.user.id) throw bad(403, 'Missing permission: MANAGE_INVITES');
    await Invitation.updateOne({ _id: inv._id }, { $set: { revoked: true } });
    return { ok: true };
  });
  fastify.post('/api/servers/:id/invite-user', { preHandler: guard, config: { rateLimit: { max: 30, timeWindow: '1 hour' } } }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id); need(ctx, 'CREATE_INVITES');
    const target = (req.body || {}).userId; if (!isId(target) || target === req.user.id) throw bad(400, 'Choose a user');
    if (!(await User.exists({ _id: target }))) throw bad(404, 'User not found');
    if (await ServerMember.exists({ server: ctx.server._id, user: target })) throw bad(409, 'Already a member');
    if (await ServerBan.exists({ server: ctx.server._id, user: target })) throw bad(403, 'That user is banned');
    const inv = await Invitation.create({ server: ctx.server._id, code: makeCode(), createdBy: req.user.id, maxUses: 1, targetUser: target, expiresAt: new Date(Date.now() + 7 * 864e5) });
    notify(target, { type: 'server_invite', title: `${req.user.name} invited you to ${ctx.server.name}`, body: ctx.server.description || 'Tap to join', data: { serverId: String(ctx.server._id), code: inv.code, serverName: ctx.server.name, url: `/?invite=${inv.code}` } }).catch(() => {});
    return { ok: true };
  });
  fastify.get('/api/invites/:code', { preHandler: guard }, async (req) => {
    const inv = await Invitation.findOne({ code: String(req.params.code).slice(0, 16) }).lean();
    const ok = inv && !inv.revoked && (!inv.expiresAt || inv.expiresAt > new Date()) && (!inv.maxUses || inv.uses < inv.maxUses) && (!inv.targetUser || String(inv.targetUser) === req.user.id);
    if (!ok) throw bad(404, 'This invite is invalid or has expired');
    const s = await Server.findById(inv.server).lean(); if (!s) throw bad(404, 'This invite is invalid or has expired');
    return { server: { _id: String(s._id), name: s.name, description: s.description, icon: s.icon || null, memberCount: s.memberCount }, joined: !!(await ServerMember.exists({ server: s._id, user: req.user.id })) };
  });
  fastify.post('/api/servers/join', { preHandler: guard, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req) => {
    const code = String((req.body || {}).code || '').trim().replace(/^.*[?&/]invite=|^.*\/invite\//, '').slice(0, 16);
    const inv = await Invitation.findOne({ code }).lean();
    if (!inv || inv.revoked || (inv.expiresAt && inv.expiresAt <= new Date()) || (inv.targetUser && String(inv.targetUser) !== req.user.id)) throw bad(404, 'This invite is invalid or has expired');
    const server = await Server.findById(inv.server).lean(); if (!server) throw bad(404, 'This invite is invalid or has expired');
    if (await ServerBan.exists({ server: server._id, user: req.user.id })) throw bad(403, 'You are banned from this server');
    if (await ServerMember.exists({ server: server._id, user: req.user.id })) return toServer(server);
    // Atomically consume one use (guards against races on limited invites)
    const claimed = inv.maxUses ? await Invitation.findOneAndUpdate({ _id: inv._id, revoked: false, uses: { $lt: inv.maxUses } }, { $inc: { uses: 1 } }) : await Invitation.findOneAndUpdate({ _id: inv._id, revoked: false }, { $inc: { uses: 1 } });
    if (!claimed) throw bad(410, 'This invite has reached its maximum uses');
    await addMember(server, req.user.id);
    return toServer(await Server.findById(server._id).lean());
  });
  fastify.post('/api/servers/:id/join', { preHandler: guard, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req) => {
    const s = isId(req.params.id) && await Server.findById(req.params.id).lean();
    if (!s || !s.isPublic) throw bad(404, 'Server not found or not public');
    if (await ServerBan.exists({ server: s._id, user: req.user.id })) throw bad(403, 'You are banned from this server');
    await addMember(s, req.user.id);
    return toServer(await Server.findById(s._id).lean());
  });

  // user search (for inviting people / starting calls)
  fastify.get('/api/users/search', { preHandler: guard, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const q = String((req.query || {}).q || '').trim().slice(0, 24).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (q.length < 2) return [];
    const list = await User.find({ username: { $regex: `^${q}`, $options: 'i' }, _id: { $ne: req.user.id } }, 'username color avatar').limit(10).lean();
    return list.map((u) => ({ id: String(u._id), username: u.username, color: u.color, avatar: u.avatar || null }));
  });

  // ---------------------------------------------------------------- reports (moderation)
  fastify.get('/api/servers/:id/reports', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id); need(ctx, 'HANDLE_REPORTS');
    const status = ['open', 'resolved', 'dismissed'].includes((req.query || {}).status) ? req.query.status : 'open';
    const list = await Report.find({ server: ctx.server._id, status }).sort({ createdAt: -1 }).limit(100).lean();
    const users = await User.find({ _id: { $in: list.map((r) => r.reporter) } }, 'username').lean(); const uMap = new Map(users.map((u) => [String(u._id), u.username]));
    return list.map((r) => ({ _id: String(r._id), channel: String(r.channel), message: String(r.message), reporter: uMap.get(String(r.reporter)) || 'Unknown', reason: r.reason, snapshot: r.snapshot, status: r.status, createdAt: r.createdAt }));
  });
  fastify.patch('/api/servers/:id/reports/:rid', { preHandler: guard }, async (req) => {
    const ctx = await needCtx(req.params.id, req.user.id); need(ctx, 'HANDLE_REPORTS');
    const status = (req.body || {}).status; if (!['resolved', 'dismissed'].includes(status)) throw bad(400, 'Invalid status');
    const r = await Report.findOneAndUpdate({ _id: isId(req.params.rid) ? req.params.rid : null, server: ctx.server._id }, { $set: { status, handledBy: req.user.id } }, { new: true });
    if (!r) throw bad(404, 'Report not found'); return { ok: true };
  });

  app.access = { needCtx, need, toServer, toMember, emitServer, revalidate, addMember };
};
