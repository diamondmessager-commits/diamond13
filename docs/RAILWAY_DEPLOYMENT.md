# Deploying Diamond Messenger on Railway

One Railway service runs everything: the Fastify API, Socket.IO (WebSocket) and the built React app.
External services: **MongoDB Atlas** (database), **Cloudinary** (media), **LiveKit** (group voice/video/screen share),
optionally a **TURN server** (1:1 call reliability) and **VAPID keys** (background push).

> **Run exactly ONE replica.** Socket.IO rooms, active-call state and rate limits live in process memory. Horizontal scaling
> needs a Socket.IO Redis adapter plus shared call state (see "Scaling" below). One Railway instance comfortably serves thousands of users.

## 1. Prepare the external services
| Service | What to do | Variables you get |
|---|---|---|
| **MongoDB Atlas** | Create a cluster → Database Access: add a user with *readWrite* → Network Access: allow `0.0.0.0/0` (Railway has no fixed egress IP) → Connect → Drivers → copy the `mongodb+srv://` string, add a database name (e.g. `/diamond`). | `MONGO_URI` |
| **Cloudinary** | Free account → Dashboard → "API Environment variable". | `CLOUDINARY_URL` |
| **LiveKit** | https://cloud.livekit.io → create project → Settings → Keys → create key. (Or self-host.) | `LIVEKIT_URL` (`wss://…`), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` |
| **TURN** *(strongly recommended)* | Use a hosted provider (Twilio Network Traversal, Metered, Cloudflare) → static `TURN_USERNAME`/`TURN_CREDENTIAL`; or run **coturn** with `use-auth-secret` / `static-auth-secret=<secret>` → set `TURN_SECRET`. | `TURN_URLS`, + (`TURN_SECRET` or `TURN_USERNAME`+`TURN_CREDENTIAL`) |
| **Push** *(optional)* | Locally run `npm run vapid`. | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` |

## 2. Create the Railway project
1. Push this folder to a GitHub repo (the folder containing `package.json` must be the repo root; `.env` is git-ignored).
2. Railway → **New Project → Deploy from GitHub repo** → pick it. `railway.json` already configures:
   build `npm run build` (installs client deps *including dev tools* and builds the React app), start `npm start`,
   health check `GET /health`, restart on failure.
3. **Variables** tab → add everything from `.env.example` (at minimum `NODE_ENV=production`, `MONGO_URI`, `JWT_SECRET`, `CLOUDINARY_URL`;
   add the `LIVEKIT_*` trio to enable voice rooms). **Do not set `PORT`**: Railway injects it.
4. **Settings → Networking → Generate Domain** (or attach your custom domain). HTTPS is required for microphone/camera/screen-share/push to work in browsers.
5. Deploy. Watch the logs for:
   `MongoDB Connected Successfully` → `schema migrated to v2` → `Diamond Messenger server listening … | media: cloudinary | livekit: on …`
6. Open `https://<your-domain>/health` → `{"status":"ok","db":true,…}`.

## 3. LiveKit webhook (recommended)
LiveKit Cloud → Settings → Webhooks → add `https://<your-domain>/api/livekit/webhook`, using the same API key.
The app also self-heals without it (client heartbeats + a server reaper), the webhook just makes cleanup faster.

## 4. Existing data & migrations
The upgrade is **additive**: new collections plus optional fields on `User`/`Message`. Nothing is dropped or rewritten.
`server/migrate.js` runs on every boot, is idempotent, creates missing indexes (never removes any) and stamps `_dm_meta.schema = 2`.
Run it manually any time: `npm run migrate`. Existing rooms and base64 media messages keep working unchanged.
**Take an Atlas snapshot/backup before the first production deploy.**

## 5. Verify after deploy (5 minutes)
- Sign up two accounts in two different browsers/devices.
- Create a server → copy an invite link → join from the other account → chat in `#general`; unread badges update.
- Post a story → the other account sees the ring and notification.
- Join a voice channel from both devices (needs `LIVEKIT_*`), try mute, deafen, screen share (desktop browser).
- Open a profile card → Call / Video call (needs HTTPS; add TURN if the two devices are on different mobile/corporate networks).

## 6. Troubleshooting
| Symptom | Cause / fix |
|---|---|
| Build fails with `vite: not found` | Use the provided `npm run build` (it installs with `--include=dev`). |
| `JWT_SECRET must be at least 32 characters` on boot | Set a longer secret. |
| Voice shows "needs a LiveKit server" | `LIVEKIT_URL/KEY/SECRET` missing or wrong (URL must start with `wss://`). |
| Calls connect but there is no audio across networks | No TURN configured → set `TURN_URLS` + credentials. |
| Uploaded images vanish after redeploy | `CLOUDINARY_URL` not set (local disk is ephemeral on Railway). |
| Socket cannot connect from another domain | Add that origin to `CLIENT_ORIGINS` and set `VITE_API_BASE_URL` when building the client. |
| Push button says "server-off" | `VAPID_*` not set (in-app alerts still work). |

## Scaling beyond one instance
Add `@socket.io/redis-adapter` + a Redis plugin, move the `calls`/`userCall` maps to Redis, and use a Redis store for `@fastify/rate-limit`. Everything else (MongoDB, LiveKit, Cloudinary) is already external and scales independently.
