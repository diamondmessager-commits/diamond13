import { useState } from 'react';
import { ChevronDown, Hash, Megaphone, Mic, MicOff, Headphones, Plus, Settings, Volume2, LogOut, Lock } from 'lucide-react';
import Avatar from './Avatar';
import { mediaUrl } from '../socket';

export default function ServerSidebar({ sd, activeChannel, voiceChannelId, online, onSelect, onSettings, onCreateChannel, onLeave, onVoiceUser, loading }) {
  const [menu, setMenu] = useState(false);
  if (loading || !sd) return <aside className="flex flex-col h-full w-full md:w-60 bg-[#12151c] p-4 space-y-3">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-8" />)}</aside>;
  const { server, channels, perms } = sd; const has = (p) => perms.includes(p);
  const canManage = has('MANAGE_SERVER') || has('MANAGE_ROLES') || has('MANAGE_CHANNELS') || has('KICK_MEMBERS') || has('BAN_MEMBERS') || has('MANAGE_INVITES') || has('HANDLE_REPORTS') || has('CREATE_INVITES') || sd.isOwner;
  const icon = (c) => (c.type === 'voice' ? <Volume2 size={17} /> : c.type === 'announcement' ? <Megaphone size={17} /> : <Hash size={17} />);
  return (
    <aside className="flex flex-col h-full w-full md:w-60 bg-[#12151c] md:border-r border-white/5">
      <div className="relative">
        <button onClick={() => setMenu(!menu)} aria-expanded={menu} className="w-full text-left relative overflow-hidden border-b border-white/5 pt-[max(0px,env(safe-area-inset-top))]">
          {server.banner && <img src={mediaUrl(server.banner)} alt="" className="absolute inset-0 w-full h-full object-cover opacity-30" />}
          <span className="relative flex items-center gap-2 px-4 py-4"><span className="font-bold truncate flex-1">{server.name}</span><ChevronDown size={18} className={`transition-transform ${menu ? 'rotate-180' : ''}`} /></span>
        </button>
        {menu && <div className="absolute z-30 left-2 right-2 top-full mt-1 card p-1.5 pop shadow-2xl" onMouseLeave={() => setMenu(false)}>
          {canManage && <button onClick={() => { setMenu(false); onSettings(); }} className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-white/10"><Settings size={15} />Server settings</button>}
          {has('MANAGE_CHANNELS') && <button onClick={() => { setMenu(false); onCreateChannel(); }} className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-white/10"><Plus size={15} />Create channel</button>}
          {!sd.isOwner && <button onClick={() => { setMenu(false); onLeave(); }} className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-rose-400 hover:bg-rose-500/10"><LogOut size={15} />Leave server</button>}
        </div>}
      </div>
      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        {channels.length === 0 && <p className="text-sm text-zinc-500 p-3">No channels you can see yet.</p>}
        {['text', 'announcement', 'voice'].map((t) => {
          const list = channels.filter((c) => (t === 'text' ? c.type === 'text' : c.type === t)); if (!list.length) return null;
          return <div key={t} className="mb-2"><div className="flex items-center justify-between px-2 pt-2 pb-1 text-[11px] uppercase tracking-wider text-zinc-500"><span>{t === 'text' ? 'Text channels' : t === 'announcement' ? 'Announcements' : 'Voice channels'}</span>{has('MANAGE_CHANNELS') && <button onClick={() => onCreateChannel(t)} aria-label={`Create ${t} channel`} className="hover:text-white"><Plus size={14} /></button>}</div>
            {list.map((c) => (
              <div key={c._id}>
                <button onClick={() => onSelect(c)} className={`w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left group ${activeChannel === c._id ? 'bg-white/10 text-white' : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'} ${c.unread > 0 && activeChannel !== c._id ? '!text-white font-semibold' : ''}`}>
                  {icon(c)}<span className="flex-1 truncate text-sm">{c.name}</span>
                  {c.type === 'voice' && c.userLimit > 0 && <span className="text-[10px] text-zinc-500">{c.voice.length}/{c.userLimit}</span>}
                  {c.unread > 0 && activeChannel !== c._id && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] grid place-items-center">{c.unread > 99 ? '99+' : c.unread}</span>}
                </button>
                {c.type === 'voice' && c.voice.length > 0 && <div className="ml-6 mb-1 space-y-0.5">{c.voice.map((p) => (
                  <button key={p.userId} onClick={() => onVoiceUser(p.userId)} className="w-full flex items-center gap-2 px-2 py-0.5 text-xs text-zinc-400 hover:text-white rounded">
                    <Avatar name={p.username} color={p.color} src={p.avatar} size={20} /><span className="truncate flex-1 text-left">{p.username}</span>
                    {(p.muted || p.serverMuted) && <MicOff size={12} className={p.serverMuted ? 'text-rose-400' : ''} />}{p.deafened && <Headphones size={12} />}</button>))}</div>}
              </div>))}
          </div>;
        })}
      </div>
    </aside>
  );
}
