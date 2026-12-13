# DIAMOND MESSENGER

Real-time social platform: rooms, **stories**, **servers & channels**, **roles/permissions**, **1:1 voice/video calls**,
**group voice rooms with screen sharing**, notifications and push. React + Vite client, Fastify + Socket.IO server, MongoDB.

## Quick start (local)
Requirements: Node 20+, a MongoDB database (Atlas free tier is fine).

```bash
cp .env.example .env          # fill in MONGO_URI and JWT_SECRET (NODE_ENV=development locally)
npm install
npm run install:all           # client dependencies
npm run dev                   # API on :5000 + Vite on :5173
```
Open http://localhost:5173. Without extra credentials you still get rooms, stories, servers, channels, roles, notifications and 1:1 calls over STUN
(files go to local disk). Add `LIVEKIT_*` for group voice/screen share, `CLOUDINARY_URL` for durable media, `TURN_*` for reliable calls across networks,
`VAPID_*` for background push. `/api/capabilities` and the UI tell users clearly when something is not configured.

Production build locally: `npm run build && NODE_ENV=production npm start` (serves the client from `client/dist`).

## Scripts
| Command | Purpose |
|---|---|
| `npm run dev` | API + client with hot reload |
| `npm run build` / `npm start` | Production build / run (what Railway uses) |
| `npm test` | Backend integration suite (starts a throw-away DB+server; or uses `MONGO_URI` if set) |
| `npm run test:ui` | React UI rendered against the live backend |
| `bash test/prod-smoke.sh` | Clean-room production install/build/boot checks |
| `npm run migrate` | Run the (idempotent, additive) schema migration manually |
| `npm run vapid` | Generate web-push VAPID keys |

## Documentation
* `docs/RAILWAY_DEPLOYMENT.md`: exact deployment steps, external services, troubleshooting
* `docs/API_REFERENCE.md`: every REST route, Socket.IO event, permission rules, data model
* `docs/TESTING_REPORT.md`: what was tested, what was NOT, bugs found, known limitations
* `.env.example`: every environment variable

## Feature map (where to look)
| Feature | Server | Client |
|---|---|---|
| Stories | `server/routes/stories.js` | `StoryBar`, `StoryComposer`, `StoryViewer` |
| Servers / channels / roles / invites / moderation | `routes/servers.js`, `routes/channels.js`, `permissions.js` | `ServerRail`, `ServerSidebar`, `ChannelChat`, `ServerSettings`, `ChannelSettings`, `MemberList` |
| Group voice + screen share (LiveKit) | `routes/voice.js` | `hooks/useVoice.js`, `VoicePanel` |
| 1:1 calls (WebRTC) | `routes/calls.js` | `hooks/useCall.js`, `CallLayer`, `CallHistory` |
| Notifications / push | `services.js`, `routes/misc.js` | `NotificationPanel`, `push.js`, `public/service-worker.js` |
| Uploads / storage | `routes/uploads.js`, `storage.js` | `socket.js#uploadFile` |

Legacy Windows helpers (`INSTALL_AND_RUN.bat`, `START_KALU.bat`) still work for local use.
