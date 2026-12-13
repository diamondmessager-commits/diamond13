import { useEffect, useState } from 'react';
import { Phone, Video, X } from 'lucide-react';
import { api } from '../socket';
import { useApp } from '../ctx';
import Avatar from './Avatar';

export default function ProfileCard({ userId, onClose }) {
  const { me, startCall } = useApp(); const [u, setU] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { api(`/users/${userId}`, me.token).then(setU).catch((e) => setErr(e.message)); }, [userId]);
  const self = userId === me.id;
  return (
    <div className="fixed inset-0 z-[55] grid place-items-center bg-black/60 p-4" onClick={onClose}>
      <div role="dialog" aria-label="Profile" className="pop w-full max-w-xs rounded-3xl overflow-hidden border border-white/10 bg-[#141824] shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="h-20 relative" style={{ background: `linear-gradient(135deg, ${u?.color || '#7c5cff'}, #22d3ee88)` }}><button onClick={onClose} aria-label="Close profile" className="absolute top-2 right-2 p-1.5 rounded-full bg-black/30"><X size={16} /></button></div>
        <div className="px-5 pb-5 -mt-10">
          {err && <p role="alert" className="text-sm text-rose-400 pt-12">{err}</p>}
          {!u && !err && <div className="pt-12 space-y-2"><div className="skeleton h-5 w-1/2" /><div className="skeleton h-4 w-3/4" /></div>}
          {u && <>
            <div className="rounded-full p-1 bg-[#141824] inline-block"><Avatar name={u.username} color={u.color} src={u.avatar} size={72} dot={u.online} /></div>
            <h2 className="text-xl font-extrabold mt-1">{u.username}</h2>
            <div className="text-xs text-zinc-500">{u.online ? <span className="text-emerald-400">Online</span> : 'Offline'} · joined {new Date(u.memberSince).toLocaleDateString([], { month: 'short', year: 'numeric' })}</div>
            {u.bio && <p className="text-sm text-zinc-300 mt-3 whitespace-pre-wrap">{u.bio}</p>}
            {!self && <div className="flex gap-2 mt-4"><button disabled={!u.contact} onClick={() => { onClose(); startCall(u, 'audio'); }} className="btn-primary flex-1 py-2.5 text-sm flex items-center justify-center gap-1.5"><Phone size={15} />Call</button>
              <button disabled={!u.contact} onClick={() => { onClose(); startCall(u, 'video'); }} className="btn-ghost flex-1 py-2.5 text-sm flex items-center justify-center gap-1.5"><Video size={15} />Video</button></div>}
            {!self && !u.contact && <p className="text-[11px] text-zinc-500 mt-2">You can call people you share a room or server with.</p>}
          </>}
        </div>
      </div>
    </div>
  );
}
