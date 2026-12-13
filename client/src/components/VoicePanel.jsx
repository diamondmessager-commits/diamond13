import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Camera, CameraOff, Headphones, HeadphoneOff, Mic, MicOff, MonitorUp, MonitorOff, PhoneOff, Volume2, Users, Wifi, Settings, ShieldOff, UserX, Loader2 } from 'lucide-react';
import { api } from '../socket';
import { useApp } from '../ctx';
import Avatar from './Avatar';
import { screenShareSupported } from '../hooks/useVoice';

function VideoTile({ track, local, label, contain }) {
  const ref = useRef();
  useEffect(() => { const el = ref.current; if (!track || !el) return; track.attach(el); return () => { track.detach(el); }; }, [track]);
  return <div className="relative rounded-2xl overflow-hidden bg-black aspect-video"><video ref={ref} autoPlay playsInline muted={local} className={`w-full h-full ${contain ? 'object-contain' : 'object-cover'}`} /><span className="absolute left-2 bottom-2 text-xs bg-black/60 rounded-full px-2.5 py-1">{label}</span></div>;
}

export default function VoicePanel({ channel, sd, voice, onBack, onSettings }) {
  const { me, toast, caps, openProfile } = useApp();
  const { session, participants, muted, deafened, serverMuted } = voice;
  const here = session && session.channelId === channel._id;
  const perms = channel.perms; const has = (p) => perms.includes(p);
  const [mod, setMod] = useState(null); const [dur, setDur] = useState(0); const t0 = useRef(0);
  useEffect(() => { if (!here || session.status !== 'connected') return; t0.current = t0.current || Date.now(); const t = setInterval(() => setDur(Math.floor((Date.now() - t0.current) / 1000)), 1000); return () => clearInterval(t); }, [here, session?.status]);
  useEffect(() => { if (!here) t0.current = 0; }, [here]);
  const moderate = async (userId, action) => { try { await api(`/channels/${channel._id}/voice/moderate`, me.token, { userId, action }); toast('Done', '', 'success'); } catch (e) { toast('Moderation failed', e.message, 'error'); } setMod(null); };
  const shared = participants.filter((p) => p.screenTrack);
  const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const live = channel.voice || [];                                // server-side list (visible even when not joined)
  const roster = here ? participants : [];
  const full = channel.userLimit > 0 && live.length >= channel.userLimit && !here;
  const Btn = ({ on, off, danger, label, onClick, children, disabled }) => <button onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={!!on} title={label} className={`grid place-items-center w-12 h-12 rounded-full transition ${danger ? 'bg-rose-600 hover:bg-rose-500' : on ? 'bg-white text-black' : 'bg-white/10 hover:bg-white/20'} disabled:opacity-40`}>{children}</button>;

  return (
    <section className="flex flex-col h-full w-full min-w-0 bg-[radial-gradient(circle_at_50%_0%,#7c5cff18,transparent_55%),#0b0d12]">
      <header className="glass flex items-center gap-2 px-3 py-2.5 border-b border-white/5 pt-[max(.5rem,env(safe-area-inset-top))]">
        <button onClick={onBack} aria-label="Back to channels" className="md:hidden p-1"><ArrowLeft size={22} /></button>
        <Volume2 size={20} className="text-zinc-400" /><div className="flex-1 min-w-0"><div className="font-semibold truncate">{channel.name}</div><div className="text-xs text-zinc-500 flex items-center gap-2"><Users size={11} />{live.length}{channel.userLimit ? `/${channel.userLimit}` : ''} in channel
          {here && <span className={`flex items-center gap-1 ${session.status === 'connected' ? 'text-emerald-400' : 'text-amber-300'}`}><Wifi size={11} />{session.status === 'connected' ? `Connected · ${fmt(dur)}` : session.status === 'reconnecting' ? 'Reconnecting…' : 'Connecting…'}</span>}</div></div>
        {onSettings && <button onClick={onSettings} aria-label="Channel settings" className="p-2 rounded-lg hover:bg-white/10"><Settings size={18} /></button>}
      </header>
      <div className="flex-1 overflow-y-auto p-4">
        {!here ? (
          <div className="max-w-md mx-auto text-center mt-10 slide-up">
            <div className="w-20 h-20 mx-auto rounded-3xl dm-gradient grid place-items-center mb-4 shadow-[0_0_40px_#7c5cff55]"><Volume2 size={36} /></div>
            <h2 className="text-xl font-extrabold">{channel.name}</h2><p className="text-sm text-zinc-400 mt-1">{channel.description || 'Talk with your friends in real time.'}</p>
            {!caps?.livekit && <p role="alert" className="mt-4 text-sm bg-amber-500/10 border border-amber-400/30 text-amber-200 rounded-xl p-3">Voice rooms need a LiveKit server. The administrator has not configured <code>LIVEKIT_URL</code>, <code>LIVEKIT_API_KEY</code> and <code>LIVEKIT_API_SECRET</code> yet.</p>}
            {live.length > 0 && <div className="mt-5 flex flex-wrap justify-center gap-3">{live.map((p) => <div key={p.userId} className="flex flex-col items-center gap-1 w-16"><Avatar name={p.username} color={p.color} src={p.avatar} size={48} /><span className="text-xs truncate w-full">{p.username}</span></div>)}</div>}
            {has('CONNECT') ? <button onClick={() => voice.join(channel, sd.server._id)} disabled={full || !caps?.livekit || session?.status === 'connecting'} className="btn-primary px-8 py-3 mt-6 inline-flex items-center gap-2">{session?.status === 'connecting' && <Loader2 size={16} className="animate-spin" />}{full ? 'Channel is full' : 'Join voice'}</button>
              : <p className="mt-6 text-sm text-zinc-500">You don't have permission to join this voice channel.</p>}
          </div>
        ) : (
          <div className="max-w-5xl mx-auto space-y-4">
            {session.status !== 'connected' && <div role="status" className="text-center text-sm text-amber-300 flex items-center justify-center gap-2"><Loader2 size={14} className="animate-spin" />{session.status === 'reconnecting' ? 'Connection lost. Trying to reconnect…' : 'Connecting…'}</div>}
            {shared.length > 0 && <div className="grid gap-3 md:grid-cols-2">{shared.map((p) => <div key={p.id}><div className="text-xs text-cyan-300 flex items-center gap-1 mb-1"><MonitorUp size={12} />{p.local ? 'You are' : `${p.name} is`} sharing their screen</div><VideoTile track={p.screenTrack} local contain label={p.name} /></div>)}</div>}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {roster.map((p) => { const live1 = (channel.voice || []).find((x) => x.userId === p.id); const isMuted = !p.mic;
                return <div key={p.id} className={`relative card p-4 flex flex-col items-center gap-2 ${p.speaking ? 'speaking' : ''}`}>
                  {p.camTrack ? <div className="w-full"><VideoTile track={p.camTrack} local={p.local} label={p.name} /></div> : <Avatar name={p.name} color={sd.members?.find?.((m) => m.userId === p.id)?.color || live1?.color || '#7c5cff'} src={live1?.avatar} size={64} />}
                  <div className="text-sm font-medium truncate max-w-full">{p.name}{p.local && ' (you)'}</div>
                  <div className="flex items-center gap-1.5 text-zinc-400">{isMuted ? <MicOff size={14} className={live1?.serverMuted ? 'text-rose-400' : ''} /> : <Mic size={14} className="text-emerald-400" />}{live1?.deafened && <HeadphoneOff size={14} />}{p.screen && <MonitorUp size={14} className="text-cyan-300" />}</div>
                  {!p.local && <div className="absolute top-1 right-1 flex gap-0.5">
                    <button onClick={() => openProfile(p.id)} className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20">Profile</button>
                    {(has('MUTE_MEMBERS')) && <button onClick={() => setMod(mod === p.id ? null : p.id)} aria-label={`Moderate ${p.name}`} className="p-1 rounded bg-white/10 hover:bg-white/20"><ShieldOff size={12} /></button>}</div>}
                  {mod === p.id && <div className="absolute z-10 top-8 right-1 card p-1 w-40 text-xs shadow-2xl pop">
                    <button onClick={() => moderate(p.id, live1?.serverMuted ? 'unmute' : 'mute')} className="w-full text-left px-2 py-1.5 hover:bg-white/10 rounded">{live1?.serverMuted ? 'Server unmute' : 'Server mute'}</button>
                    <button onClick={() => moderate(p.id, 'deafen')} className="w-full text-left px-2 py-1.5 hover:bg-white/10 rounded">Server deafen</button>
                    <button onClick={() => moderate(p.id, 'undeafen')} className="w-full text-left px-2 py-1.5 hover:bg-white/10 rounded">Undeafen</button>
                    <button onClick={() => moderate(p.id, 'disconnect')} className="w-full text-left px-2 py-1.5 hover:bg-white/10 rounded text-rose-400 flex items-center gap-1"><UserX size={12} />Disconnect</button></div>}
                </div>; })}
            </div>
          </div>)}
      </div>
      {here && (
        <div className="glass border-t border-white/5 py-3 px-3 flex items-center justify-center gap-3 pb-[max(.75rem,env(safe-area-inset-bottom))]" role="toolbar" aria-label="Voice controls">
          <Btn on={muted} label={muted ? 'Unmute microphone' : 'Mute microphone'} onClick={voice.toggleMute}>{muted ? <MicOff size={20} /> : <Mic size={20} />}</Btn>
          <Btn on={deafened} label={deafened ? 'Undeafen' : 'Deafen'} onClick={voice.toggleDeafen}>{deafened ? <HeadphoneOff size={20} /> : <Headphones size={20} />}</Btn>
          {has('VIDEO') && <Btn on={voice.camOn} label={voice.camOn ? 'Turn camera off' : 'Turn camera on'} onClick={voice.toggleCamera}>{voice.camOn ? <Camera size={20} /> : <CameraOff size={20} />}</Btn>}
          {has('STREAM') && <Btn on={voice.sharing} label={voice.sharing ? 'Stop sharing screen' : screenShareSupported() ? 'Share your screen' : 'Screen sharing is not supported on this device'} onClick={voice.toggleScreen}>{voice.sharing ? <MonitorOff size={20} /> : <MonitorUp size={20} />}</Btn>}
          <Btn danger label="Leave voice channel" onClick={() => voice.leave()}><PhoneOff size={20} /></Btn>
        </div>)}
    </section>
  );
}

/** Compact bar shown while connected and browsing elsewhere in the app. */
export function VoiceBar({ voice, onOpen }) {
  const { session, muted, deafened } = voice; if (!session) return null;
  return (
    <div className="mx-2 mb-2 card p-2 flex items-center gap-2 slide-up" role="region" aria-label="Voice connected">
      <button onClick={onOpen} className="flex-1 min-w-0 text-left"><div className={`text-xs font-semibold ${session.status === 'connected' ? 'text-emerald-400' : 'text-amber-300'}`}>{session.status === 'connected' ? 'Voice connected' : 'Connecting…'}</div><div className="text-xs text-zinc-400 truncate">{session.name}</div></button>
      <button onClick={voice.toggleMute} aria-label={muted ? 'Unmute' : 'Mute'} className="p-2 rounded-lg hover:bg-white/10">{muted ? <MicOff size={16} className="text-rose-400" /> : <Mic size={16} />}</button>
      <button onClick={voice.toggleDeafen} aria-label={deafened ? 'Undeafen' : 'Deafen'} className="p-2 rounded-lg hover:bg-white/10">{deafened ? <HeadphoneOff size={16} className="text-rose-400" /> : <Headphones size={16} />}</button>
      <button onClick={() => voice.leave()} aria-label="Leave voice" className="p-2 rounded-lg hover:bg-rose-500/20 text-rose-400"><PhoneOff size={16} /></button>
    </div>
  );
}
