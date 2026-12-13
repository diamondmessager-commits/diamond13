# API & real-time reference

All REST endpoints live under `/api`, use JSON, and require `Authorization: Bearer <JWT>` unless noted. Errors are `{ "error": "message" }`
(plus `code` for `livekit_not_configured`). Every protected route re-checks permissions **on the server**; the UI only mirrors them.
Global rate limit: 300 req/min/IP; stricter limits on auth, uploads, invites, joins, stories, reports.

## REST endpoints (generated from the source)

### Auth & legacy rooms/messages (unchanged)
| Method | Path |
|---|---|
| `POST` | `/api/auth/login` |
| `POST` | `/api/auth/signup` |
| `GET` | `/api/rooms` |
| `POST` | `/api/rooms` |
| `GET` | `/api/rooms/:id/messages` |
| `POST` | `/api/rooms/join` |

### Profile, users, capabilities
| Method | Path |
|---|---|
| `GET` | `/api/capabilities` |
| `GET` | `/api/me` |
| `PATCH` | `/api/me` |
| `GET` | `/api/users/:id` |
| `GET` | `/api/users/search` |

### Uploads
| Method | Path |
|---|---|
| `POST` | `/api/uploads` |

### Stories
| Method | Path |
|---|---|
| `POST` | `/api/stories` |
| `DELETE` | `/api/stories/:id` |
| `POST` | `/api/stories/:id/react` |
| `POST` | `/api/stories/:id/reply` |
| `POST` | `/api/stories/:id/view` |
| `GET` | `/api/stories/:id/viewers` |
| `GET` | `/api/stories/feed` |

### Servers, members, moderation
| Method | Path |
|---|---|
| `GET` | `/api/servers` |
| `POST` | `/api/servers` |
| `DELETE` | `/api/servers/:id` |
| `GET` | `/api/servers/:id` |
| `PATCH` | `/api/servers/:id` |
| `GET` | `/api/servers/:id/bans` |
| `DELETE` | `/api/servers/:id/bans/:uid` |
| `POST` | `/api/servers/:id/join` |
| `POST` | `/api/servers/:id/leave` |
| `GET` | `/api/servers/:id/members` |
| `PATCH` | `/api/servers/:id/members/:uid` |
| `POST` | `/api/servers/:id/members/:uid/ban` |
| `POST` | `/api/servers/:id/members/:uid/kick` |
| `POST` | `/api/servers/:id/members/:uid/timeout` |
| `POST` | `/api/servers/:id/transfer` |
| `GET` | `/api/servers/discover` |
| `POST` | `/api/servers/join` |

### Roles
| Method | Path |
|---|---|
| `PUT` | `/api/servers/:id/members/:uid/roles` |
| `POST` | `/api/servers/:id/roles` |
| `DELETE` | `/api/servers/:id/roles/:rid` |
| `PATCH` | `/api/servers/:id/roles/:rid` |

### Invitations
| Method | Path |
|---|---|
| `GET` | `/api/invites/:code` |
| `POST` | `/api/servers/:id/invite-user` |
| `GET` | `/api/servers/:id/invites` |
| `POST` | `/api/servers/:id/invites` |
| `DELETE` | `/api/servers/:id/invites/:code` |

### Channels & messages
| Method | Path |
|---|---|
| `DELETE` | `/api/channels/:cid` |
| `PATCH` | `/api/channels/:cid` |
| `GET` | `/api/channels/:cid/messages` |
| `POST` | `/api/channels/:cid/messages/:mid/report` |
| `PUT` | `/api/channels/:cid/overwrites` |
| `GET` | `/api/channels/:cid/pins` |
| `POST` | `/api/servers/:id/channels` |
| `GET` | `/api/servers/:id/reports` |
| `PATCH` | `/api/servers/:id/reports/:rid` |

### Voice (LiveKit)
| Method | Path |
|---|---|
| `POST` | `/api/channels/:cid/voice/leave` |
| `POST` | `/api/channels/:cid/voice/moderate` |
| `POST` | `/api/channels/:cid/voice/token` |
| `POST` | `/api/livekit/webhook` |
| `GET` | `/api/voice/status` |

### 1:1 calls
| Method | Path |
|---|---|
| `GET` | `/api/calls` |
| `GET` | `/api/rtc/config` |

