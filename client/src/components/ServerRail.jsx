import { Compass, MessageCircle, Plus } from 'lucide-react';
import DiamondLogo from './DiamondLogo';
import { mediaUrl } from '../socket';

export default function ServerRail({ servers, view, homeUnread, onHome, onServer, onAdd, loading }) {
  return (
    <nav aria-label="Servers" className="w-[68px] shrink-0 h-full bg-[#0d1017] border-r border-white/5 flex flex-col items-center gap-2 py-3 overflow-y-auto no-scrollbar pt-[max(.75rem,env(safe-area-inset-top))]">
      <button onClick={onHome} aria-label="Home" title="Home" className={`rail-btn ${view.type === 'home' ? 'active' : ''}`}><DiamondLogo size={30} />{homeUnread > 0 && <span className="absolute -bottom-0 -right-0 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-[10px] grid place-items-center border-2 border-[#0d1017]">{homeUnread}</span>}</button>
      <div className="w-8 h-px bg-white/10" />
      {loading && [0, 1].map((i) => <div key={i} className="skeleton w-12 h-12 !rounded-3xl" />)}
      {servers.map((s) => (
        <button key={s._id} onClick={() => onServer(s._id)} aria-label={`${s.name}${s.unread ? `, ${s.unread} unread` : ''}`} title={s.name} className={`rail-btn ${view.type === 'server' && view.id === s._id ? 'active' : ''}`}>
          {s.icon ? <img src={mediaUrl(s.icon)} alt="" className="w-full h-full object-cover" /> : <span className="text-sm">{s.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase()}</span>}
          {s.unread > 0 && !(view.type === 'server' && view.id === s._id) && <span className="absolute -bottom-0 -right-0 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-[10px] grid place-items-center border-2 border-[#0d1017]">{s.unread > 99 ? '99+' : s.unread}</span>}
        </button>))}
      <button onClick={onAdd} aria-label="Add or join a server" title="Add / join a server" className="rail-btn text-emerald-400 hover:!bg-emerald-500 hover:text-white"><Plus size={22} /></button>
    </nav>
  );
}
