const m = require('mongoose');
const { Schema } = m;

const User = m.model('User', new Schema({
  username: { type: String, unique: true, required: true, trim: true },
  email: { type: String, unique: true, required: true, lowercase: true, trim: true },
  password: { type: String, required: true },
  color: { type: String, default: '#7c5cff' },
  // Phase 2 (additive)
  avatar: { type: String },
  bio: { type: String, maxlength: 200, default: '' },
  lastSeen: { type: Date }
}, { timestamps: true }));

const roomSchema = new Schema({
  name: { type: String, required: true, trim: true },
  code: { type: String, unique: true },
  owner: { type: Schema.Types.ObjectId, ref: 'User' },
  members: [{ type: Schema.Types.ObjectId, ref: 'User' }]
}, { timestamps: true });
roomSchema.index({ members: 1 });
const Room = m.model('Room', roomSchema);

const msgSchema = new Schema({
  roomId: { type: Schema.Types.ObjectId, required: true },
  sender: String, name: String, color: String,
  type: { type: String, default: 'text' },
  text: String, media: String, duration: Number,
  replyTo: { id: String, name: String, text: String },
  reactions: { type: Schema.Types.Mixed, default: {} },
  // Message deletion (additive; existing documents simply lack these fields).
  deleted: { type: Boolean, default: false },   // "Delete for everyone"
  deletedFor: { type: [String], default: [] },  // "Delete for me" (user ids)
  // Phase 2 (additive): server channel messages reuse this collection (roomId = channel id)
  serverId: { type: Schema.Types.ObjectId },
  pinned: { type: Boolean, default: false },
  pinnedAt: Date, pinnedBy: String
}, { timestamps: true, minimize: false });
msgSchema.index({ roomId: 1, createdAt: -1 });
const Message = m.model('Message', msgSchema);



// ===================================================== Phase 2 =====================================================
const oid = Schema.Types.ObjectId;
const mk = (name, def, opts, indexes = []) => { const sc = new Schema(def, { timestamps: true, ...opts }); indexes.forEach(([f, o]) => sc.index(f, o)); return m.model(name, sc); };

// ---- uploads (lets us verify a user only attaches media they uploaded) ----
const Upload = mk('Upload', {
  owner: { type: oid, ref: 'User', required: true }, url: { type: String, required: true }, storageId: String,
  resourceType: String, kind: { type: String, enum: ['image', 'video'] }, mime: String, size: Number, purpose: String
}, {}, [[{ url: 1 }, { unique: true }], [{ owner: 1, createdAt: -1 }]]);

// ---- stories ----
const Story = mk('Story', {
  author: { type: oid, ref: 'User', required: true },
  type: { type: String, enum: ['photo', 'video', 'text'], required: true },
  media: String, mediaId: String, mediaResource: String, thumb: String,
  text: { type: String, maxlength: 700, default: '' }, caption: { type: String, maxlength: 300, default: '' },
  background: { type: String, default: '#7c5cff' },
  privacy: { type: String, enum: ['contacts', 'selected', 'except'], default: 'contacts' },
  audience: [{ type: oid }],               // selected: only these; except: everyone but these
  expiresAt: { type: Date, required: true },
  viewCount: { type: Number, default: 0 }
}, {}, [[{ author: 1, expiresAt: -1 }], [{ expiresAt: 1 }]]);

const StoryView = mk('StoryView', {
  story: { type: oid, ref: 'Story', required: true }, viewer: { type: oid, ref: 'User', required: true },
  author: { type: oid, required: true }, reaction: String, viewedAt: { type: Date, default: Date.now }
}, {}, [[{ story: 1, viewer: 1 }, { unique: true }], [{ viewer: 1, author: 1 }]]);

const StoryReply = mk('StoryReply', {
  story: { type: oid, ref: 'Story', required: true }, from: { type: oid, ref: 'User', required: true },
  author: { type: oid, required: true }, text: { type: String, maxlength: 500, required: true }
}, {}, [[{ story: 1, createdAt: 1 }]]);

// ---- servers ----
const Server = mk('Server', {
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
  description: { type: String, maxlength: 300, default: '' },
  icon: String, banner: String,
  owner: { type: oid, ref: 'User', required: true },
  isPublic: { type: Boolean, default: false },
  memberCount: { type: Number, default: 1 }
}, {}, [[{ owner: 1 }], [{ isPublic: 1, memberCount: -1 }], [{ name: 'text' }]]);

const Role = mk('Role', {
  server: { type: oid, ref: 'Server', required: true },
  name: { type: String, required: true, trim: true, maxlength: 32 },
  color: { type: String, default: '#99aab5' },
  position: { type: Number, default: 1 },     // higher = more powerful (hierarchy)
  permissions: { type: [String], default: [] },
  system: { type: String, enum: ['owner', 'admin', 'moderator', 'member', null], default: null }
}, {}, [[{ server: 1, position: -1 }]]);

