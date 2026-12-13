// Role-based access control. ALL checks run server-side; the client only mirrors the result for UI hints.
const { Server, Role, Channel, ServerMember } = require('./models');

const ALL = [
  'ADMINISTRATOR',
  'VIEW_CHANNEL', 'READ_HISTORY', 'SEND_MESSAGES', 'ATTACH_FILES', 'ADD_REACTIONS',
  'CONNECT', 'SPEAK', 'VIDEO', 'STREAM',
  'MANAGE_MESSAGES', 'PIN_MESSAGES', 'MUTE_MEMBERS',
  'MANAGE_CHANNELS', 'MANAGE_SERVER', 'MANAGE_ROLES', 'MANAGE_INVITES', 'CREATE_INVITES',
  'KICK_MEMBERS', 'BAN_MEMBERS', 'TIMEOUT_MEMBERS', 'MANAGE_MEMBERS', 'HANDLE_REPORTS'
];
// Permissions that may appear in channel overrides (server-wide powers can't be set per channel).
const CHANNEL_PERMS = ['VIEW_CHANNEL', 'READ_HISTORY', 'SEND_MESSAGES', 'ATTACH_FILES', 'ADD_REACTIONS', 'CONNECT', 'SPEAK', 'VIDEO', 'STREAM', 'MANAGE_MESSAGES', 'PIN_MESSAGES', 'MUTE_MEMBERS'];

const MEMBER = ['VIEW_CHANNEL', 'READ_HISTORY', 'SEND_MESSAGES', 'ATTACH_FILES', 'ADD_REACTIONS', 'CONNECT', 'SPEAK', 'VIDEO', 'STREAM', 'CREATE_INVITES'];
const MODERATOR = [...MEMBER, 'MANAGE_MESSAGES', 'PIN_MESSAGES', 'TIMEOUT_MEMBERS', 'KICK_MEMBERS', 'MUTE_MEMBERS', 'HANDLE_REPORTS'];
const ADMIN = [...MODERATOR, 'MANAGE_SERVER', 'MANAGE_CHANNELS', 'MANAGE_ROLES', 'MANAGE_INVITES', 'BAN_MEMBERS', 'MANAGE_MEMBERS'];
const DEFAULT_ROLES = [
  { name: 'Owner', system: 'owner', position: 1000, color: '#f5c542', permissions: ALL },
  { name: 'Admin', system: 'admin', position: 300, color: '#22d3ee', permissions: ADMIN },
  { name: 'Moderator', system: 'moderator', position: 200, color: '#34d399', permissions: MODERATOR },
  { name: 'Member', system: 'member', position: 0, color: '#99aab5', permissions: MEMBER }
];
const validPerms = (arr, allowed = ALL) => Array.isArray(arr) && arr.every((p) => typeof p === 'string' && allowed.includes(p));

/** Load everything needed to authorise `userId` inside `serverId`. Returns null if the user is not a member. */
async function loadCtx(serverId, userId) {
  if (!/^[0-9a-f]{24}$/i.test(String(serverId))) return null;
  const [server, member] = await Promise.all([Server.findById(serverId).lean(), ServerMember.findOne({ server: serverId, user: userId }).lean()]);
  if (!server || !member) return null;
  const roles = await Role.find({ server: serverId }).lean();
  const byId = new Map(roles.map((r) => [String(r._id), r]));
  const base = roles.find((r) => r.system === 'member');
  const mine = [...new Set([...(base ? [String(base._id)] : []), ...member.roles.map(String)])].map((id) => byId.get(id)).filter(Boolean);
  const isOwner = String(server.owner) === String(userId);
  const perms = new Set();
  if (isOwner) ALL.forEach((p) => perms.add(p));
  else mine.forEach((r) => r.permissions.forEach((p) => perms.add(p)));
  if (perms.has('ADMINISTRATOR')) ALL.forEach((p) => perms.add(p));
  const topPos = isOwner ? Infinity : Math.max(0, ...mine.map((r) => r.position));
  return { server, member, roles, byId, base, mine, isOwner, perms, topPos, userId: String(userId) };
}
const has = (ctx, p) => ctx.perms.has(p);
const timedOut = (ctx) => !!(ctx.member.timeoutUntil && new Date(ctx.member.timeoutUntil) > new Date());

/** Effective permissions of the member inside one channel (role overrides first, then member override). */
function channelPerms(ctx, channel) {
  if (ctx.isOwner || ctx.perms.has('ADMINISTRATOR')) return new Set(ALL);
  const p = new Set(ctx.perms);
  const ow = channel.overwrites || [];
  const roleIds = new Set(ctx.mine.map((r) => String(r._id)));
  const mineRole = ow.filter((o) => o.targetType === 'role' && roleIds.has(String(o.targetId)));
  mineRole.forEach((o) => o.deny.forEach((x) => p.delete(x)));
  mineRole.forEach((o) => o.allow.forEach((x) => p.add(x)));
  const me = ow.find((o) => o.targetType === 'member' && String(o.targetId) === ctx.userId);
  if (me) { me.deny.forEach((x) => p.delete(x)); me.allow.forEach((x) => p.add(x)); }
  if (!p.has('VIEW_CHANNEL')) return new Set(); // cannot see → no access at all
  if (timedOut(ctx)) ['SEND_MESSAGES', 'ATTACH_FILES', 'ADD_REACTIONS', 'SPEAK', 'VIDEO', 'STREAM'].forEach((x) => p.delete(x));
  return p;
}

/** Context + channel + effective perms in one call. Returns null when the user can't even see the channel. */
async function channelAccess(channelId, userId) {
  if (!/^[0-9a-f]{24}$/i.test(String(channelId))) return null;
  const channel = await Channel.findById(channelId).lean();
  if (!channel) return null;
  const ctx = await loadCtx(channel.server, userId);
  if (!ctx) return null;
  const perms = channelPerms(ctx, channel);
  if (!perms.has('VIEW_CHANNEL')) return null;
  return { ctx, channel, perms };
}

/** Hierarchy: may `actor` act on `target` (a loaded ctx of the other member)? The owner can never be targeted. */
const outranks = (actor, target) => !target.isOwner && (actor.isOwner || actor.topPos > target.topPos);
/** A role may be managed (edited / assigned) only if it sits strictly below the actor's top role. */
const canManageRole = (actor, role) => role.system !== 'owner' && (actor.isOwner || role.position < actor.topPos);
/** Prevent escalation: an actor can only hand out permissions they hold themselves. */
const canGrant = (actor, perms) => actor.isOwner || perms.every((p) => actor.perms.has(p));

const publicRole = (r) => ({ _id: String(r._id), name: r.name, color: r.color, position: r.position, permissions: r.permissions, system: r.system || null });
const publicChannel = (c, perms) => ({
  _id: String(c._id), server: String(c.server), name: c.name, type: c.type, description: c.description, position: c.position,
  userLimit: c.userLimit, slowmodeSeconds: c.slowmodeSeconds, perms: [...perms]
});

module.exports = { ALL, CHANNEL_PERMS, DEFAULT_ROLES, validPerms, loadCtx, has, channelPerms, channelAccess, outranks, canManageRole, canGrant, publicRole, publicChannel, timedOut };
