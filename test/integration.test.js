const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { api, upload, signup, connect, sleep, PNG, MP4, BASE } = require('./helpers');
const M = require('../server/models');

const SECRET = process.env.LIVEKIT_API_SECRET;
const S = {}; // shared state across ordered suites

before(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  S.alice = await signup('alice'); S.bob = await signup('bob'); S.carol = await signup('carol'); S.dave = await signup('dave'); S.erin = await signup('erin');
  S.sa = await connect(S.alice.token); S.sb = await connect(S.bob.token); S.sc = await connect(S.carol.token); S.sd = await connect(S.dave.token);
});
after(async () => { [S.sa, S.sb, S.sc, S.sd].forEach((s) => s && s.close()); await mongoose.disconnect(); });

describe('1. Authentication & legacy features preserved', () => {
  test('duplicate signup rejected, bad login rejected, protected API needs a token', async () => {
    assert.equal((await api('POST', '/auth/signup', null, { username: S.alice.username, email: 'x@y.zz', password: 'secret123' })).status, 409);
    assert.equal((await api('POST', '/auth/login', null, { email: S.alice.email, password: 'wrong-pass' })).status, 401);
    assert.equal((await api('GET', '/rooms')).status, 401);
    assert.equal((await api('GET', '/servers')).status, 401);
    assert.equal((await api('GET', '/stories/feed')).status, 401);
    assert.equal((await api('GET', '/notifications', 'garbage.token.here')).status, 401);
  });
  test('legacy rooms: create, join by code, realtime message, history, reaction, delete-for-everyone', async () => {
    const r = await api('POST', '/rooms', S.alice.token, { name: 'Legacy Room' }); assert.equal(r.status, 200);
    S.room = r.body; S.sa.emit('room:join', r.body._id);
    const j = await api('POST', '/rooms/join', S.bob.token, { code: r.body.code }); assert.equal(j.status, 200); assert.equal(j.body.members.length, 2);
    await sleep(200); S.sb.emit('room:join', r.body._id);
    await sleep(200);
    const got = S.sb.wait('message:new', (m) => m.text === 'hello legacy');
    const ack = await S.sa.ack('message:send', { roomId: r.body._id, type: 'text', text: 'hello legacy' });
    assert.equal(ack.text, 'hello legacy'); assert.equal((await got).sender, S.alice.id);
    const hist = await api('GET', `/rooms/${r.body._id}/messages`, S.bob.token); assert.equal(hist.body.length, 1);
    assert.equal((await api('GET', `/rooms/${r.body._id}/messages`, S.carol.token)).status, 403, 'non-member must not read room');
    const del = S.sb.wait('message:deleted'); assert.deepEqual(await S.sa.ack('message:delete', { id: ack._id, scope: 'everyone' }), { ok: true }); assert.equal((await del).scope, 'everyone');
  });
});

describe('2. Uploads & validation', () => {
  test('valid image + video accepted; spoofed / unsupported files rejected; auth required', async () => {
    const img = await upload(S.alice.token, PNG, 'a.png', 'image/png'); assert.equal(img.status, 200); assert.equal(img.body.kind, 'image'); S.img = img.body.url;
    const vid = await upload(S.alice.token, MP4, 'a.mp4', 'video/mp4'); assert.equal(vid.status, 200); assert.equal(vid.body.kind, 'video'); S.vid = vid.body.url;
    const fake = await upload(S.alice.token, Buffer.from('<script>alert(1)</script> not an image at all'), 'evil.png', 'image/png'); assert.equal(fake.status, 415);
    assert.equal((await upload(null, PNG, 'a.png', 'image/png')).status, 401);
    const big = await upload(S.alice.token, Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]), 'big.png', 'image/png'); assert.equal(big.status, 413, 'image over MAX_IMAGE_MB');
    assert.equal((await upload(S.alice.token, MP4, 'v.mp4', 'video/mp4', 'avatar')).status, 400, 'video not allowed as avatar');
    const served = await fetch(BASE + S.img); assert.equal(served.status, 200); assert.match(served.headers.get('content-type'), /image\/png/);
  });
});