const overwriteSchema = new Schema({
  targetType: { type: String, enum: ['role', 'member'], required: true }, targetId: { type: oid, required: true },
  allow: { type: [String], default: [] }, deny: { type: [String], default: [] }
}, { _id: false });
const Channel = mk('Channel', {
  server: { type: oid, ref: 'Server', required: true },
  name: { type: String, required: true, trim: true, maxlength: 40 },
  type: { type: String, enum: ['text', 'voice', 'announcement'], default: 'text' },
  description: { type: String, maxlength: 300, default: '' },
  position: { type: Number, default: 0 },
  userLimit: { type: Number, default: 0, min: 0, max: 99 },   // voice capacity, 0 = unlimited
  slowmodeSeconds: { type: Number, default: 0, min: 0, max: 21600 },
  overwrites: { type: [overwriteSchema], default: [] }
}, {}, [[{ server: 1, position: 1 }]]);

const ServerMember = mk('ServerMember', {
  server: { type: oid, ref: 'Server', required: true }, user: { type: oid, ref: 'User', required: true },
  roles: [{ type: oid }], nickname: { type: String, maxlength: 32 },
  timeoutUntil: Date, joinedAt: { type: Date, default: Date.now },
  lastRead: { type: Schema.Types.Mixed, default: {} }          // { [channelId]: ISO date }
}, { minimize: false }, [[{ server: 1, user: 1 }, { unique: true }], [{ user: 1 }], [{ server: 1, joinedAt: 1 }]]);

const ServerBan = mk('ServerBan', {
  server: { type: oid, required: true }, user: { type: oid, required: true }, by: oid, reason: { type: String, maxlength: 200 }
}, {}, [[{ server: 1, user: 1 }, { unique: true }]]);

const Invitation = mk('Invitation', {
  server: { type: oid, ref: 'Server', required: true }, code: { type: String, required: true, unique: true },
  createdBy: { type: oid, required: true }, maxUses: { type: Number, default: 0 }, uses: { type: Number, default: 0 },
  expiresAt: Date, revoked: { type: Boolean, default: false }, targetUser: oid
}, {}, [[{ server: 1, createdAt: -1 }]]);

const Report = mk('Report', {
  server: { type: oid, required: true }, channel: { type: oid, required: true }, message: { type: oid, required: true },
  reporter: { type: oid, required: true }, reason: { type: String, maxlength: 300 },
  snapshot: { name: String, text: String }, status: { type: String, enum: ['open', 'resolved', 'dismissed'], default: 'open' }, handledBy: oid
}, {}, [[{ server: 1, status: 1, createdAt: -1 }]]);

const VoiceSession = mk('VoiceSession', {
  server: { type: oid, required: true }, channel: { type: oid, required: true }, user: { type: oid, ref: 'User', required: true },
  socketId: String, joinedAt: { type: Date, default: Date.now }, lastSeen: { type: Date, default: Date.now }, leftAt: Date,
  muted: { type: Boolean, default: false }, deafened: { type: Boolean, default: false }, serverMuted: { type: Boolean, default: false }, serverDeafened: { type: Boolean, default: false },
  active: { type: Boolean, default: true }
}, {}, [[{ channel: 1, active: 1 }], [{ user: 1, active: 1 }], [{ active: 1, lastSeen: 1 }]]);

const CallHistory = mk('CallHistory', {
  caller: { type: oid, ref: 'User', required: true }, callee: { type: oid, ref: 'User', required: true },
  type: { type: String, enum: ['audio', 'video'], required: true },
  status: { type: String, enum: ['ringing', 'accepted', 'rejected', 'missed', 'ended', 'cancelled', 'busy', 'failed'], default: 'ringing' },
  answeredAt: Date, endedAt: Date, duration: { type: Number, default: 0 }, endedBy: oid
}, {}, [[{ caller: 1, createdAt: -1 }], [{ callee: 1, createdAt: -1 }]]);

const Notification = mk('Notification', {
  user: { type: oid, ref: 'User', required: true },
  type: { type: String, required: true }, // story | server_invite | channel_message | voice | call | role | moderation | system
  title: { type: String, maxlength: 120 }, body: { type: String, maxlength: 300 },
  data: { type: Schema.Types.Mixed, default: {} }, count: { type: Number, default: 1 }, read: { type: Boolean, default: false }
}, { minimize: false }, [[{ user: 1, createdAt: -1 }], [{ user: 1, read: 1 }]]);

const PushSubscription = mk('PushSubscription', {
  user: { type: oid, ref: 'User', required: true }, endpoint: { type: String, required: true, unique: true }, keys: { p256dh: String, auth: String }
}, {}, [[{ user: 1 }]]);

const models = { User, Room, Message, Upload, Story, StoryView, StoryReply, Server, Role, Channel, ServerMember, ServerBan, Invitation, Report, VoiceSession, CallHistory, Notification, PushSubscription };
module.exports = models;
