import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, connect, emitAck, socket } from './socket';
import { AppCtx } from './ctx';
import { showNative } from './push';
import { useVoice } from './hooks/useVoice';
import { useCall } from './hooks/useCall';
import LoadingIntro from './components/LoadingIntro';
import Auth from './components/Auth';
import Sidebar from './components/Sidebar';
import ChatRoom from './components/ChatRoom';
import RoomModal from './components/RoomModal';
import DiamondLogo from './components/DiamondLogo';
import ServerRail from './components/ServerRail';
import ServerSidebar from './components/ServerSidebar';
import ServerModal from './components/ServerModal';
import ServerSettings from './components/ServerSettings';
import ChannelSettings from './components/ChannelSettings';
import ChannelChat from './components/ChannelChat';
import MemberList from './components/MemberList';
import VoicePanel, { VoiceBar } from './components/VoicePanel';
import StoryViewer from './components/StoryViewer';
import StoryComposer from './components/StoryComposer';
import NotificationPanel from './components/NotificationPanel';
import CallLayer from './components/CallLayer';
import CallHistory from './components/CallHistory';
import ProfileCard from './components/ProfileCard';
import ProfileEditor from './components/ProfileEditor';
import Toasts from './components/Toasts';

export default function App() {
  const [intro, setIntro] = useState(true);
  const [auth, setAuth] = useState(() => { try { return JSON.parse(localStorage.getItem('kalu')); } catch { return null; } });
  const [rooms, setRooms] = useState([]); const [active, setActive] = useState(null);
  const [online, setOnline] = useState(new Set()); const [roomModal, setRoomModal] = useState(false);
  const [caps, setCaps] = useState(null); const [profile, setProfile] = useState(null);
  const [toasts, setToasts] = useState([]);
  // servers
  const [servers, setServers] = useState([]); const [serversLoading, setServersLoading] = useState(true);
  const [view, setView] = useState({ type: 'home' }); const [sd, setSd] = useState(null); const [sdLoading, setSdLoading] = useState(false);
  const [channelId, setChannelId] = useState(null); const [members, setMembers] = useState([]); const [membersLoading, setMembersLoading] = useState(false); const [showMembers, setShowMembers] = useState(false);
  const [serverModal, setServerModal] = useState(null); const [settings, setSettings] = useState(false); const [chanSettings, setChanSettings] = useState(null);
  // stories / notifications / misc
  const [feed, setFeed] = useState([]); const [feedLoading, setFeedLoading] = useState(true); const [viewer, setViewer] = useState(null); const [composer, setComposer] = useState(false);
  const [notifs, setNotifs] = useState({ items: [], unread: 0, loading: true }); const [notifOpen, setNotifOpen] = useState(false);
  const [profileId, setProfileId] = useState(null); const [callsOpen, setCallsOpen] = useState(false); const [editProfile, setEditProfile] = useState(false);

  const stateRef = useRef({}); stateRef.current = { view, channelId, sd, profile };
  const token = auth?.token;
  const me = useMemo(() => (auth ? { ...auth.user, ...(profile || {}), token: auth.token } : null), [auth, profile]);

  const toast = useCallback((title, body = '', kind = 'info') => {
    const id = Math.random().toString(36).slice(2); setToasts((t) => [...t.slice(-3), { id, title, body, kind }]); setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 4500);
  }, []);

  const login = (a) => { localStorage.setItem('kalu', JSON.stringify(a)); setAuth(a); };
  const logout = () => { voice.leave(); localStorage.removeItem('kalu'); socket.disconnect(); setAuth(null); setRooms([]); setActive(null); setServers([]); setView({ type: 'home' }); setSd(null); setProfile(null); };
  const upsert = (r) => setRooms((p) => [r, ...p.filter((x) => x._id !== r._id)]);

  const voice = useVoice({ me: me || { token: '' }, toast, caps });
  const cl = useCall({ me: me || { token: '' }, toast });

  // ---------- loaders
  const loadServers = useCallback(() => api('/servers', token).then((l) => { setServers(l); setServersLoading(false); return l; }).catch(() => setServersLoading(false)), [token]);
  const loadFeed = useCallback(() => api('/stories/feed', token).then((f) => { setFeed(f); setFeedLoading(false); }).catch(() => setFeedLoading(false)), [token]);
  const loadNotifs = useCallback(() => api('/notifications', token).then((n) => setNotifs({ ...n, loading: false })).catch(() => setNotifs((n) => ({ ...n, loading: false }))), [token]);
  const loadMembers = useCallback(async (id) => {
    setMembersLoading(true); let all = [], after = '';
    try { for (let i = 0; i < 5; i++) { const r = await api(`/servers/${id}/members?limit=200${after ? `&after=${after}` : ''}`, token); all = all.concat(r.members); if (!r.next) break; after = r.next; } setMembers(all); } catch { /* keep old */ }
    setMembersLoading(false);
  }, [token]);
  const loadServer = useCallback(async (id, opts = {}) => {
    if (!opts.silent) setSdLoading(true);
    try {
      const d = await api(`/servers/${id}`, token); setSd(d);
      const cur = stateRef.current.channelId;
      if (cur && !d.channels.some((c) => c._id === cur)) setChannelId(null);
      if (!opts.silent && !cur && window.innerWidth >= 768) { const first = d.channels.find((c) => c.type !== 'voice'); if (first) setChannelId(first._id); }
    } catch (e) { if (e.status === 404) { toast('Server unavailable', 'It was deleted or you no longer have access.', 'error'); goHome(); loadServers(); } }
    setSdLoading(false);
  }, [token]);
  const goHome = () => { setView({ type: 'home' }); setSd(null); setChannelId(null); setMembers([]); };
  const openServer = (id) => { setActive(null); setView({ type: 'server', id }); setChannelId(null); setSd(null); setShowMembers(false); loadServer(id); loadMembers(id); };

  // ---------- connect + initial data
  useEffect(() => {
    if (!token) return;
    connect(token);
    api('/capabilities', token).then(setCaps).catch(() => {});
    api('/me', token).then((p) => { setProfile(p); }).catch((e) => e.status === 401 && logout());
    const params = new URLSearchParams(location.search); const code = params.get('join'); const invite = params.get('invite');
    api('/rooms', token).then(async (l) => {
      setRooms(l);
      if (code) { try { const r = await api('/rooms/join', token, { code }); upsert(r); setActive(r._id); socket.emit('room:join', r._id); } catch {} history.replaceState({}, '', '/'); }
    }).catch(logout);
    loadServers(); loadFeed(); loadNotifs();
    if (invite) { setServerModal({ code: invite }); history.replaceState({}, '', '/'); }
    const all = (l) => setOnline(new Set(l));
    const pres = ({ userId, online: o }) => setOnline((p) => { const n = new Set(p); o ? n.add(userId) : n.delete(userId); return n; });
    socket.on('presence:all', all); socket.on('presence', pres); socket.on('room:updated', upsert);
    return () => { socket.off('presence:all', all); socket.off('presence', pres); socket.off('room:updated', upsert); socket.disconnect(); };
  }, [token]);

  // ---------- realtime feature events
  useEffect(() => {
    if (!token) return;
    const cur = () => stateRef.current;
    const inServer = (sid) => cur().view.type === 'server' && cur().view.id === sid;
    const h = {
      'story:new': (p) => { loadFeed(); if (!p.mine) toast(`${p.user.username} added to their story`, '', 'info'); },
      'story:deleted': loadFeed, 'story:expired': loadFeed,
      'notification:new': (n) => {
        setNotifs((s) => { const had = s.items.find((x) => x._id === n._id); return { ...s, items: [n, ...s.items.filter((x) => x._id !== n._id)], unread: had && !had.read ? s.unread : s.unread + 1 }; });
        if (n.type !== 'channel_message' || (n.data && n.data.mention)) toast(n.title, n.body, 'info'); showNative(n.title, n.body, n.type);
      },
      'channel:activity': (d) => {
        const viewing = inServer(d.serverId) && cur().channelId === d.channelId && document.visibilityState === 'visible';
        if (viewing) return;
        setServers((l) => l.map((s) => (s._id === d.serverId ? { ...s, unread: (s.unread || 0) + 1 } : s)));
        setSd((x) => (x && x.server._id === d.serverId ? { ...x, channels: x.channels.map((c) => (c._id === d.channelId ? { ...c, unread: (c.unread || 0) + 1 } : c)) } : x));
      },
      'server:channels': (d) => inServer(d.serverId) ? loadServer(d.serverId, { silent: true }) : loadServers(),
      'server:roles': (d) => inServer(d.serverId) && (loadServer(d.serverId, { silent: true }), loadMembers(d.serverId)),
      'server:refresh': (d) => { if (inServer(d.serverId)) { loadServer(d.serverId, { silent: true }); loadMembers(d.serverId); } loadServers(); },
      'server:updated': (s) => { setServers((l) => l.map((x) => (x._id === s._id ? { ...x, ...s } : x))); if (inServer(s._id)) setSd((x) => x && { ...x, server: { ...x.server, ...s } }); },
      'server:member:joined': (d) => inServer(d.serverId) && (setMembers((m) => (m.some((x) => x.userId === d.member.userId) ? m : [...m, d.member])), loadServers()),
      'server:member:left': (d) => inServer(d.serverId) && setMembers((m) => m.filter((x) => x.userId !== d.userId)),
      'server:member:updated': (d) => inServer(d.serverId) && setMembers((m) => m.map((x) => (x.userId === d.userId ? { ...x, ...(d.roles && { roles: d.roles }), ...('nickname' in d && { nickname: d.nickname }), ...('timeoutUntil' in d && { timeoutUntil: d.timeoutUntil }) } : x))),
      'server:removed': (d) => { toast(d.reason === 'banned' ? 'You were banned' : 'You were removed from a server', '', 'error'); if (inServer(d.serverId)) goHome(); loadServers(); },
      'server:deleted': (d) => { toast('A server was deleted', '', 'info'); if (inServer(d.serverId)) goHome(); loadServers(); },
      'voice:participants': (d) => setSd((x) => (x && x.server._id === d.serverId ? { ...x, channels: x.channels.map((c) => (c._id === d.channelId ? { ...c, voice: d.participants } : c)) } : x)),
      'voice:joined': (d) => { const s = voiceRef.current.session; if (s && s.channelId === d.channelId && d.user.id !== me.id) toast(`${d.user.username} joined voice`, '', 'info'); },
      'voice:left': (d) => { const s = voiceRef.current.session; if (s && s.channelId === d.channelId && d.user.id !== me.id) toast(`${d.user.username} left voice`, '', 'info'); },
      'server:shutdown': () => toast('Server restarting', 'You will be reconnected automatically.', 'info'),
      connect: () => { loadServers(); loadFeed(); if (cur().view.type === 'server') loadServer(cur().view.id, { silent: true }); },
    };
    Object.entries(h).forEach(([e, fn]) => socket.on(e, fn));
    return () => Object.entries(h).forEach(([e, fn]) => socket.off(e, fn));
  }, [token, me?.id]);
  const voiceRef = useRef(voice); voiceRef.current = voice;

  useEffect(() => { document.title = (notifs.unread ? `(${notifs.unread}) ` : '') + 'Diamond Messenger'; }, [notifs.unread]);

  // ---------- actions
  const openProfile = useCallback((id) => setProfileId(id), []);
  const markRead = async (ids) => { await api('/notifications/read', token, ids ? { ids } : {}).catch(() => {}); setNotifs((s) => ({ ...s, items: s.items.map((n) => (!ids || ids.includes(n._id) ? { ...n, read: true } : n)), unread: ids ? Math.max(0, s.unread - s.items.filter((n) => ids.includes(n._id) && !n.read).length) : 0 })); };
  const openNotification = async (n) => {
    setNotifOpen(false); if (!n.read) markRead([n._id]);
    if (n.type === 'server_invite' && n.data.code) setServerModal({ code: n.data.code });
    else if (n.data.serverId) { if (!servers.some((s) => s._id === n.data.serverId)) return; openServer(n.data.serverId); if (n.data.channelId) setTimeout(() => setChannelId(n.data.channelId), 50); }
    else if (n.type === 'story' && n.data.authorId) openStory(n.data.authorId);
    else if (n.type === 'call') setCallsOpen(true);
  };
  const openStory = (uid) => { const g = feed.find((x) => x.user.id === uid); if (g) setViewer(uid); };
  const storyChange = (c) => { if (c.type === 'deleted') loadFeed(); else if (c.type === 'viewed') setFeed((f) => f.map((g) => ({ ...g, stories: g.stories.map((s) => (s._id === c.id ? { ...s, viewed: true } : s)), unseen: g.stories.filter((s) => (s._id === c.id ? false : !s.viewed)).length }))); };
  const selectChannel = (c) => { setChannelId(c._id); if (c.type !== 'voice') { setServers((l) => l.map((s) => (s._id === sd.server._id ? { ...s, unread: Math.max(0, (s.unread || 0) - (c.unread || 0)) } : s))); setSd((x) => x && { ...x, channels: x.channels.map((y) => (y._id === c._id ? { ...y, unread: 0 } : y)) }); } };
  const leaveServer = async () => { if (!window.confirm(`Leave ${sd.server.name}?`)) return; try { await api(`/servers/${sd.server._id}/leave`, token, {}); goHome(); loadServers(); } catch (e) { toast('Could not leave', e.message, 'error'); } };

  if (intro) return <LoadingIntro onDone={() => setIntro(false)} />;
  if (!auth) return <Auth onAuth={login} />;

  const room = rooms.find((r) => r._id === active);
  const channel = sd && sd.channels.find((c) => c._id === channelId);
  const homeUnread = notifs.unread;
  const showMain = view.type === 'home' ? !!room : !!channel;
  const timedOut = sd?.me?.timeoutUntil && new Date(sd.me.timeoutUntil) > new Date();
  const canManageChannels = sd && sd.perms.includes('MANAGE_CHANNELS');
  const ctx = { me, toast, caps, openProfile, startCall: cl.startCall };

  return (
    <AppCtx.Provider value={ctx}>
      <div className="h-[100dvh] flex overflow-hidden bg-[#0b0d12]">
        <div className={`${showMain ? 'hidden md:flex' : 'flex flex-1 md:flex-none'} h-full min-w-0`}>
          <ServerRail servers={servers} loading={serversLoading} view={view} homeUnread={homeUnread} onHome={goHome} onServer={openServer} onAdd={() => setServerModal({})} />
          <div className="flex flex-col flex-1 md:flex-none h-full min-w-0">
            <div className="flex-1 min-h-0">
              {view.type === 'home'
                ? <Sidebar me={me} rooms={rooms} active={active} online={online} onSelect={setActive} onAdd={() => setRoomModal(true)} onLogout={logout} feed={feed} feedLoading={feedLoading} onStory={openStory} onCompose={() => setComposer(true)} unreadNotif={notifs.unread} onNotif={() => setNotifOpen(true)} onCalls={() => setCallsOpen(true)} onProfile={() => setEditProfile(true)} />
                : <ServerSidebar sd={sd} loading={sdLoading} activeChannel={channelId} onSelect={selectChannel} onSettings={() => setSettings(true)} onCreateChannel={(t) => setChanSettings({ createType: typeof t === 'string' ? t : 'text' })} onLeave={leaveServer} onVoiceUser={openProfile} />}
            </div>
            <VoiceBar voice={voice} onOpen={() => { const s = voice.session; if (s) { if (!(view.type === 'server' && view.id === s.serverId)) openServer(s.serverId); setTimeout(() => setChannelId(s.channelId), 60); } }} />
          </div>
        </div>
        <main className={`${showMain ? 'flex' : 'hidden md:flex'} flex-1 min-w-0 relative`}>
          {view.type === 'home' && (room ? <ChatRoom key={room._id} room={room} me={me} online={online} onBack={() => setActive(null)} />
            : <div className="m-auto text-center text-zinc-500 px-6"><div className="grid place-items-center mb-3"><DiamondLogo size={72} /></div><p className="font-semibold text-zinc-300">Welcome to Diamond Messenger</p><p className="text-sm">Pick a room, post a story, or open a server.</p></div>)}
          {view.type === 'server' && !channel && <div className="m-auto text-center text-zinc-500 px-6">{sdLoading ? <div className="skeleton w-48 h-6 mx-auto" /> : <><DiamondLogo size={56} /><p className="mt-3 font-semibold text-zinc-300">{sd?.server.name}</p><p className="text-sm">Pick a channel to get started.</p></>}</div>}
          {view.type === 'server' && channel && channel.type === 'voice' && <VoicePanel key={channel._id} channel={channel} sd={sd} voice={voice} onBack={() => setChannelId(null)} onSettings={canManageChannels ? () => setChanSettings({ channel }) : null} />}
          {view.type === 'server' && channel && channel.type !== 'voice' && <>
            <ChannelChat key={channel._id} channel={channel} server={sd.server} perms={channel.perms} timedOut={timedOut} onBack={() => setChannelId(null)} onMembers={() => setShowMembers((v) => !v)} onSettings={canManageChannels ? () => setChanSettings({ channel }) : null}
              onRevoked={(deleted) => { setChannelId(null); loadServer(view.id, { silent: true }); toast(deleted ? 'Channel deleted' : 'Access removed', deleted ? '' : 'You can no longer view this channel.', 'error'); }} />
            {showMembers && <div className="absolute md:static inset-0 z-30 md:z-auto"><MemberList members={members} roles={sd.roles} loading={membersLoading} ownerId={sd.server.owner} onClose={() => setShowMembers(false)} /></div>}
          </>}
          {view.type === 'server' && channel && channel.type === 'voice' && showMembers && null}
        </main>

        {roomModal && <RoomModal token={token} onClose={() => setRoomModal(false)} onDone={(r) => { upsert(r); setActive(r._id); socket.emit('room:join', r._id); }} />}
        {serverModal && <ServerModal initialCode={serverModal.code || ''} onClose={() => setServerModal(null)} onJoined={(s) => { loadServers().then(() => openServer(s._id)); }} />}
        {settings && sd && <ServerSettings sd={sd} onClose={() => setSettings(false)} onRefresh={() => { loadServer(sd.server._id, { silent: true }); loadServers(); loadMembers(sd.server._id); }} onDeleted={() => { setSettings(false); goHome(); loadServers(); }} />}
        {chanSettings && sd && <ChannelSettings sd={sd} channel={chanSettings.channel} createType={chanSettings.createType} onClose={() => setChanSettings(null)} onSaved={() => loadServer(sd.server._id, { silent: true })} />}
        {composer && <StoryComposer onClose={() => setComposer(false)} onPosted={loadFeed} />}
        {viewer && <StoryViewer groups={feed} startUser={viewer} onClose={() => { setViewer(null); loadFeed(); }} onChange={storyChange} />}
        {notifOpen && <NotificationPanel items={notifs.items} unread={notifs.unread} loading={notifs.loading} onClose={() => setNotifOpen(false)} onRead={() => markRead()} onClear={async () => { await api('/notifications', token, {}, 'DELETE'); setNotifs((s) => ({ ...s, items: [], unread: 0 })); }} onOpen={openNotification} />}
        {callsOpen && <CallHistory onClose={() => setCallsOpen(false)} />}
        {profileId && <ProfileCard userId={profileId} onClose={() => setProfileId(null)} />}
        {editProfile && <ProfileEditor onClose={() => setEditProfile(false)} onSaved={(p) => { setProfile(p); }} />}
        <CallLayer cl={cl} />
        <Toasts items={toasts} onClose={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
      </div>
    </AppCtx.Provider>
  );
}
