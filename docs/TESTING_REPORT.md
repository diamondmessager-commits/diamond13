# Testing report

**Honest summary:** the backend, security model, real-time signaling and UI wiring are verified by automated tests that run against a
real database and real HTTP/WebSocket connections. The parts that need **real devices, real browsers or paid third-party infrastructure
could not be tested in the build sandbox** and are listed explicitly below. They are implemented, but not proven by me.

## How tests were run
| Suite | Command | Result |
|---|---|---|
| Backend integration (43 tests, 10 groups) | `npm test` | **43 / 43 passed** |
| UI against live backend (8 tests) | `npm run test:ui` | **8 / 8 passed** |
| Clean-room production simulation (11 probes + socket-origin + degradation checks) | `bash test/prod-smoke.sh` | **all passed** |
| Restart check: graceful SIGTERM exit code 0, re-boot, migration idempotent, data persisted | part of `npm test` | passed |

Environment: Node 22, Mongoose against **FerretDB 1.24 (MongoDB wire protocol, SQLite storage)** because MongoDB Atlas is unreachable from the sandbox.
The app uses no transactions or Atlas-specific features, but you should still run `npm test` once with `MONGO_URI` pointing to a throw-away Atlas database
(the script uses it automatically when `MONGO_URI` is set). Tests run with shortened timers (call ring 1.5 s, voice grace 1 s, job interval 0.8 s) via env overrides.

