const { Upload } = require('../models');
const storage = require('../storage');
const cfg = require('../config');
const { bad } = require('../services');

/** Resolve a media URL to an Upload record the user owns. Prevents attaching arbitrary external URLs. */
async function ownedUpload(url, userId, kinds) {
  if (typeof url !== 'string' || url.length > 500) throw bad(400, 'Invalid media');
  const up = await Upload.findOne({ url, owner: userId }).lean();
  if (!up || (kinds && !kinds.includes(up.kind))) throw bad(400, 'Media not found. Upload the file first.');
  return up;
}

module.exports = (app) => {
  const { fastify, guard } = app;
  fastify.post('/api/uploads', { preHandler: guard, config: { rateLimit: { max: 40, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!req.isMultipart()) throw bad(400, 'Expected multipart/form-data');
    const file = await req.file();
    if (!file) throw bad(400, 'No file received');
    const buf = await file.toBuffer(); // throws FST_REQ_FILE_TOO_LARGE past the multipart limit
    if (file.file.truncated) throw bad(413, `File too large (max ${cfg.MAX_VIDEO_MB} MB)`);
    const info = storage.sniff(buf);
    if (!info) throw bad(415, 'Unsupported file. Allowed: JPG, PNG, GIF, WEBP images and MP4, MOV, WEBM videos.');
    const max = (info.kind === 'video' ? cfg.MAX_VIDEO_MB : cfg.MAX_IMAGE_MB) * 1024 * 1024;
    if (buf.length > max) throw bad(413, `${info.kind === 'video' ? 'Video' : 'Image'} too large (max ${info.kind === 'video' ? cfg.MAX_VIDEO_MB : cfg.MAX_IMAGE_MB} MB)`);
    const purpose = String((req.query || {}).purpose || 'misc').replace(/[^a-z-]/g, '').slice(0, 20) || 'misc';
    if (info.kind === 'video' && !['story', 'channel'].includes(purpose)) throw bad(400, 'Videos are only allowed for stories and channel messages');
    const saved = await storage.save(buf, info, purpose);
    const up = await Upload.create({ owner: req.user.id, url: saved.url, storageId: saved.storageId, resourceType: saved.resourceType, kind: info.kind, mime: info.mime, size: buf.length, purpose });
    return { url: up.url, kind: up.kind, size: up.size };
  });
};
module.exports.ownedUpload = ownedUpload;
