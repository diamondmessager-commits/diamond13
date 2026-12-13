import { X } from 'lucide-react';
import Avatar from './Avatar';
import { useApp } from '../ctx';

export default function MemberList({ members, roles, loading, onClose, ownerId }) {
  const { openProfile } = useApp();
  const roleOf = (m) => m.roles.map((id) => roles.find((r) => r._id === id)).filter(Boolean).sort((a, b) => b.position - a.position)[0];
  const sorted = [...members].sort((a, b) => (b.online - a.online) || a.username.localeCompare(b.username));
  const groups = [['Online', sorted.filter((m) => m.online)], ['Offline', sorted.filter((m) => !m.online)]];
  return (
    <aside className="w-full md:w-60 h-full bg-[#12151c] border-l border-white/5 overflow-y-auto" aria-label="Members">
      <div className="flex items-center justify-between p-3 md:hidden"><b>Members</b><button onClick={onClose} aria-label="Close members"><X size={18} /></button></div>
      {loading && <div className="p-3 space-y-2">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-9" />)}</div>}
      {groups.map(([title, list]) => list.length > 0 && (
        <div key={title} className="px-2 pt-3"><div className="text-[11px] uppercase tracking-wider text-zinc-500 px-2 mb-1">{title} — {list.length}</div>
          {list.map((m) => { const r = roleOf(m); const timed = m.timeoutUntil && new Date(m.timeoutUntil) > new Date();
            return <button key={m.userId} onClick={() => openProfile(m.userId)} className={`w-full flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-white/5 text-left ${m.online ? '' : 'opacity-50'}`}>
              <Avatar name={m.username} color={m.color} src={m.avatar} size={30} dot={m.online} />
              <span className="min-w-0 flex-1"><span className="block text-sm truncate" style={{ color: r && r.system !== 'member' ? r.color : undefined }}>{m.nickname || m.username}{m.userId === ownerId && ' 👑'}</span>{timed && <span className="block text-[10px] text-amber-400">timed out</span>}</span></button>; })}
        </div>))}
    </aside>
  );
}
