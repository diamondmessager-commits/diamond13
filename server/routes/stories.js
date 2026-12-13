const { Story, StoryView, StoryReply, User, Upload } = require('../models');
const cfg = require('../config');
const storage = require('../storage');
const { isId, bad, contactIds } = require('../services');
const { ownedUpload } = require('./uploads');

const COLORS = /^#[0-9a-fA-F]{6}$/;
const userBrief = (u) => ({ id: String(u._id), username: u.username, color: u.color, avatar: u.avatar || null });
const brief = (s, extra = {}) => ({ _id: String(s._id), author: String(s.author), type: s.type, media: s.media, text: s.text, caption: s.caption, background: s.background,
  privacy: s.privacy, createdAt: s.createdAt, expiresAt: s.expiresAt, viewCount: s.viewCount, ...extra });

/** Can `viewer` see this story? (author always; otherwise by privacy mode, contacts = shared room/server) */
function canSee(story, viewerId, contacts) {
  const v = String(viewerId), a = String(story.author);
  if (a === v) return true;
  if (story.expiresAt <= new Date()) return false;
  const inList = (story.audience || []).some((x) => String(x) === v);
  if (story.privacy === 'selected') return inList && contacts.has(a);
  if (story.privacy === 'except') return contacts.has(a) && !inList;
  return contacts.has(a);
}

async function removeStoryData(stories) {
  if (!stories.length) return;
  const ids = stories.map((s) => s._id);
  await Promise.all([StoryView.deleteMany({ story: { $in: ids } }), StoryReply.deleteMany({ story: { $in: ids } })]);
  for (const s of stories) {
    if (s.media) { const up = await Upload.findOne({ url: s.media }).lean(); if (up) { await storage.remove(up); await Upload.deleteOne({ _id: up._id }); } }
  }
  await Story.deleteMany({ _id: { $in: ids } });
}

