# Architecture & implementation plan (Phase 2)

## Findings from inspecting the existing project
Fastify 4 API + Socket.IO + Mongoose (Atlas); React 18/Vite/Tailwind PWA; JWT auth; rooms with 6-char codes; messages with base64 media stored in MongoDB.
Decision: **keep the stack**; extend additively; legacy behavior untouched. Express was not introduced.

## Staged implementation (as executed)
1. Config/storage/models/permission engine (RBAC computed server-side, hierarchy + anti-escalation).
2. REST + Socket.IO: uploads, stories, servers/channels/roles/invites/moderation/reports, notifications/push.
3. Signaling for 1:1 calls; LiveKit token service + voice session lifecycle; media-server webhooks and reaper.
4. Hardening: helmet/CSP, Permissions-Policy (mic/camera/screen-capture), rate limits, origin-checked sockets, health check, graceful shutdown, structured logs, migration.
5. Frontend: server rail, channel UI, story carousel/viewer/composer, voice room, call overlay, settings (roles/permissions/channel overrides), notifications.
6. Tests: 43 backend integration, 8 UI-on-live-backend, clean-room production simulation.

## Key design choices
* **Media plane vs control plane**: 1:1 calls are peer-to-peer WebRTC (STUN/TURN; Socket.IO only relays signals between the two authenticated parties). Group rooms use a **LiveKit SFU**; our server mints short-lived, permission-scoped tokens (`canPublishSources` derived from SPEAK/VIDEO/STREAM) and owns the participant roster (`VoiceSession`) for capacity, moderation and cleanup.
* **Channel messages reuse `Message`** (`roomId = channelId`) so the existing bubble/reaction/reply UI works; HTTP uploads replace base64 for new features.
* **Permissions**: role flags + per-channel overrides; every REST route and socket event calls `loadCtx`/`channelAccess`. After any change that affects access, `revalidate()` ejects sockets from channel rooms and re-evaluates live voice sessions immediately.
* **Realtime fan-out**: per-user rooms (`user:<id>`) for notifications/calls/stories, `server:<id>` for roster/voice presence, `ch:<id>` for message streams (join requires VIEW_CHANNEL).
* **Stories** expire via a job (media removed with the record) and are filtered on read.
* **Honest degradation**: `/api/capabilities` drives the UI; missing LiveKit/VAPID/Cloudinary/TURN produce explicit messages, never fake success.
