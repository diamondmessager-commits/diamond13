// Central, validated configuration. Secrets only ever come from the environment (never the client bundle).
require('dotenv').config();
const env = process.env;
const PROD = env.NODE_ENV === 'production';
const list = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

const cfg = {
  PROD,
  PORT: Number(env.PORT) || 5000,
  MONGO_URI: env.MONGO_URI,
  JWT_SECRET: env.JWT_SECRET || (PROD ? null : 'dev-secret'),
  // Comma separated list of allowed browser origins for Socket.IO / CORS. Empty = same-origin only (recommended when the
  // frontend is served by this server, which is how Railway deployment works).
  CLIENT_ORIGINS: list(env.CLIENT_ORIGINS),
  PUBLIC_URL: (env.PUBLIC_URL || '').replace(/\/$/, ''),
  // Media
  CLOUDINARY_URL: env.CLOUDINARY_URL || '',
  LOCAL_UPLOAD_DIR: env.LOCAL_UPLOAD_DIR || require('path').join(__dirname, '../uploads'),
  MAX_IMAGE_MB: Number(env.MAX_IMAGE_MB) || 8,
  MAX_VIDEO_MB: Number(env.MAX_VIDEO_MB) || 50,
  // LiveKit (group voice / video / screen share)
  LIVEKIT_URL: env.LIVEKIT_URL || '',               // wss://your-project.livekit.cloud
  LIVEKIT_API_KEY: env.LIVEKIT_API_KEY || '',
  LIVEKIT_API_SECRET: env.LIVEKIT_API_SECRET || '',
  // 1:1 calls: STUN + TURN
  STUN_URLS: list(env.STUN_URLS || 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302'),
  TURN_URLS: list(env.TURN_URLS),                   // turn:host:3478?transport=udp,turns:host:5349?transport=tcp
  TURN_USERNAME: env.TURN_USERNAME || '',           // static credentials (simple)
  TURN_CREDENTIAL: env.TURN_CREDENTIAL || '',
  TURN_SECRET: env.TURN_SECRET || '',               // OR coturn "use-auth-secret": short-lived credentials are generated per user
  TURN_TTL_SECONDS: Number(env.TURN_TTL_SECONDS) || 3600,
  // Web push
  VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY || '',
  VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY || '',
  VAPID_SUBJECT: env.VAPID_SUBJECT || 'mailto:admin@example.com',
  STORY_TTL_HOURS: Number(env.STORY_TTL_HOURS) || 24,
  // Timers (overridable so automated tests don't need to wait real-world durations)
  GLOBAL_RATE_MAX: Number(env.GLOBAL_RATE_MAX) || 300,
  JOB_INTERVAL_MS: Number(env.JOB_INTERVAL_MS) || 60000,
  CALL_RING_MS: Number(env.CALL_RING_MS) || 45000,
  CALL_GRACE_MS: Number(env.CALL_GRACE_MS) || 25000,
  VOICE_GRACE_MS: Number(env.VOICE_GRACE_MS) || 25000,
  VOICE_STALE_MS: Number(env.VOICE_STALE_MS) || 75000,
};
cfg.livekitEnabled = !!(cfg.LIVEKIT_URL && cfg.LIVEKIT_API_KEY && cfg.LIVEKIT_API_SECRET);
cfg.cloudinaryEnabled = !!cfg.CLOUDINARY_URL;
cfg.pushEnabled = !!(cfg.VAPID_PUBLIC_KEY && cfg.VAPID_PRIVATE_KEY);
module.exports = cfg;
