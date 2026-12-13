import { Bell, LogOut, Phone, Plus } from 'lucide-react';
import StoryBar from './StoryBar';
import DiamondLogo from './DiamondLogo';
import Avatar from './Avatar';
import InstallApp from '../InstallApp';

export default function Sidebar({ me, rooms, active, online, onSelect, onAdd, onLogout, feed = [], feedLoading, onStory, onCompose, unreadNotif = 0, onNotif, onCalls, onProfile }) {
  return (
    <aside className="flex flex-col h-full w-full md:w-72 bg-[#12151c] md:border-r border-white/5">
      <div className="flex items-center justify-between p-4"><div className="flex items-center gap-2"><DiamondLogo size={34} /><span className="text-lg font-extrabold tracking-tight">Diamond Messenger</span></div>
        <div className="flex items-center gap-1">
          <button onClick={onCalls} aria-label="Call history" className="grid place-items-center w-9 h-9 rounded-xl btn-ghost"><Phone size={17} /></button>
          <button onClick={onNotif} aria-label={`Notifications${unreadNotif ? `, ${unreadNotif} unread` : ''}`} className="relative grid place-items-center w-9 h-9 rounded-xl btn-ghost"><Bell size={17} />{unreadNotif > 0 && <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-rose-500 text-[10px] grid place-items-center">{unreadNotif > 99 ? '99+' : unreadNotif}</span>}</button>
          <button onClick={onAdd} aria-label="Create or join a room" className="grid place-items-center w-9 h-9 rounded-xl btn-primary"><Plus size={20} /></button></div></div>
      <InstallApp />
      <StoryBar feed={feed} me={me} loading={feedLoading} onOpen={onStory} onCompose={onCompose} />
      <div className="flex-1 overflow-y-auto px-2 space-y-1">
        {rooms.length === 0 && <p className="text-sm text-zinc-500 p-4">No rooms yet. Create one or join with a 6-character code.</p>}
        {rooms.map((r) => {
          const on = r.members.filter((m) => online.has(m._id)).length;
          return (
            <button key={r._id} onClick={() => onSelect(r._id)} className={`w-full flex items-center gap-3 rounded-xl p-3 text-left ${active === r._id ? 'bg-white/10' : 'hover:bg-white/5'}`}>
              <span className="grid place-items-center w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500/40 to-cyan-400/30 font-bold">{r.name.slice(0, 1).toUpperCase()}</span>
              <span className="min-w-0"><span className="block font-medium truncate">{r.name}</span><span className="block text-xs text-zinc-400">{r.members.length} members, {on} online</span></span>
            </button>);
        })}
      </div>
      <div className="flex items-center gap-3 p-4 border-t border-white/5">
        <button onClick={onProfile} aria-label="Edit your profile" className="flex items-center gap-3 flex-1 min-w-0 text-left"><Avatar name={me.username} color={me.color} src={me.avatar} dot={true} /><span className="flex-1 min-w-0"><span className="block font-medium truncate">{me.username}</span><span className="block text-xs text-emerald-400">Online</span></span></button>
        <button onClick={onLogout} aria-label="Sign out" className="text-zinc-400 hover:text-white"><LogOut size={19} /></button>
      </div>
    </aside>
  );
}