### Notifications & push
| Method | Path |
|---|---|
| `DELETE` | `/api/notifications` |
| `GET` | `/api/notifications` |
| `POST` | `/api/notifications/read` |
| `GET` | `/api/push/key` |
| `POST` | `/api/push/subscribe` |
| `POST` | `/api/push/unsubscribe` |

### Operations
| Method | Path |
|---|---|
| `GET` | `/health` |

Additional: `GET /health` (no auth; 200/503), `GET /media/:file` (local-disk media in development).

## Permission model
Flags: `ADMINISTRATOR, VIEW_CHANNEL, READ_HISTORY, SEND_MESSAGES, ATTACH_FILES, ADD_REACTIONS, CONNECT, SPEAK, VIDEO, STREAM, MANAGE_MESSAGES, PIN_MESSAGES, MUTE_MEMBERS, MANAGE_CHANNELS, MANAGE_SERVER, MANAGE_ROLES, MANAGE_INVITES, CREATE_INVITES, KICK_MEMBERS, BAN_MEMBERS, TIMEOUT_MEMBERS, MANAGE_MEMBERS, HANDLE_REPORTS`.

Effective permissions = union of the member's roles (the built-in **Member** role always applies) → channel role overrides (all denies, then all allows) → channel member override.
The server **owner** always has everything. `ADMINISTRATOR` grants everything except owner-only actions (delete, transfer).
A timed-out member loses SEND/ATTACH/REACT/SPEAK/VIDEO/STREAM.

Anti-escalation rules (all enforced in `server/permissions.js` + routes, covered by tests):
* You can only create/edit/assign/delete roles **strictly below your highest role**, and never the Owner role.
* You can only **grant permissions you hold yourself** (roles and channel overrides).
* You can only kick/ban/timeout/re-role/voice-moderate members whose highest role is **below yours**; the **owner can never be targeted**.
* Owner cannot leave; ownership transfer and server deletion require typing the server name; only the owner can do either.
* Media URLs on stories/servers/messages/avatars must come from the caller's own uploads (no arbitrary external URLs).

## Socket.IO (WebSocket only; handshake `auth: { token }`)
Every event below is permission-checked and per-socket rate-limited; client→server events use acks (`{ok}` or `{error}`).

**Channels (client → server):** `channel:join`, `channel:leave`, `channel:message:send`, `channel:message:delete`, `channel:message:react`, `channel:message:pin`, `channel:read`, `channel:typing`
**Channels (server → client):** `channel:message:new|deleted|reaction|pinned`, `channel:typing`, `channel:activity` (unread), `channel:revoked` (access lost / deleted)
**Servers (server → client):** `server:updated|channels|roles|refresh|removed|deleted`, `server:member:joined|left|updated`, `report:new`, `server:shutdown`
**Voice:** client→server `voice:ping|state|leave|resume`; server→client `voice:participants|joined|left|ended|moderated|permissions`
**1:1 calls:** client→server `call:invite|accept|reject|cancel|end|signal|media|resume`; server→client `call:incoming|accepted|handled|signal|media|ended|peer-reconnected|peer-disconnected`
**Stories:** server→client `story:new|deleted|expired|viewed|reaction|reply`
**Notifications:** server→client `notification:new`
**Legacy (unchanged):** `room:join`, `message:send|react|delete`, `typing`, `presence`, `presence:all`, `message:new|deleted|reaction`, `room:updated`

## Data model (MongoDB / Mongoose, `server/models.js`)
Existing: `User` (+`avatar`, `bio`, `lastSeen`), `Room`, `Message` (+`serverId`, `pinned`, `pinnedAt`, `pinnedBy`; channel messages reuse this collection with `roomId = channelId`).
New: `Upload`, `Story`, `StoryView`, `StoryReply`, `Server`, `Role` (permissions = **Permissions** list per role), `Channel` (with `overwrites`), `ServerMember`, `ServerBan`, `Invitation`, `Report`, `VoiceSession`, `CallHistory`, `Notification`, `PushSubscription`.
Indexes: unique `(story,viewer)`, `(server,user)`, invitation `code`, upload `url`; compound indexes for feed, history, unread, voice sessions, call history, notifications.
Stories are **not** TTL-deleted by Mongo (that would orphan media): a 60-second job deletes expired stories + views + replies + the media file; reads also filter `expiresAt > now` so they vanish instantly.