module.exports = (app) => {
  const { fastify, io, guard, notify } = app;

  // Expiry job: runs every minute. (Queries also filter on expiresAt so expired stories vanish instantly regardless of job timing.)
  app.jobs.push(async () => {
    const dead = await Story.find({ expiresAt: { $lte: new Date() } }).limit(200).lean();
    await removeStoryData(dead);
    dead.forEach((s) => io.to(`user:${s.author}`).emit('story:expired', { id: String(s._id) }));
    return dead.length;
  });

  fastify.post('/api/stories', { preHandler: guard, config: { rateLimit: { max: 30, timeWindow: '1 hour' } } }, async (req) => {
    const b = req.body || {}; const uid = req.user.id;
    if (!['photo', 'video', 'text'].includes(b.type)) throw bad(400, 'Invalid story type');
    const privacy = ['contacts', 'selected', 'except'].includes(b.privacy) ? b.privacy : 'contacts';
    const audience = Array.isArray(b.audience) ? [...new Set(b.audience.filter(isId).map(String))].slice(0, 500) : [];
    if (privacy === 'selected' && !audience.length) throw bad(400, 'Choose at least one person for "selected contacts"');
    const doc = { author: uid, type: b.type, privacy, audience, expiresAt: new Date(Date.now() + cfg.STORY_TTL_HOURS * 3600e3),
      caption: String(b.caption || '').trim().slice(0, 300) };
    if (b.type === 'text') {
      doc.text = String(b.text || '').trim().slice(0, 700);
      if (!doc.text) throw bad(400, 'Write something for your status');
      doc.background = COLORS.test(b.background || '') ? b.background : '#7c5cff';
    } else {
      const up = await ownedUpload(b.media, uid, [b.type === 'photo' ? 'image' : 'video']);
      if (await Story.exists({ media: up.url })) throw bad(400, 'This upload is already used');
      doc.media = up.url;
    }
    const s = await Story.create(doc);
    const author = await User.findById(uid, 'username color avatar').lean();
    // Real-time delivery + notifications to everyone allowed to see it
    const contacts = await contactIds(uid);
    const audienceIds = [...contacts].filter((c) => canSee(s, c, new Set([uid])));
    const payload = { user: userBrief(author), story: brief(s, { viewed: false }) };
    audienceIds.forEach((c) => {
      io.to(`user:${c}`).emit('story:new', payload);
      notify(c, { type: 'story', title: `${author.username} added to their story`, body: s.type === 'text' ? s.text.slice(0, 80) : (s.type === 'photo' ? 'New photo' : 'New video'),
        data: { authorId: uid, storyId: String(s._id), url: '/' }, collapse: { key: 'authorId', value: uid } }).catch(() => {});
    });
    io.to(`user:${uid}`).emit('story:new', { ...payload, mine: true });
    return brief(s, { viewed: true });
  });

  // Grouped feed: my stories + stories I'm allowed to see, with unseen indicators
  fastify.get('/api/stories/feed', { preHandler: guard }, async (req) => {
    const uid = req.user.id;
    const contacts = await contactIds(uid);
    const authors = [uid, ...contacts];
    const list = await Story.find({ author: { $in: authors }, expiresAt: { $gt: new Date() } }).sort({ createdAt: 1 }).limit(1500).lean();
    const visible = list.filter((s) => canSee(s, uid, contacts));
    const views = await StoryView.find({ viewer: uid, story: { $in: visible.map((s) => s._id) } }, 'story reaction').lean();
    const seen = new Map(views.map((v) => [String(v.story), v.reaction || '']));
    const users = await User.find({ _id: { $in: [...new Set(visible.map((s) => String(s.author)))] } }, 'username color avatar').lean();
    const uMap = new Map(users.map((u) => [String(u._id), u]));
    const groups = new Map();
    for (const s of visible) {
      const a = String(s.author);
      if (!groups.has(a)) groups.set(a, { user: userBrief(uMap.get(a) || { _id: a, username: 'Unknown', color: '#777' }), stories: [], unseen: 0, latest: 0 });
      const g = groups.get(a); const viewed = a === uid || seen.has(String(s._id));
      g.stories.push(brief(s, { viewed, myReaction: seen.get(String(s._id)) || null }));
      if (!viewed) g.unseen++;
      g.latest = Math.max(g.latest, +new Date(s.createdAt));
    }
    const out = [...groups.values()];
    out.sort((x, y) => (x.user.id === uid ? -1 : y.user.id === uid ? 1 : (y.unseen > 0) - (x.unseen > 0) || y.latest - x.latest));
    return out;
  });

  const loadVisible = async (id, uid) => {
    if (!isId(id)) throw bad(404, 'Story not found');
    const s = await Story.findById(id).lean();
    if (!s || s.expiresAt <= new Date() && String(s.author) !== uid) throw bad(404, 'Story not found or expired');
    if (!canSee(s, uid, String(s.author) === uid ? new Set() : await contactIds(uid))) throw bad(404, 'Story not found or expired');
    return s;
  };

  fastify.post('/api/stories/:id/view', { preHandler: guard }, async (req) => {
    const s = await loadVisible(req.params.id, req.user.id);
    if (String(s.author) === req.user.id) return { ok: true };
    try {
      await StoryView.create({ story: s._id, viewer: req.user.id, author: s.author });
      await Story.updateOne({ _id: s._id }, { $inc: { viewCount: 1 } });
      io.to(`user:${s.author}`).emit('story:viewed', { storyId: String(s._id), viewer: { id: req.user.id, username: req.user.name, color: req.user.color }, viewedAt: new Date() });
    } catch (e) { if (e.code !== 11000) throw e; } // already viewed → idempotent
    return { ok: true };
  });

  fastify.get('/api/stories/:id/viewers', { preHandler: guard }, async (req) => {
    const s = await Story.findById(isId(req.params.id) ? req.params.id : null).lean();
    if (!s || String(s.author) !== req.user.id) throw bad(404, 'Story not found');
    const [views, replies] = await Promise.all([StoryView.find({ story: s._id }).sort({ viewedAt: -1 }).limit(500).lean(), StoryReply.find({ story: s._id }).sort({ createdAt: 1 }).limit(200).lean()]);
    const users = await User.find({ _id: { $in: [...views.map((v) => v.viewer), ...replies.map((r) => r.from)] } }, 'username color avatar').lean();
    const uMap = new Map(users.map((u) => [String(u._id), userBrief(u)]));
    return { viewCount: s.viewCount, viewers: views.map((v) => ({ user: uMap.get(String(v.viewer)), reaction: v.reaction || null, viewedAt: v.viewedAt })),
      replies: replies.map((r) => ({ _id: String(r._id), user: uMap.get(String(r.from)), text: r.text, createdAt: r.createdAt })) };
  });

  fastify.post('/api/stories/:id/react', { preHandler: guard, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const s = await loadVisible(req.params.id, req.user.id);
    const emoji = req.body && req.body.emoji;
    if (emoji !== null && (typeof emoji !== 'string' || emoji.length > 8 || !emoji)) throw bad(400, 'Invalid reaction');
    if (String(s.author) === req.user.id) throw bad(400, 'You cannot react to your own story');
    await StoryView.updateOne({ story: s._id, viewer: req.user.id }, { $set: { reaction: emoji || undefined, author: s.author }, $setOnInsert: { viewedAt: new Date() } }, { upsert: true }).catch((e) => { if (e.code !== 11000) throw e; });
    if (emoji) {
      io.to(`user:${s.author}`).emit('story:reaction', { storyId: String(s._id), user: { id: req.user.id, username: req.user.name, color: req.user.color }, emoji });
      notify(s.author, { type: 'story', title: `${req.user.name} reacted ${emoji} to your story`, body: '', data: { storyId: String(s._id), url: '/' } }).catch(() => {});
    }
    return { ok: true };
  });

  fastify.post('/api/stories/:id/reply', { preHandler: guard, config: { rateLimit: { max: 40, timeWindow: '1 minute' } } }, async (req) => {
    const s = await loadVisible(req.params.id, req.user.id);
    const text = String((req.body || {}).text || '').trim().slice(0, 500);
    if (!text) throw bad(400, 'Write a reply');
    if (String(s.author) === req.user.id) throw bad(400, 'You cannot reply to your own story');
    const r = await StoryReply.create({ story: s._id, from: req.user.id, author: s.author, text });
    const payload = { _id: String(r._id), storyId: String(s._id), user: { id: req.user.id, username: req.user.name, color: req.user.color }, text, createdAt: r.createdAt };
    io.to(`user:${s.author}`).emit('story:reply', payload);
    notify(s.author, { type: 'story', title: `${req.user.name} replied to your story`, body: text.slice(0, 120), data: { storyId: String(s._id), url: '/' } }).catch(() => {});
    return payload;
  });

  fastify.delete('/api/stories/:id', { preHandler: guard }, async (req) => {
    const s = await Story.findById(isId(req.params.id) ? req.params.id : null).lean();
    if (!s || String(s.author) !== req.user.id) throw bad(404, 'Story not found');
    await removeStoryData([s]);
    const contacts = await contactIds(req.user.id);
    [...contacts, req.user.id].forEach((c) => io.to(`user:${c}`).emit('story:deleted', { id: String(s._id), author: req.user.id }));
    return { ok: true };
  });
};