## Backend tests that passed
- duplicate signup rejected, bad login rejected, protected API needs a token
- legacy rooms: create, join by code, realtime message, history, reaction, delete-for-everyone
- valid image + video accepted; spoofed / unsupported files rejected; auth required
- text story reaches contacts in real time, not strangers
- feed shows unseen indicator; view tracking is idempotent and notifies author
- reactions and replies are delivered to the author
- privacy: strangers cannot view; "selected" and "except" respected
- photo + video stories require your own upload; others' uploads are rejected
- delete own story only; deletion is broadcast
- 24h expiry: expired stories disappear immediately and the cleanup job removes data + media
- create server with defaults (4 roles, 3 channels, owner role)
- non-members cannot see or touch a private server
- invite codes: join, limits, expiry, revocation, targeted invites
- members list is paginated; counts are right
- public servers are discoverable and joinable
- join channels, message in real time, history persisted
- channels are independent (message in \#dev does not appear in \#general)
- unread indicators + notification collapse + mark read
- announcement channel is read-only for members; voice channel has no text
- pins: members cannot pin, moderators can; pinned list works
- reactions, replies, delete rules, reporting
- attachments use own uploads and respect ATTACH_FILES
- members cannot manage anything
- moderator cannot manage roles or ban, can kick/timeout only members below
- admin: powerful but bounded — no escalation, no touching owner/peers
- channel-specific overrides: private channel hidden from members, revoked live, enforced on every path
- timeout blocks sending; kick/ban evict instantly and block re-entry
- ownership: owner cannot leave; transfer needs name confirmation and moves control safely
- token is minted server-side with grants derived from permissions
- live participant list, join notification, capacity limit, leave
- moderation: members cannot; admins can mute/disconnect, bounded by hierarchy
- automatic cleanup: socket disconnect and heartbeat timeout end the session
- permission change drops a user from voice (revoked CONNECT)
- ICE config is served only to authenticated users and never leaks the TURN secret
- full call: ring → accept → signaling relay → end, with history
- reject, cancel, busy, offline, non-contact and self calls
- unanswered calls time out as missed with a notification; reconnect keeps the call alive
- notifications persist, count unread, mark read, clear
- moderation + role + story notifications were created
- push endpoints refuse when VAPID is not configured; invalid subscriptions rejected
- brute-force login is rate limited
- health endpoint reports db state; profile + capabilities
- server deletion requires name confirmation and removes all data

## Bugs the tests found (and that were fixed during this work)
1. **Rate limiting was silently inactive**: routes were registered before the async rate-limit plugin finished loading. Routes now register inside a plugin that loads afterwards; brute-force login now returns 429.
2. **Socket handler race**: events sent immediately after connecting (before the async room-join finished) were dropped (new handlers and the legacy `room:join`/`message:*` handlers).
3. **Empty-body JSON requests** (`POST` with `Content-Type: application/json` and no body) were rejected with 400; now treated as `{}`.
4. **Masked error messages**: intentional 503 "LiveKit not configured" was reported as a generic error.
5. **Build risk on Railway**: client build tools were devDependencies; `npm run build` now installs with `--include=dev`. A stray self-referencing `"kalu": "file:.."` dependency in `client/package.json` was removed.
6. Mongo `$addToSet`+`$pull` on the same path (ownership transfer) would have thrown; split into two updates.

## NOT tested: needs your devices / accounts (implemented, unproven)
| Area | What is covered by tests | What remains unverified |
|---|---|---|
| **1:1 audio/video media** | Signaling state machine (ring, accept, reject, cancel, busy, offline, timeout→missed, reconnect-resume, history), relay authorization, malformed-signal rejection, ICE config + TURN credential generation | The browser WebRTC media path itself (`getUserMedia`, `RTCPeerConnection`, ICE/DTLS) between two real devices; camera switching; ICE-restart recovery on real network drops. **Test with two phones on different networks (and with TURN configured).** |
| **Group voice / video** | Token minting (grants derived from permissions), capacity limit, participant list broadcast, join/leave events, moderation + hierarchy, cleanup on disconnect/heartbeat loss/permission revoke; the UI shows a clear error when LiveKit is unreachable | Real audio between participants, speaking indicators, LiveKit `updateParticipant` effects (server-mute/deafen), webhook delivery. Needs a real `LIVEKIT_*` project. |
| **Screen sharing** | Permission (`STREAM`) is enforced in the token; UI paths exist | The browser Screen Capture API, tab/window audio, behavior on Safari/Firefox/mobile. |
| **Cloudinary** | The upload pipeline (type sniffing, size limits, ownership, cleanup) is tested on the local-disk backend | The Cloudinary upload/destroy calls themselves. |
| **Web push** | Subscription validation, "not configured" behavior, in-app notification pipeline | Actual push delivery to a closed browser; needs VAPID keys + HTTPS. |
| **Mobile/tablet layout** | Responsive Tailwind breakpoints; DOM behavior in jsdom | Visual correctness on real screens (no browser was available to render pages). Please check at 360 px, 768 px and desktop widths. |
| **MongoDB Atlas / Railway** | Same code against a Mongo-compatible DB; clean-room `NODE_ENV=production` install, build, boot, headers, health, SPA fallback, socket origin policy | The real Atlas cluster and a real Railway deploy. |
| **Story composer upload progress / video** | Upload API (images and MP4 magic-byte detection), story creation, privacy, expiry | Large real videos; XHR progress bar rendering. |

## Known limitations & design decisions
* **Single instance only** (in-memory Socket.IO adapter, call state, rate limits). See the scaling note in `docs/RAILWAY_DEPLOYMENT.md`.
* Backend framework is **Fastify** (as in your existing project), not Express; it was kept to avoid an unnecessary rewrite.
* Voice join/leave notifications are real-time toasts, not stored records (storing every join would flood the inbox). Mentions, invites, role/moderation events, stories, missed calls and collapsed channel activity are stored.
* Media URLs are unguessable random IDs on Cloudinary/disk but **not signed or time-limited**. Anyone with a URL can fetch it. Use Cloudinary "authenticated" delivery if you need signed URLs.
* The built-in **Admin** role has no `ADMINISTRATOR` flag by design, so channel overrides can restrict admins; an admin can't see a private channel unless it's explicitly allowed for them.
* "Contacts" (who can call you / see stories) = people you share at least one room or server with.
* Legacy room messages still store base64 media in MongoDB (unchanged to preserve behavior); new server channels, stories, avatars use object storage.
* Server mute removes publish rights; server deafen removes subscribe rights, both via LiveKit participant permissions.
* The client JS is split (LiveKit in its own chunk); the main bundle is still sizeable. Further route-level code-splitting is a straightforward later optimization.
