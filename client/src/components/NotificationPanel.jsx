import { useState } from 'react';
import { Bell, BellRing, Check, Film, Hash, Phone, Shield, Trash2, UserPlus, Volume2, X } from 'lucide-react';
import { api, del } from '../socket';
import { enablePush } from '../push';
import { useApp } from '../ctx';

const ICON = { story: Film, server_invite: UserPlus, channel_message: Hash, call: Phone, role: Shield, moderation: Shield, voice: Volume2 };
const ago = (d) => { const m = Math.floor((Date.now() - new Date(d)) / 60000); return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`; };

export default function NotificationPanel({ items, unread, loading, onClose, onRead, onClear, onOpen }) {
  const { me, toast } = useApp(); const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  const turnOn = async () => {
    try { const r = await enablePush(me.token); setPerm(typeof Notification !== 'undefined' ? Notification.permission : r);
      if (r === 'granted') toast('Notifications enabled', 'You will be notified about calls, messages and stories', 'success');
      else if (r === 'server-off') toast('Browser notifications enabled', 'Background push is not configured on the server (VAPID keys missing), so alerts only appear while the app is open.', 'info');
      else if (r === 'denied') toast('Notifications blocked', 'Enable them in your browser site settings.', 'error'); else toast('Not supported', 'This browser does not support notifications.', 'error');
    } catch (e) { toast('Could not enable notifications', e.message, 'error'); }
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/50 md:bg-transparent" onClick={onClose}>
      <div role="dialog" aria-label="Notifications" className="glass pop absolute md:left-[340px] md:top-14 inset-x-2 top-2 md:inset-x-auto md:w-96 max-h-[85dvh] flex flex-col rounded-2xl border border-white/10 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 p-4 border-b border-white/5"><h2 className="font-bold flex-1">Notifications {unread > 0 && <span className="text-xs bg-rose-500 rounded-full px-2 py-0.5 ml-1">{unread}</span>}</h2>
          {unread > 0 && <button onClick={onRead} aria-label="Mark all read" title="Mark all read" className="p-1.5 hover:bg-white/10 rounded"><Check size={16} /></button>}
          {items.length > 0 && <button onClick={onClear} aria-label="Clear all" title="Clear all" className="p-1.5 hover:bg-white/10 rounded"><Trash2 size={16} /></button>}
          <button onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        {perm !== 'granted' && perm !== 'unsupported' && <button onClick={turnOn} className="m-3 mb-0 rounded-xl dm-gradient px-3 py-2.5 text-sm font-medium flex items-center gap-2 justify-center"><BellRing size={16} />{perm === 'denied' ? 'Notifications blocked in browser' : 'Enable browser notifications'}</button>}
        <div className="overflow-y-auto p-2">
          {loading && [0, 1, 2].map((i) => <div key={i} className="skeleton h-14 m-1" />)}
          {!loading && items.length === 0 && <div className="text-center text-sm text-zinc-500 py-10"><Bell className="mx-auto mb-2" />You're all caught up.</div>}
          {items.map((n) => { const I = ICON[n.type] || Bell; return (
            <button key={n._id} onClick={() => onOpen(n)} className={`w-full text-left flex gap-3 rounded-xl p-3 hover:bg-white/5 ${n.read ? 'opacity-60' : ''}`}>
              <span className={`w-9 h-9 rounded-xl grid place-items-center shrink-0 ${n.read ? 'bg-white/10' : 'dm-gradient'}`}><I size={16} /></span>
              <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{n.title}{n.count > 1 && <span className="text-xs text-zinc-400"> ({n.count})</span>}</span>{n.body && <span className="block text-xs text-zinc-400 truncate">{n.body}</span>}{n.type === 'server_invite' && !n.read && <span className="inline-block mt-1 text-xs text-cyan-300">Tap to join →</span>}</span>
              <span className="text-[11px] text-zinc-500">{ago(n.updatedAt || n.createdAt)}</span></button>); })}
        </div>
      </div>
    </div>
  );
}
