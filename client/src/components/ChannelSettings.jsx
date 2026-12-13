import { useState } from 'react';
import { X, Trash2, Loader2 } from 'lucide-react';
import { api, patch, put, del } from '../socket';
import { useApp } from '../ctx';
import { CHANNEL_PERMS, PERM_LABEL } from '../perms';

/** mode = 'create' | 'edit'. Edit includes channel-specific permission overrides (Allow / Inherit / Deny per role). */
export default function ChannelSettings({ sd, channel, createType, onClose, onSaved }) {
  const { me, toast } = useApp(); const { server, roles, perms } = sd; const edit = !!channel;
  const [f, setF] = useState({ name: channel?.name || '', description: channel?.description || '', type: channel?.type || createType || 'text', userLimit: channel?.userLimit || 0, slowmodeSeconds: channel?.slowmodeSeconds || 0 });
  const [tab, setTab] = useState('overview'); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [ow, setOw] = useState(() => JSON.parse(JSON.stringify(channel?.overwrites || []))); const [role, setRole] = useState(roles.find((r) => r.system === 'member')?._id);
  const state = (p) => { const o = ow.find((x) => x.targetType === 'role' && x.targetId === role); return !o ? 'inherit' : o.allow.includes(p) ? 'allow' : o.deny.includes(p) ? 'deny' : 'inherit'; };
  const setState = (p, s) => setOw((cur) => { const rest = cur.filter((x) => !(x.targetType === 'role' && x.targetId === role)); const o = cur.find((x) => x.targetType === 'role' && x.targetId === role) || { targetType: 'role', targetId: role, allow: [], deny: [] };
    const n = { ...o, allow: o.allow.filter((x) => x !== p), deny: o.deny.filter((x) => x !== p) }; if (s === 'allow') n.allow.push(p); if (s === 'deny') n.deny.push(p); return [...rest, n]; });
  const run = async (fn, ok) => { setErr(''); setBusy(true); try { await fn(); if (ok) toast(ok, '', 'success'); onSaved(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  const save = (e) => { e.preventDefault(); run(async () => { if (edit) await patch(`/channels/${channel._id}`, me.token, f); else await api(`/servers/${server._id}/channels`, me.token, f); onClose(); }, edit ? 'Channel updated' : 'Channel created'); };
  const saveOw = () => run(() => put(`/channels/${channel._id}/overwrites`, me.token, { overwrites: ow.filter((o) => o.allow.length || o.deny.length) }), 'Permissions saved');
  const remove = () => window.confirm(`Delete #${channel.name}? All its messages will be lost.`) && run(async () => { await del(`/channels/${channel._id}`, me.token); onClose(); }, 'Channel deleted');
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-3" onClick={onClose}>
      <div role="dialog" aria-label={edit ? 'Channel settings' : 'Create channel'} className="glass pop w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-3xl border border-white/10 p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3"><h2 className="text-lg font-extrabold dm-gradient-text">{edit ? `#${channel.name}` : 'Create channel'}</h2><button onClick={onClose} aria-label="Close"><X size={20} /></button></div>
        {edit && <div className="flex rounded-xl bg-white/5 p-1 mb-4">{[['overview', 'Overview'], ['perms', 'Permissions']].map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`flex-1 rounded-lg py-2 text-sm ${tab === k ? 'dm-gradient' : 'text-zinc-400'}`}>{l}</button>)}</div>}
        {tab === 'overview' && <form onSubmit={save} className="space-y-3">
          {!edit && <div className="grid grid-cols-3 gap-2">{[['text', 'Text'], ['voice', 'Voice'], ['announcement', 'Announce']].map(([k, l]) => <button type="button" key={k} onClick={() => setF({ ...f, type: k })} className={`rounded-xl py-2 text-sm ${f.type === k ? 'dm-gradient' : 'btn-ghost'}`}>{l}</button>)}</div>}
          <input className="field" placeholder="Channel name" maxLength={40} required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Channel name" autoFocus />
          <textarea className="field" rows={2} placeholder="Description (optional)" maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} aria-label="Description" />
          {f.type === 'voice' && <label className="block text-sm">Capacity <span className="text-zinc-500">(0 = unlimited, max 99)</span><input type="number" min={0} max={99} className="field mt-1" value={f.userLimit} onChange={(e) => setF({ ...f, userLimit: Math.max(0, Math.min(99, +e.target.value || 0)) })} /></label>}
          {f.type !== 'voice' && edit && <label className="block text-sm">Slowmode <span className="text-zinc-500">(seconds between messages, 0 = off)</span><input type="number" min={0} max={21600} className="field mt-1" value={f.slowmodeSeconds} onChange={(e) => setF({ ...f, slowmodeSeconds: Math.max(0, +e.target.value || 0) })} /></label>}
          {err && <p role="alert" className="text-sm text-rose-400">{err}</p>}
          <div className="flex gap-2"><button disabled={busy} className="btn-primary flex-1 py-2.5 flex items-center justify-center gap-2">{busy && <Loader2 size={14} className="animate-spin" />}{edit ? 'Save' : 'Create channel'}</button>{edit && <button type="button" onClick={remove} className="btn-danger px-4" aria-label="Delete channel"><Trash2 size={16} /></button>}</div></form>}
        {tab === 'perms' && <div>
          <p className="text-xs text-zinc-500 mb-2">Overrides apply on top of role permissions in this channel only. Deny wins over inherited access; Allow grants it. The owner is never affected.</p>
          <select className="field mb-3" value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role to edit">{roles.filter((r) => r.system !== 'owner').map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}</select>
          <div className="space-y-1">{CHANNEL_PERMS.map((p) => <div key={p} className="flex items-center justify-between rounded-lg px-2 py-1.5 hover:bg-white/5"><span className="text-sm">{PERM_LABEL[p]}</span>
            <div className="flex rounded-lg overflow-hidden border border-white/10 text-xs" role="radiogroup" aria-label={PERM_LABEL[p]}>{[['deny', '✕', 'bg-rose-500/80'], ['inherit', '/', 'bg-white/20'], ['allow', '✓', 'bg-emerald-500/80']].map(([s, sym, on]) => <button key={s} role="radio" aria-checked={state(p) === s} onClick={() => setState(p, s)} aria-label={s} className={`px-2.5 py-1 ${state(p) === s ? on : 'text-zinc-500 hover:bg-white/5'}`}>{sym}</button>)}</div></div>)}</div>
          {err && <p role="alert" className="text-sm text-rose-400 mt-2">{err}</p>}
          <button disabled={busy} onClick={saveOw} className="btn-primary w-full py-2.5 mt-4">Save permissions</button></div>}
      </div>
    </div>
  );
}
