import { useEffect, useState } from 'react';
import { PhoneIncoming, PhoneOutgoing, PhoneMissed, Video, Phone, X } from 'lucide-react';
import { api } from '../socket';
import { useApp } from '../ctx';
import Avatar from './Avatar';

export default function CallHistory({ onClose }) {
  const { me, startCall } = useApp(); const [list, setList] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { api('/calls', me.token).then(setList).catch((e) => { setErr(e.message); setList([]); }); }, []);
  const label = (c) => (c.status === 'missed' ? 'Missed' : c.status === 'rejected' ? (c.direction === 'outgoing' ? 'Declined' : 'Declined') : c.status === 'cancelled' ? 'Cancelled' : c.status === 'busy' ? 'Busy' : c.duration ? `${Math.floor(c.duration / 60)}:${String(c.duration % 60).padStart(2, '0')}` : c.status);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-3" onClick={onClose}>
      <div role="dialog" aria-label="Call history" className="glass pop w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-3xl border border-white/10 p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-3"><h2 className="text-lg font-extrabold dm-gradient-text">Call history</h2><button onClick={onClose} aria-label="Close"><X size={20} /></button></div>
        {err && <p role="alert" className="text-sm text-rose-400">{err}</p>}
        {!list && [0, 1, 2].map((i) => <div key={i} className="skeleton h-14 mb-2" />)}
        {list && list.length === 0 && !err && <div className="text-center text-zinc-500 text-sm py-8"><Phone className="mx-auto mb-2" />No calls yet. Open a profile to start one.</div>}
        {list && list.map((c) => { const miss = ['missed', 'rejected', 'cancelled', 'busy'].includes(c.status); const I = miss && c.direction === 'incoming' ? PhoneMissed : c.direction === 'incoming' ? PhoneIncoming : PhoneOutgoing;
          return <div key={c._id} className="flex items-center gap-3 py-2 border-b border-white/5 last:border-0"><Avatar name={c.peer.username} color={c.peer.color} src={c.peer.avatar} size={40} />
            <div className="flex-1 min-w-0"><div className={`font-medium truncate ${miss && c.direction === 'incoming' ? 'text-rose-400' : ''}`}>{c.peer.username}</div><div className="text-xs text-zinc-500 flex items-center gap-1"><I size={12} />{c.type} · {label(c)} · {new Date(c.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div></div>
            <button onClick={() => { onClose(); startCall(c.peer, 'audio'); }} aria-label={`Call ${c.peer.username}`} className="p-2 rounded-full hover:bg-white/10"><Phone size={16} /></button>
            <button onClick={() => { onClose(); startCall(c.peer, 'video'); }} aria-label={`Video call ${c.peer.username}`} className="p-2 rounded-full hover:bg-white/10"><Video size={16} /></button></div>; })}
      </div>
    </div>
  );
}
