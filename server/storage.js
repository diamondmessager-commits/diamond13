// Media storage: Cloudinary when CLOUDINARY_URL is set, otherwise local disk (development only: Railway disks are ephemeral).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');

let cloudinary = null;
if (cfg.cloudinaryEnabled) { cloudinary = require('cloudinary').v2; cloudinary.config({ secure: true }); } // reads CLOUDINARY_URL
else fs.mkdirSync(cfg.LOCAL_UPLOAD_DIR, { recursive: true });

// Detect the real type from magic bytes. Never trust the client-sent mimetype or file extension.
function sniff(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { kind: 'image', mime: 'image/jpeg', ext: 'jpg' };
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { kind: 'image', mime: 'image/png', ext: 'png' };
  if (buf.slice(0, 4).toString() === 'GIF8') return { kind: 'image', mime: 'image/gif', ext: 'gif' };
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return { kind: 'image', mime: 'image/webp', ext: 'webp' };
  if (buf.slice(4, 8).toString() === 'ftyp') {
    const brand = buf.slice(8, 12).toString();
    if (brand.startsWith('qt')) return { kind: 'video', mime: 'video/quicktime', ext: 'mov' };
    if (/^(avif|avis|heic|heix|mif1)/.test(brand)) return null; // not supported
    return { kind: 'video', mime: 'video/mp4', ext: 'mp4' };
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { kind: 'video', mime: 'video/webm', ext: 'webm' };
  return null;
}

async function save(buf, info, folder = 'misc') {
  const id = crypto.randomBytes(18).toString('hex'); // unguessable public id
  if (cloudinary) {
    const r = await new Promise((resolve, reject) => {
      cloudinary.uploader.upload_stream({ folder: `diamond/${folder}`, public_id: id, resource_type: info.kind === 'video' ? 'video' : 'image', overwrite: false },
        (e, res) => (e ? reject(e) : resolve(res))).end(buf);
    });
    return { url: r.secure_url, storageId: r.public_id, resourceType: info.kind === 'video' ? 'video' : 'image' };
  }
  const name = `${id}.${info.ext}`;
  await fs.promises.writeFile(path.join(cfg.LOCAL_UPLOAD_DIR, name), buf);
  return { url: `/media/${name}`, storageId: name, resourceType: info.kind };
}

async function remove(up) {
  try {
    if (!up || !up.storageId) return;
    if (cloudinary && !up.url.startsWith('/media/')) await cloudinary.uploader.destroy(up.storageId, { resource_type: up.resourceType || 'image' });
    else await fs.promises.unlink(path.join(cfg.LOCAL_UPLOAD_DIR, path.basename(up.storageId)));
  } catch { /* already gone */ }
}

module.exports = { sniff, save, remove };