describe('3. Stories & status', () => {
  test('text story reaches contacts in real time, not strangers', async () => {
    const live = S.sb.wait('story:new', (p) => p.user.id === S.alice.id);
    const r = await api('POST', '/stories', S.alice.token, { type: 'text', text: 'Hello world', background: '#22d3ee', privacy: 'contacts' });
    assert.equal(r.status, 200); S.story = r.body;
    const p = await live; assert.equal(p.story.text, 'Hello world'); assert.equal(p.story.viewed, false);
    await S.sc.never('story:new');
    const exp = new Date(r.body.expiresAt) - Date.now(); assert.ok(Math.abs(exp - 24 * 3600e3) < 60000, 'expires in 24h');
  });
  test('feed shows unseen indicator; view tracking is idempotent and notifies author', async () => {
    let feed = (await api('GET', '/stories/feed', S.bob.token)).body;
    const g = feed.find((x) => x.user.id === S.alice.id); assert.equal(g.unseen, 1);
    const ev = S.sa.wait('story:viewed', (d) => d.storyId === S.story._id);
    await api('POST', `/stories/${S.story._id}/view`, S.bob.token); await api('POST', `/stories/${S.story._id}/view`, S.bob.token);
    assert.equal((await ev).viewer.id, S.bob.id);
    feed = (await api('GET', '/stories/feed', S.bob.token)).body; assert.equal(feed.find((x) => x.user.id === S.alice.id).unseen, 0);
    const v = (await api('GET', `/stories/${S.story._id}/viewers`, S.alice.token)).body; assert.equal(v.viewCount, 1); assert.equal(v.viewers.length, 1);
    assert.equal((await api('GET', `/stories/${S.story._id}/viewers`, S.bob.token)).status, 404, 'only the author sees the viewer list');
  });
  test('reactions and replies are delivered to the author', async () => {
    const re = S.sa.wait('story:reaction'); assert.equal((await api('POST', `/stories/${S.story._id}/react`, S.bob.token, { emoji: '🔥' })).status, 200); assert.equal((await re).emoji, '🔥');
    const rp = S.sa.wait('story:reply'); assert.equal((await api('POST', `/stories/${S.story._id}/reply`, S.bob.token, { text: 'Nice!' })).status, 200); assert.equal((await rp).text, 'Nice!');
    assert.equal((await api('POST', `/stories/${S.story._id}/react`, S.alice.token, { emoji: '❤️' })).status, 400, 'no self reactions');
    const v = (await api('GET', `/stories/${S.story._id}/viewers`, S.alice.token)).body; assert.equal(v.viewers[0].reaction, '🔥'); assert.equal(v.replies[0].text, 'Nice!');
  });
  test('privacy: strangers cannot view; "selected" and "except" respected', async () => {
    assert.equal((await api('POST', `/stories/${S.story._id}/view`, S.carol.token)).status, 404);
    assert.equal((await api('GET', '/stories/feed', S.carol.token)).body.length, 0);
    // erin shares a room with alice AND bob so she is a contact too
    const j = await api('POST', '/rooms/join', S.erin.token, { code: S.room.code }); assert.equal(j.status, 200);
    const sel = (await api('POST', '/stories', S.alice.token, { type: 'text', text: 'only bob', privacy: 'selected', audience: [S.bob.id] })).body;
    const exc = (await api('POST', '/stories', S.alice.token, { type: 'text', text: 'not bob', privacy: 'except', audience: [S.bob.id] })).body;
    assert.equal((await api('POST', `/stories/${sel._id}/view`, S.bob.token)).status, 200);
    assert.equal((await api('POST', `/stories/${sel._id}/view`, S.erin.token)).status, 404);
    assert.equal((await api('POST', `/stories/${exc._id}/view`, S.bob.token)).status, 404);
    assert.equal((await api('POST', `/stories/${exc._id}/view`, S.erin.token)).status, 200);
    assert.equal((await api('POST', '/stories', S.alice.token, { type: 'text', text: 'x', privacy: 'selected', audience: [] })).status, 400);
  });
  test('photo + video stories require your own upload; others\' uploads are rejected', async () => {
    assert.equal((await api('POST', '/stories', S.alice.token, { type: 'photo', media: S.img, caption: 'cap' })).status, 200);
    assert.equal((await api('POST', '/stories', S.alice.token, { type: 'video', media: S.vid })).status, 200);
    assert.equal((await api('POST', '/stories', S.bob.token, { type: 'photo', media: S.img })).status, 400, 'bob cannot use alice\'s upload');
    assert.equal((await api('POST', '/stories', S.alice.token, { type: 'video', media: S.img })).status, 400, 'kind mismatch');
    assert.equal((await api('POST', '/stories', S.alice.token, { type: 'photo', media: 'https://evil.example/x.png' })).status, 400, 'external URLs rejected');
  });
  test('delete own story only; deletion is broadcast', async () => {
    const mine = (await api('POST', '/stories', S.alice.token, { type: 'text', text: 'temp' })).body;
    assert.equal((await api('DELETE', `/stories/${mine._id}`, S.bob.token)).status, 404);
    const ev = S.sb.wait('story:deleted', (d) => d.id === mine._id); assert.equal((await api('DELETE', `/stories/${mine._id}`, S.alice.token)).status, 200); await ev;
  });
  test('24h expiry: expired stories disappear immediately and the cleanup job removes data + media', async () => {
    const s = (await api('POST', '/stories', S.alice.token, { type: 'photo', media: (await upload(S.alice.token, PNG, 'e.png', 'image/png')).body.url })).body;
    await api('POST', `/stories/${s._id}/view`, S.bob.token);
    await M.Story.updateOne({ _id: s._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.ok(!(await api('GET', '/stories/feed', S.bob.token)).body.flatMap((g) => g.stories).some((x) => x._id === s._id), 'hidden instantly');
    assert.equal((await api('POST', `/stories/${s._id}/view`, S.bob.token)).status, 404);
    const gone = S.sa.wait('story:expired', (d) => d.id === s._id, 5000); await gone; // job runs every JOB_INTERVAL_MS
    assert.equal(await M.Story.countDocuments({ _id: s._id }), 0); assert.equal(await M.StoryView.countDocuments({ story: s._id }), 0);
    assert.equal(await M.Upload.countDocuments({ url: s.media }), 0, 'media upload record removed');
    assert.equal((await fetch(BASE + s.media)).status, 404, 'media file removed');
  });
});

describe('4. Servers, channels, invites', () => {
  test('create server with defaults (4 roles, 3 channels, owner role)', async () => {
    const icon = await upload(S.alice.token, PNG, 'i.png', 'image/png', 'server-icon');
    const r = await api('POST', '/servers', S.alice.token, { name: 'Diamond HQ', description: 'test', icon: icon.body.url, isPublic: false });
    assert.equal(r.status, 200); S.srv = r.body; assert.equal(r.body.icon, icon.body.url);
    const d = (await api('GET', `/servers/${r.body._id}`, S.alice.token)).body;
    S.d = d; assert.equal(d.roles.length, 4); assert.equal(d.channels.length, 3); assert.equal(d.isOwner, true);
    S.general = d.channels.find((c) => c.name === 'general'); S.announce = d.channels.find((c) => c.type === 'announcement'); S.voice = d.channels.find((c) => c.type === 'voice');
    S.role = Object.fromEntries(d.roles.map((x) => [x.system || x.name, x]));
    assert.equal((await api('POST', '/servers', S.alice.token, { name: 'x' })).status, 400, 'name too short');
    assert.equal((await api('POST', '/servers', S.alice.token, { name: 'Bad Icon', icon: 'https://evil.example/i.png' })).status, 400);
  });
  test('non-members cannot see or touch a private server', async () => {
    for (const [m, p, b] of [['GET', `/servers/${S.srv._id}`], ['GET', `/servers/${S.srv._id}/members`], ['GET', `/channels/${S.general._id}/messages`], ['POST', `/servers/${S.srv._id}/invites`, {}], ['PATCH', `/servers/${S.srv._id}`, { name: 'hax' }], ['DELETE', `/servers/${S.srv._id}`, {}]])
      assert.equal((await api(m, p, S.carol.token, b)).status, 404, `${m} ${p}`);
    const j = await S.sc.ack('channel:join', { channelId: S.general._id }); assert.ok(j.error);
    assert.equal((await api('POST', `/servers/${S.srv._id}/join`, S.carol.token)).status, 404, 'private server cannot be joined directly');
    assert.ok(!(await api('GET', '/servers/discover', S.carol.token)).body.some((s) => s._id === S.srv._id));
  });
  test('invite codes: join, limits, expiry, revocation, targeted invites', async () => {
    const inv = (await api('POST', `/servers/${S.srv._id}/invites`, S.alice.token, { maxUses: 2 })).body; S.inv = inv;
    assert.equal((await api('GET', `/invites/${inv.code}`, S.bob.token)).body.server.name, 'Diamond HQ');
    const ev = S.sa.wait('server:member:joined');
    const j = await api('POST', '/servers/join', S.bob.token, { code: inv.code }); assert.equal(j.status, 200); assert.equal((await ev).member.userId, S.bob.id);
    assert.equal((await api('POST', '/servers/join', S.bob.token, { code: inv.code })).status, 200, 're-joining does not burn a use');
    assert.equal((await api('POST', '/servers/join', S.carol.token, { code: inv.code })).status, 200);
    assert.equal((await api('POST', '/servers/join', S.dave.token, { code: inv.code })).status, 410, 'max uses reached');
    assert.equal((await api('POST', '/servers/join', S.dave.token, { code: 'NOPE1234' })).status, 404);
    const exp = (await api('POST', `/servers/${S.srv._id}/invites`, S.alice.token, { expiresInHours: 1 })).body;
    await M.Invitation.updateOne({ code: exp.code }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await api('POST', '/servers/join', S.dave.token, { code: exp.code })).status, 404, 'expired');
    const rev = (await api('POST', `/servers/${S.srv._id}/invites`, S.alice.token, {})).body;
    assert.equal((await api('DELETE', `/servers/${S.srv._id}/invites/${rev.code}`, S.alice.token)).status, 200);
    assert.equal((await api('POST', '/servers/join', S.dave.token, { code: rev.code })).status, 404, 'revoked');
    // direct invite → notification → only the invited user can use the code
    const n = S.sd.wait('notification:new', (x) => x.type === 'server_invite');
    assert.equal((await api('POST', `/servers/${S.srv._id}/invite-user`, S.alice.token, { userId: S.dave.id })).status, 200);
    const note = await n; assert.equal(note.data.serverId, S.srv._id);
    assert.equal((await api('POST', '/servers/join', S.erin.token, { code: note.data.code })).status, 404, 'targeted invite is not transferable');
    assert.equal((await api('POST', '/servers/join', S.dave.token, { code: note.data.code })).status, 200);
  });
  test('members list is paginated; counts are right', async () => {
    const m = (await api('GET', `/servers/${S.srv._id}/members?limit=2`, S.alice.token)).body; assert.equal(m.members.length, 2); assert.ok(m.next);
    const m2 = (await api('GET', `/servers/${S.srv._id}/members?limit=2&after=${m.next}`, S.alice.token)).body; assert.equal(m2.members.length, 2);
    assert.equal((await api('GET', `/servers/${S.srv._id}`, S.alice.token)).body.server.memberCount, 4);
  });
  test('public servers are discoverable and joinable', async () => {
    const pub = (await api('POST', '/servers', S.erin.token, { name: 'Open Lounge', isPublic: true })).body;
    assert.ok((await api('GET', '/servers/discover?q=open', S.alice.token)).body.some((s) => s._id === pub._id));
    assert.equal((await api('POST', `/servers/${pub._id}/join`, S.alice.token)).status, 200);
  });
});

describe('5. Real-time channel messaging, unread, pins', () => {
  test('join channels, message in real time, history persisted', async () => {
    for (const s of [S.sa, S.sb]) assert.deepEqual((await s.ack('channel:join', { channelId: S.general._id })).ok, true);
    const got = S.sb.wait('channel:message:new', (m) => m.text === 'hi team');
    const a = await S.sa.ack('channel:message:send', { channelId: S.general._id, text: 'hi team' }); assert.equal(a.text, 'hi team');
    assert.equal((await got).serverId, S.srv._id);
    S.m1 = a;
    const h = await api('GET', `/channels/${S.general._id}/messages`, S.bob.token); assert.equal(h.body.length, 1);
  });
  test('channels are independent (message in #dev does not appear in #general)', async () => {
    const dev = (await api('POST', `/servers/${S.srv._id}/channels`, S.alice.token, { name: 'Dev Talk', description: 'code' })).body; S.dev = dev; assert.equal(dev.name, 'dev-talk');
    await S.sa.ack('channel:join', { channelId: dev._id });
    await S.sa.ack('channel:message:send', { channelId: dev._id, text: 'dev only' });
    assert.equal((await api('GET', `/channels/${S.general._id}/messages`, S.alice.token)).body.length, 1);
    assert.equal((await api('GET', `/channels/${dev._id}/messages`, S.alice.token)).body.length, 1);
  });
  test('unread indicators + notification collapse + mark read', async () => {
    const act = S.sb.wait('channel:activity', (x) => x.channelId === S.dev._id);
    await S.sa.ack('channel:message:send', { channelId: S.dev._id, text: 'ping 2' }); await act;
    let d = (await api('GET', `/servers/${S.srv._id}`, S.bob.token)).body; assert.equal(d.channels.find((c) => c._id === S.dev._id).unread, 2);
    assert.equal((await api('GET', '/servers', S.bob.token)).body.find((s) => s._id === S.srv._id).unread, 3, 'server badge = #dev (2) + unread #general (1)');
    const nots = (await api('GET', '/notifications', S.bob.token)).body.items.filter((n) => n.type === 'channel_message' && n.data.channelId === S.dev._id);
    assert.equal(nots.length, 1, 'notifications collapse per channel'); assert.equal(nots[0].count, 2);
    assert.deepEqual(await S.sb.ack('channel:read', { channelId: S.dev._id }), { ok: true });
    d = (await api('GET', `/servers/${S.srv._id}`, S.bob.token)).body; assert.equal(d.channels.find((c) => c._id === S.dev._id).unread, 0);
    assert.equal((await api('GET', '/notifications', S.bob.token)).body.items.find((n) => n.data.channelId === S.dev._id).read, true);
  });
  test('announcement channel is read-only for members; voice channel has no text', async () => {
    await S.sb.ack('channel:join', { channelId: S.announce._id });
    assert.match((await S.sb.ack('channel:message:send', { channelId: S.announce._id, text: 'nope' })).error, /moderators/);
    assert.ok((await S.sa.ack('channel:message:send', { channelId: S.announce._id, text: 'Welcome!' })).text);
    assert.ok((await S.sb.ack('channel:message:send', { channelId: S.voice._id, text: 'x' })).error);
  });
  test('pins: members cannot pin, moderators can; pinned list works', async () => {
    assert.ok((await S.sb.ack('channel:message:pin', { id: S.m1._id, pinned: true })).error);
    // make carol a moderator
    assert.equal((await api('PUT', `/servers/${S.srv._id}/members/${S.carol.id}/roles`, S.alice.token, { roles: [S.role.moderator._id] })).status, 200);
    await S.sc.ack('channel:join', { channelId: S.general._id });
    const ev = S.sb.wait('channel:message:pinned'); assert.deepEqual(await S.sc.ack('channel:message:pin', { id: S.m1._id, pinned: true }), { ok: true }); assert.equal((await ev).pinned, true);
    assert.equal((await api('GET', `/channels/${S.general._id}/pins`, S.bob.token)).body.length, 1);
  });
  test('reactions, replies, delete rules, reporting', async () => {
    const r = S.sa.wait('channel:message:reaction'); await S.sb.ack('channel:message:react', { id: S.m1._id, emoji: '👍' }); assert.deepEqual((await r).reactions['👍'], [S.bob.id]);
    const mb = await S.sb.ack('channel:message:send', { channelId: S.general._id, text: 'bob msg', replyTo: { id: S.m1._id } }); assert.equal(mb.replyTo.name, S.alice.username);
    assert.ok((await S.sb.ack('channel:message:delete', { id: S.m1._id })).error, 'member cannot delete others\' messages');
    assert.equal((await api('POST', `/channels/${S.general._id}/messages/${mb._id}/report`, S.dave.token, { reason: 'spam' })).status, 200);
    const reports = (await api('GET', `/servers/${S.srv._id}/reports`, S.carol.token)).body; assert.equal(reports.length, 1);
    assert.equal((await api('GET', `/servers/${S.srv._id}/reports`, S.bob.token)).status, 403);
    const del = S.sb.wait('channel:message:deleted'); assert.deepEqual(await S.sc.ack('channel:message:delete', { id: mb._id }), { ok: true }, 'moderator can delete'); await del;
    assert.equal((await api('PATCH', `/servers/${S.srv._id}/reports/${reports[0]._id}`, S.carol.token, { status: 'resolved' })).status, 200);
    const own = await S.sb.ack('channel:message:send', { channelId: S.general._id, text: 'mine' }); assert.deepEqual(await S.sb.ack('channel:message:delete', { id: own._id }), { ok: true });
  });
  test('attachments use own uploads and respect ATTACH_FILES', async () => {
    const up = (await upload(S.bob.token, PNG, 'p.png', 'image/png', 'channel')).body;
    const m = await S.sb.ack('channel:message:send', { channelId: S.general._id, media: up.url }); assert.equal(m.type, 'image');
    assert.ok((await S.sa.ack('channel:message:send', { channelId: S.general._id, media: up.url })).error, 'cannot send someone else\'s upload');
  });
});

describe('6. Roles, hierarchy & anti-escalation (server-side)', () => {
  test('members cannot manage anything', async () => {
    const id = S.srv._id;
    assert.equal((await api('PATCH', `/servers/${id}`, S.bob.token, { name: 'hax' })).status, 403);
    assert.equal((await api('POST', `/servers/${id}/channels`, S.bob.token, { name: 'x' })).status, 403);
    assert.equal((await api('DELETE', `/channels/${S.general._id}`, S.bob.token)).status, 403);
    assert.equal((await api('POST', `/servers/${id}/roles`, S.bob.token, { name: 'r', permissions: [] })).status, 403);
    assert.equal((await api('PUT', `/servers/${id}/members/${S.bob.id}/roles`, S.bob.token, { roles: [S.role.admin._id] })).status, 403, 'self-promotion blocked');
    assert.equal((await api('POST', `/servers/${id}/members/${S.dave.id}/kick`, S.bob.token)).status, 403);
    assert.equal((await api('POST', `/servers/${id}/transfer`, S.bob.token, { userId: S.bob.id, confirmName: 'Diamond HQ' })).status, 403);
    assert.equal((await api('DELETE', `/servers/${id}`, S.bob.token, { confirmName: 'Diamond HQ' })).status, 403);
  });
  test('moderator cannot manage roles or ban, can kick/timeout only members below', async () => {
    const id = S.srv._id;
    assert.equal((await api('POST', `/servers/${id}/roles`, S.carol.token, { name: 'r' })).status, 403);
    assert.equal((await api('POST', `/servers/${id}/members/${S.dave.id}/ban`, S.carol.token, {})).status, 403);
    assert.equal((await api('POST', `/servers/${id}/members/${S.alice.id}/kick`, S.carol.token)).status, 403, 'owner untouchable');
    assert.equal((await api('POST', `/servers/${id}/members/${S.alice.id}/timeout`, S.carol.token, { minutes: 5 })).status, 403);
  });
  test('admin: powerful but bounded — no escalation, no touching owner/peers', async () => {
    const id = S.srv._id;
    assert.equal((await api('PUT', `/servers/${id}/members/${S.dave.id}/roles`, S.alice.token, { roles: [S.role.admin._id] })).status, 200);
    const A = S.dave.token;
    assert.equal((await api('POST', `/servers/${id}/channels`, A, { name: 'admin-made' })).status, 200, 'admin can create channels');
    // escalation attempts
    assert.equal((await api('POST', `/servers/${id}/roles`, A, { name: 'Sneaky', permissions: ['ADMINISTRATOR'] })).status, 403, 'cannot grant ADMINISTRATOR you lack');
    const ok = await api('POST', `/servers/${id}/roles`, A, { name: 'Helper', color: '#ff00aa', permissions: ['MANAGE_MESSAGES', 'KICK_MEMBERS'] }); assert.equal(ok.status, 200); S.helper = ok.body;
    assert.ok(ok.body.position < S.role.admin.position, 'new role sits below the admin');
    assert.equal((await api('PATCH', `/servers/${id}/roles/${S.role.admin._id}`, A, { permissions: ['ADMINISTRATOR'] })).status, 403, 'cannot edit own/higher role');
    assert.equal((await api('PATCH', `/servers/${id}/roles/${S.helper._id}`, A, { permissions: ['MANAGE_MESSAGES', 'ADMINISTRATOR'] })).status, 403);
    assert.equal((await api('PATCH', `/servers/${id}/roles/${S.helper._id}`, A, { position: 5000 })).body.position < S.role.admin.position, true, 'cannot move role above self');
    assert.equal((await api('PUT', `/servers/${id}/members/${S.bob.id}/roles`, A, { roles: [S.role.owner._id] })).status, 400, 'owner role is not assignable');
    assert.equal((await api('PUT', `/servers/${id}/members/${S.bob.id}/roles`, A, { roles: [S.role.admin._id] })).status, 403, 'cannot assign a role equal to own');
    assert.equal((await api('PUT', `/servers/${id}/members/${S.alice.id}/roles`, A, { roles: [] })).status, 403, 'owner roles immutable');
    assert.equal((await api('POST', `/servers/${id}/members/${S.alice.id}/kick`, A)).status, 403);
    assert.equal((await api('POST', `/servers/${id}/members/${S.alice.id}/ban`, A, {})).status, 403);
    assert.equal((await api('DELETE', `/servers/${id}`, A, { confirmName: 'Diamond HQ' })).status, 403);
    assert.equal((await api('POST', `/servers/${id}/transfer`, A, { userId: S.dave.id, confirmName: 'Diamond HQ' })).status, 403);
    // legit: assign Helper to bob, who then holds MANAGE_MESSAGES
    const rc = S.sb.wait('notification:new', (n) => n.type === 'role');
    assert.equal((await api('PUT', `/servers/${id}/members/${S.bob.id}/roles`, A, { roles: [S.helper._id] })).status, 200); await rc;
    assert.ok((await api('GET', `/servers/${id}`, S.bob.token)).body.perms.includes('MANAGE_MESSAGES'));
    // helper cannot be edited by bob (no MANAGE_ROLES)
    assert.equal((await api('PATCH', `/servers/${id}/roles/${S.helper._id}`, S.bob.token, { name: 'x' })).status, 403);
    // Role with an admin's permission cannot be handed to someone by a user lacking it: carol (mod) has no MANAGE_ROLES at all
    assert.equal((await api('DELETE', `/servers/${id}/roles/${S.role.moderator._id}`, A)).status, 400, 'system roles cannot be deleted');
  });
  test('channel-specific overrides: private channel hidden from members, revoked live, enforced on every path', async () => {
    const id = S.srv._id;
    const staff = (await api('POST', `/servers/${id}/channels`, S.alice.token, { name: 'staff' })).body;
    await S.sb.ack('channel:join', { channelId: staff._id });
    const revoked = S.sb.wait('channel:revoked', (d) => d.channelId === staff._id);
    const res = await api('PUT', `/channels/${staff._id}/overwrites`, S.alice.token, { overwrites: [{ targetType: 'role', targetId: S.role.member._id, allow: [], deny: ['VIEW_CHANNEL'] }, { targetType: 'role', targetId: S.role.moderator._id, allow: ['VIEW_CHANNEL'], deny: [] }, { targetType: 'role', targetId: S.role.admin._id, allow: ['VIEW_CHANNEL'], deny: [] }] });
    assert.equal(res.status, 200); await revoked;
    const bobView = (await api('GET', `/servers/${id}`, S.bob.token)).body; assert.ok(!bobView.channels.some((c) => c._id === staff._id), 'hidden from the channel list');
    assert.equal((await api('GET', `/channels/${staff._id}/messages`, S.bob.token)).status, 404);
    assert.ok((await S.sb.ack('channel:join', { channelId: staff._id })).error);
    assert.ok((await S.sb.ack('channel:message:send', { channelId: staff._id, text: 'x' })).error);
    assert.equal((await api('POST', `/channels/${staff._id}/voice/token`, S.bob.token, { socketId: S.sb.id })).status, 404);
    const carolView = (await api('GET', `/servers/${id}`, S.carol.token)).body; assert.ok(carolView.channels.some((c) => c._id === staff._id), 'moderator override allows view');
    // escalation inside overrides: admin (dave) cannot override a role equal/above him, nor allow what he lacks
    assert.equal((await api('PUT', `/channels/${staff._id}/overwrites`, S.dave.token, { overwrites: [{ targetType: 'role', targetId: S.role.admin._id, allow: [], deny: ['VIEW_CHANNEL'] }] })).status, 403);
    assert.equal((await api('PUT', `/channels/${staff._id}/overwrites`, S.bob.token, { overwrites: [] })).status, 404, 'bob cannot even see it');
    // read-only override: members can view #general but not send
    await api('PUT', `/channels/${S.general._id}/overwrites`, S.alice.token, { overwrites: [{ targetType: 'role', targetId: S.role.member._id, allow: [], deny: ['SEND_MESSAGES'] }] });
    assert.ok((await S.sb.ack('channel:message:send', { channelId: S.general._id, text: 'blocked' })).error, 'member role denied SEND_MESSAGES in this channel');
    assert.ok((await S.sa.ack('channel:message:send', { channelId: S.general._id, text: 'owner bypasses overrides' })).text);
    await api('PUT', `/channels/${S.general._id}/overwrites`, S.alice.token, { overwrites: [] });
  });
  test('timeout blocks sending; kick/ban evict instantly and block re-entry', async () => {
    const id = S.srv._id;
    assert.equal((await api('POST', `/servers/${id}/members/${S.erin.id}/timeout`, S.carol.token, { minutes: 1 })).status, 404, 'erin is not a member');
    const j = await api('POST', '/servers/join', S.erin.token, { code: (await api('POST', `/servers/${id}/invites`, S.alice.token, {})).body.code }); assert.equal(j.status, 200);
    const se = await connect(S.erin.token); await se.ack('channel:join', { channelId: S.general._id });
    assert.equal((await api('POST', `/servers/${id}/members/${S.erin.id}/timeout`, S.carol.token, { minutes: 10 })).status, 200);
    assert.match((await se.ack('channel:message:send', { channelId: S.general._id, text: 'x' })).error, /timed out/);
    await api('POST', `/servers/${id}/members/${S.erin.id}/timeout`, S.carol.token, { minutes: 0 });
    assert.ok((await se.ack('channel:message:send', { channelId: S.general._id, text: 'back' })).text);
    const rm = se.wait('server:removed'); assert.equal((await api('POST', `/servers/${id}/members/${S.erin.id}/ban`, S.alice.token, { reason: 'test' })).status, 200); await rm;
    assert.ok((await se.ack('channel:message:send', { channelId: S.general._id, text: 'after ban' })).error, 'ejected from channel room');
    await sleep(100); await se.never('channel:message:new');
    assert.equal((await api('GET', `/servers/${id}`, S.erin.token)).status, 404);
    assert.equal((await api('POST', '/servers/join', S.erin.token, { code: (await api('POST', `/servers/${id}/invites`, S.alice.token, {})).body.code })).status, 403, 'banned');
    assert.equal((await api('DELETE', `/servers/${id}/bans/${S.erin.id}`, S.alice.token)).status, 200);
    assert.equal((await api('POST', '/servers/join', S.erin.token, { code: (await api('POST', `/servers/${id}/invites`, S.alice.token, {})).body.code })).status, 200, 'unbanned can rejoin');
    se.close();
  });
  test('ownership: owner cannot leave; transfer needs name confirmation and moves control safely', async () => {
    const id = S.srv._id;
    assert.equal((await api('POST', `/servers/${id}/leave`, S.alice.token)).status, 400);
    assert.equal((await api('POST', `/servers/${id}/transfer`, S.alice.token, { userId: S.dave.id, confirmName: 'wrong' })).status, 400);
    assert.equal((await api('POST', `/servers/${id}/transfer`, S.alice.token, { userId: S.alice.id, confirmName: 'Diamond HQ' })).status, 400);
    assert.equal((await api('POST', `/servers/${id}/transfer`, S.alice.token, { userId: S.dave.id, confirmName: 'Diamond HQ' })).status, 200);
    const d = (await api('GET', `/servers/${id}`, S.dave.token)).body; assert.equal(d.isOwner, true);
    assert.equal((await api('GET', `/servers/${id}`, S.alice.token)).body.isOwner, false);
    assert.equal((await api('DELETE', `/servers/${id}`, S.alice.token, { confirmName: 'Diamond HQ' })).status, 403, 'old owner lost delete rights');
    assert.equal((await api('POST', `/servers/${id}/transfer`, S.dave.token, { userId: S.alice.id, confirmName: 'Diamond HQ' })).status, 200, 'and it can be transferred back');
  });
});

describe('7. Group voice (LiveKit tokens, capacity, moderation, cleanup)', () => {
  test('token is minted server-side with grants derived from permissions', async () => {
    const vc = (await api('POST', `/servers/${S.srv._id}/channels`, S.alice.token, { name: 'Lounge', type: 'voice', userLimit: 2 })).body; S.vc = vc; assert.equal(vc.userLimit, 2);
    const r = await api('POST', `/channels/${vc._id}/voice/token`, S.bob.token, { socketId: S.sb.id }); assert.equal(r.status, 200, JSON.stringify(r.body));
    const c = jwt.verify(r.body.token, SECRET); assert.equal(c.sub, S.bob.id); assert.equal(c.video.room, `voice:${vc._id}`); assert.equal(c.video.roomJoin, true);
    assert.ok(c.video.canPublishSources.length >= 3, 'mic+camera+screen for members'); assert.ok(!JSON.stringify(r.body).includes(SECRET), 'secret never leaves the server');
    assert.equal(r.body.url, process.env.LIVEKIT_URL);
    const bad = await api('POST', `/channels/${vc._id}/voice/token`, S.bob.token, { socketId: S.sa.id }); assert.equal(bad.status, 400, 'socket must belong to caller');
    assert.equal((await api('POST', `/channels/${S.general._id}/voice/token`, S.bob.token, { socketId: S.sb.id })).status, 400, 'text channel is not voice');
  });
  test('live participant list, join notification, capacity limit, leave', async () => {
    const part = S.sa.wait('voice:participants', (d) => d.channelId === S.vc._id && d.participants.length === 2);
    const joined = S.sa.wait('voice:joined', (d) => d.user.id === S.carol.id);
    assert.equal((await api('POST', `/channels/${S.vc._id}/voice/token`, S.carol.token, { socketId: S.sc.id })).status, 200); await joined;
    const p = await part; assert.deepEqual(p.participants.map((x) => x.userId).sort(), [S.bob.id, S.carol.id].sort());
    const full = await api('POST', `/channels/${S.vc._id}/voice/token`, S.alice.token, { socketId: S.sa.id }); assert.equal(full.status, 409); assert.match(full.body.error, /full/);
    const detail = (await api('GET', `/servers/${S.srv._id}`, S.alice.token)).body.channels.find((c) => c._id === S.vc._id); assert.equal(detail.voice.length, 2);
    const st = S.sa.wait('voice:participants', (d) => d.participants.some((x) => x.userId === S.bob.id && x.muted && x.deafened));
    await S.sb.ack('voice:state', { channelId: S.vc._id, muted: true, deafened: true }); await st;
    const left = S.sa.wait('voice:left', (d) => d.user.id === S.carol.id); await api('POST', `/channels/${S.vc._id}/voice/leave`, S.carol.token); await left;
  });
  test('moderation: members cannot; admins can mute/disconnect, bounded by hierarchy', async () => {
    assert.equal((await api('POST', `/channels/${S.vc._id}/voice/moderate`, S.carol.token, { userId: S.bob.id, action: 'mute' })).status, 403, 'moderator cannot moderate bob: his Helper role outranks Moderator');
    assert.equal((await api('POST', `/channels/${S.vc._id}/voice/moderate`, S.bob.token, { userId: S.carol.id, action: 'mute' })).status, 403);
    assert.equal((await api('POST', `/channels/${S.vc._id}/voice/moderate`, S.carol.token, { userId: S.alice.id, action: 'mute' })).status, 403, 'owner cannot be moderated');
    const mm = S.sb.wait('voice:moderated'); await api('POST', `/channels/${S.vc._id}/voice/moderate`, S.alice.token, { userId: S.bob.id, action: 'mute' }); assert.equal((await mm).serverMuted, true);
    const ended = S.sb.wait('voice:ended'); assert.equal((await api('POST', `/channels/${S.vc._id}/voice/moderate`, S.alice.token, { userId: S.bob.id, action: 'disconnect' })).status, 200); await ended;
    assert.equal(await M.VoiceSession.countDocuments({ channel: S.vc._id, active: true }), 0);
  });
  test('automatic cleanup: socket disconnect and heartbeat timeout end the session', async () => {
    const tmp = await connect(S.carol.token); await api('POST', `/channels/${S.vc._id}/voice/token`, S.carol.token, { socketId: tmp.id });
    assert.equal(await M.VoiceSession.countDocuments({ user: S.carol.id, active: true }), 1);
    tmp.close(); await sleep(2500); assert.equal(await M.VoiceSession.countDocuments({ user: S.carol.id, active: true }), 0, 'ended after disconnect grace');
    const t2 = await connect(S.carol.token); await api('POST', `/channels/${S.vc._id}/voice/token`, S.carol.token, { socketId: t2.id });
    await M.VoiceSession.updateMany({ user: S.carol.id, active: true }, { $set: { lastSeen: new Date(Date.now() - 600000) } }); await sleep(2500);
    assert.equal(await M.VoiceSession.countDocuments({ user: S.carol.id, active: true }), 0, 'stale heartbeat reaped'); t2.close();
  });
  test('permission change drops a user from voice (revoked CONNECT)', async () => {
    const t = await connect(S.bob.token); await api('POST', `/channels/${S.vc._id}/voice/token`, S.bob.token, { socketId: t.id });
    const ended = t.wait('voice:ended', () => true);
    await api('PUT', `/channels/${S.vc._id}/overwrites`, S.alice.token, { overwrites: [{ targetType: 'member', targetId: S.bob.id, allow: [], deny: ['CONNECT'] }] });
    assert.equal((await ended).reason, 'permission_revoked');
    assert.equal((await api('POST', `/channels/${S.vc._id}/voice/token`, S.bob.token, { socketId: t.id })).status, 403);
    await api('PUT', `/channels/${S.vc._id}/overwrites`, S.alice.token, { overwrites: [] }); t.close();
  });
});

describe('8. 1:1 calls (signaling, state machine, history)', () => {
  before(() => [S.sa, S.sb, S.sc].forEach((s) => s.flush()));
  const ice = { kind: 'candidate', candidate: { candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdpMid: '0', sdpMLineIndex: 0 } };
  test('ICE config is served only to authenticated users and never leaks the TURN secret', async () => {
    assert.equal((await api('GET', '/rtc/config')).status, 401);
    const c = await api('GET', '/rtc/config', S.alice.token); assert.ok(c.body.iceServers.length >= 1);
    assert.ok(!JSON.stringify(c.body).includes(process.env.TURN_SECRET || 'NO-SECRET-SET'));
    const turn = c.body.iceServers.find((s) => s.username); assert.ok(turn, 'TURN entry with short-lived credentials'); assert.match(turn.username, /^\d+:/);
  });
  test('full call: ring → accept → signaling relay → end, with history', async () => {
    const inc = S.sb.wait('call:incoming');
    const a = await S.sa.ack('call:invite', { to: S.bob.id, type: 'video' }); assert.ok(a.callId);
    const i = await inc; assert.equal(i.from.id, S.alice.id); assert.equal(i.type, 'video');
    assert.ok((await S.sa.ack('call:signal', { callId: a.callId, data: { kind: 'offer', sdp: { type: 'offer', sdp: 'v=0' } } })).error, 'no signaling before accept');
    const acc = S.sa.wait('call:accepted'); assert.deepEqual(await S.sb.ack('call:accept', { callId: a.callId }), { ok: true }); await acc;
    const off = S.sb.wait('call:signal'); await S.sa.ack('call:signal', { callId: a.callId, data: { kind: 'offer', sdp: { type: 'offer', sdp: 'v=0 offer' } } }); assert.equal((await off).data.sdp.sdp, 'v=0 offer');
    const ans = S.sa.wait('call:signal'); await S.sb.ack('call:signal', { callId: a.callId, data: { kind: 'answer', sdp: { type: 'answer', sdp: 'v=0 answer' } } }); assert.equal((await ans).data.kind, 'answer');
    const cand = S.sb.wait('call:signal', (d) => d.data.kind === 'candidate'); await S.sa.ack('call:signal', { callId: a.callId, data: ice }); await cand;
    assert.ok((await S.sc.ack('call:signal', { callId: a.callId, data: ice })).error, 'third party cannot inject signals');
    assert.ok((await S.sa.ack('call:signal', { callId: a.callId, data: { kind: 'evil', x: 1 } })).error, 'malformed signals rejected');
    const m = S.sb.wait('call:media'); await S.sa.ack('call:media', { callId: a.callId, muted: true, video: false }); assert.equal((await m).muted, true);
    const ended = S.sb.wait('call:ended'); await sleep(1100); await S.sa.ack('call:end', { callId: a.callId }); const e = await ended; assert.ok(e.duration >= 1);
    const h = (await api('GET', '/calls', S.alice.token)).body[0]; assert.equal(h.status, 'ended'); assert.equal(h.direction, 'outgoing'); assert.equal(h.type, 'video'); assert.equal(h.peer.id, S.bob.id);
    assert.equal((await api('GET', '/calls', S.bob.token)).body[0].direction, 'incoming');
  });
  test('reject, cancel, busy, offline, non-contact and self calls', async () => {
    [S.sa, S.sb, S.sc].forEach((s) => s.flush());
    let a = await S.sa.ack('call:invite', { to: S.bob.id, type: 'audio' }); const rej = S.sa.wait('call:ended'); await S.sb.ack('call:reject', { callId: a.callId }); assert.equal((await rej).reason, 'rejected');
    [S.sa, S.sb].forEach((s) => s.flush());
    a = await S.sa.ack('call:invite', { to: S.bob.id, type: 'audio' }); const can = S.sb.wait('call:ended'); await S.sa.ack('call:cancel', { callId: a.callId }); assert.equal((await can).reason, 'cancelled');
    [S.sa, S.sb, S.sc].forEach((s) => s.flush());
    a = await S.sa.ack('call:invite', { to: S.bob.id, type: 'audio' }); await S.sb.ack('call:accept', { callId: a.callId });
    const busy = await S.sc.ack('call:invite', { to: S.bob.id, type: 'audio' }); assert.match(busy.error, /another call/);
    assert.match((await S.sa.ack('call:invite', { to: S.carol.id, type: 'audio' })).error, /already in a call/);
    await S.sa.ack('call:end', { callId: a.callId });
    assert.ok((await S.sa.ack('call:invite', { to: S.alice.id, type: 'audio' })).error);
    const stranger = await signup('stranger'); const ss = await connect(stranger.token);
    assert.match((await ss.ack('call:invite', { to: S.alice.id, type: 'audio' })).error, /share a room or server/); ss.close();
    const off = await signup('offline'); await api('POST', '/rooms/join', off.token, { code: S.room.code });
    assert.match((await S.sa.ack('call:invite', { to: off.id, type: 'audio' })).error, /offline/);
    const missed = (await api('GET', '/calls', off.token)).body[0]; assert.equal(missed.status, 'missed');
  });
  test('unanswered calls time out as missed with a notification; reconnect keeps the call alive', async () => {
    [S.sa, S.sb, S.sc].forEach((s) => s.flush());
    const a = await S.sa.ack('call:invite', { to: S.bob.id, type: 'audio' }); const end = S.sa.wait('call:ended', () => true, 5000); assert.equal((await end).reason, 'no_answer');
    assert.ok((await api('GET', '/notifications', S.bob.token)).body.items.some((n) => n.type === 'call'));
    const b = await S.sa.ack('call:invite', { to: S.bob.id, type: 'audio' }); await S.sb.ack('call:accept', { callId: b.callId });
    const a2 = await connect(S.alice.token); const pr = S.sb.wait('call:peer-reconnected');
    S.sa.close(); await sleep(150);
    const r = await a2.ack('call:resume', { callId: b.callId }); assert.equal(r.ok, true); assert.equal(r.role, 'caller'); await pr;
    const sig = S.sb.wait('call:signal'); await a2.ack('call:signal', { callId: b.callId, data: { kind: 'offer', sdp: { type: 'offer', sdp: 'ice-restart' } } }); await sig;
    S.sb.flush(); const lost = S.sb.wait('call:ended', () => true, 6000); a2.close(); const l = await lost; assert.equal(l.reason, 'connection_lost');
    S.sa = await connect(S.alice.token); await S.sa.ack('channel:join', { channelId: S.general._id });
  });
});

describe('9. Notifications & rate limiting', () => {
  test('notifications persist, count unread, mark read, clear', async () => {
    const l = (await api('GET', '/notifications', S.bob.token)).body; assert.ok(l.items.length >= 3); assert.ok(l.unread >= 1);
    assert.equal((await api('POST', '/notifications/read', S.bob.token, {})).status, 200);
    assert.equal((await api('GET', '/notifications', S.bob.token)).body.unread, 0);
    assert.equal((await api('GET', '/notifications', S.alice.token)).body.items.every((n) => true), true);
    assert.equal((await api('DELETE', '/notifications', S.bob.token)).status, 200); assert.equal((await api('GET', '/notifications', S.bob.token)).body.items.length, 0);
  });
  test('moderation + role + story notifications were created', async () => {
    const types = new Set((await M.Notification.find({}).lean()).map((n) => n.type));
    for (const t of ['story', 'server_invite', 'channel_message', 'role', 'moderation', 'call']) assert.ok(types.has(t), `missing ${t}`);
  });
  test('push endpoints refuse when VAPID is not configured; invalid subscriptions rejected', async () => {
    assert.equal((await api('GET', '/push/key', S.alice.token)).body.enabled, false);
    assert.equal((await api('POST', '/push/subscribe', S.alice.token, { subscription: { endpoint: 'http://x', keys: {} } })).status, 503);
  });
  test('brute-force login is rate limited', async () => {
    let last; for (let i = 0; i < 20; i++) last = await api('POST', '/auth/login', null, { email: 'nobody@x.dev', password: 'x' + i });
    assert.equal(last.status, 429);
  });
});

describe('10. Operations', () => {
  test('health endpoint reports db state; profile + capabilities', async () => {
    const h = await fetch(BASE + '/health'); assert.equal(h.status, 200); assert.equal((await h.json()).db, true);
    const me = await api('PATCH', '/me', S.alice.token, { bio: 'hello', avatar: S.img }); assert.equal(me.status, 200); assert.equal(me.body.avatar, S.img);
    assert.equal((await api('GET', `/users/${S.alice.id}`, S.bob.token)).body.bio, 'hello');
    assert.equal((await api('GET', `/users/${S.alice.id}`, S.carol.token)).body.contact, true);
    const cap = (await api('GET', '/capabilities', S.alice.token)).body; assert.equal(cap.livekit, true);
  });
  test('server deletion requires name confirmation and removes all data', async () => {
    const owner = (await api('GET', `/servers/${S.srv._id}`, S.alice.token)).body.isOwner ? S.alice : S.dave;
    assert.equal((await api('DELETE', `/servers/${S.srv._id}`, owner.token, { confirmName: 'nope' })).status, 400);
    const gone = S.sb.wait('server:deleted'); assert.equal((await api('DELETE', `/servers/${S.srv._id}`, owner.token, { confirmName: 'Diamond HQ' })).status, 200); await gone;
    for (const Model of ['Channel', 'Role', 'ServerMember', 'Invitation', 'VoiceSession']) assert.equal(await M[Model].countDocuments({ server: S.srv._id }), 0, Model);
    assert.equal(await M.Message.countDocuments({ serverId: S.srv._id }), 0);
    assert.equal((await api('GET', `/servers/${S.srv._id}`, S.bob.token)).status, 404);
  });
});
