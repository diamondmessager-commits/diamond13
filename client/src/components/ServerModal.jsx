import { useEffect, useState } from 'react';
import { Compass, Image as ImageIcon, Loader2, X, Users, Globe, Lock } from 'lucide-react';
import { api, mediaUrl, uploadFile } from '../socket';
import { useApp } from '../ctx';

function ImagePick({ label, value, onChange, wide }) {
  const { me, toast } = useApp(); const [busy, setBusy] = useState(false);
  const pick = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; setBusy(true); try { const up = await uploadFile(me.token, f, wide ? 'server-banner' : 'server-icon'); onChange(up.url); } catch (x) { toast('Upload failed', x.message, 'error'); } finally { setBusy(false); } };
  return (
    <label className={`relative block cursor-pointer overflow-hidden border border-dashed border-white/20 hover:border-cyan-300/60 bg-white/5 ${wide ? 'h-24 rounded-2xl w-full' : 'w-20 h-20 rounded-3xl'}`}>
      {value ? <img src={mediaUrl(value)} alt="" className="w-full h-full object-cover" /> : <span className="absolute inset-0 grid place-items-center text-xs text-zinc-400 text-center px-2">{busy ? <Loader2 className="animate-spin" size={18} /> : <><ImageIcon size={18} className="mx-auto" />{label}</>}</span>}
      {busy && value && <span className="absolute inset-0 grid place-items-center bg-black/50"><Loader2 className="animate-spin" /></span>}
      <input type="file" hidden accept="image/jpeg,image/png,image/gif,image/webp" onChange={pick} aria-label={label} />
    </label>
  );
}
export { ImagePick };

export default function ServerModal({ onClose, onJoined, initialCode = '' }) {
  const { me, toast } = useApp();
  const [tab, setTab] = useState(initialCode ? 'join' : 'create');
  const [f, setF] = useState({ name: '', description: '', isPublic: false, icon: null, banner: null });
  const [code, setCode] = useState(initialCode); const [preview, setPreview] = useState(null);
  const [q, setQ] = useState(''); const [list, setList] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);

  useEffect(() => { if (tab !== 'discover') return; setList(null); const t = setTimeout(() => api(`/servers/discover?q=${encodeURIComponent(q)}`, me.token).then(setList).catch((e) => { setList([]); setErr(e.message); }), 250); return () => clearTimeout(t); }, [tab, q]);
  useEffect(() => { const c = code.trim().replace(/^.*[?&/]invite=|^.*\/invite\//, ''); setPreview(null); if (c.length < 6) return; const t = setTimeout(() => api(`/invites/${encodeURIComponent(c)}`, me.token).then(setPreview).catch(() => {}), 300); return () => clearTimeout(t); }, [code]);

  const create = async (e) => { e.preventDefault(); setErr(''); setBusy(true); try { const s = await api('/servers', me.token, f); toast('Server created', s.name, 'success'); onJoined(s); onClose(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  const join = async (e) => { e.preventDefault(); setErr(''); setBusy(true); try { const s = await api('/servers/join', me.token, { code }); toast(`Joined ${s.name}`, '', 'success'); onJoined(s); onClose(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  const joinPublic = async (s) => { try { await api(`/servers/${s._id}/join`, me.token, {}); onJoined(s); onClose(); } catch (x) { setErr(x.message); } };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-3" onClick={onClose}>
      <div role="dialog" aria-label="Servers" className="glass pop w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-3xl border border-white/10 p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4"><h2 className="text-lg font-extrabold dm-gradient-text">Servers</h2><button onClick={onClose} aria-label="Close"><X size={20} /></button></div>
        <div className="flex rounded-xl bg-white/5 p-1 mb-4" role="tablist">{[['create', 'Create'], ['join', 'Join'], ['discover', 'Discover']].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setErr(''); }} className={`flex-1 rounded-lg py-2 text-sm font-medium ${tab === k ? 'dm-gradient' : 'text-zinc-400'}`}>{l}</button>)}</div>
        {tab === 'create' && <form onSubmit={create} className="space-y-3">
          <ImagePick label="Banner" wide value={f.banner} onChange={(u) => setF({ ...f, banner: u })} />
          <div className="flex gap-3 items-center"><ImagePick label="Icon" value={f.icon} onChange={(u) => setF({ ...f, icon: u })} /><input className="field" placeholder="Server name" maxLength={60} required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></div>
          <textarea className="field" rows={2} placeholder="What is this server about? (optional)" maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          <label className="flex items-center gap-3 rounded-xl bg-white/5 px-3 py-2.5 cursor-pointer"><input type="checkbox" className="accent-cyan-400 w-4 h-4" checked={f.isPublic} onChange={(e) => setF({ ...f, isPublic: e.target.checked })} /><span className="text-sm"><b className="flex items-center gap-1">{f.isPublic ? <Globe size={14} /> : <Lock size={14} />}{f.isPublic ? 'Public server' : 'Private server'}</b><span className="text-zinc-500 text-xs">{f.isPublic ? 'Anyone can find and join it' : 'Invite only'}</span></span></label>
          {err && <p role="alert" className="text-sm text-rose-400">{err}</p>}
          <button disabled={busy} className="btn-primary w-full py-3 flex items-center justify-center gap-2">{busy && <Loader2 size={16} className="animate-spin" />}Create server</button></form>}
        {tab === 'join' && <form onSubmit={join} className="space-y-3">
          <p className="text-sm text-zinc-400">Paste an invitation code or link.</p>
          <input className="field" placeholder="e.g. aB3dE5gH or https://…/?invite=aB3dE5gH" value={code} onChange={(e) => setCode(e.target.value)} autoFocus required />
          {preview && <div className="card p-3 flex items-center gap-3 slide-up"><span className="w-12 h-12 rounded-2xl overflow-hidden bg-white/10 grid place-items-center font-bold">{preview.server.icon ? <img src={mediaUrl(preview.server.icon)} alt="" className="w-full h-full object-cover" /> : preview.server.name[0]}</span><div className="min-w-0"><div className="font-semibold truncate">{preview.server.name}</div><div className="text-xs text-zinc-500 flex items-center gap-1"><Users size={11} />{preview.server.memberCount} members{preview.joined && ' · already joined'}</div></div></div>}
          {err && <p role="alert" className="text-sm text-rose-400">{err}</p>}
          <button disabled={busy || !code.trim()} className="btn-primary w-full py-3">Join server</button></form>}
        {tab === 'discover' && <div className="space-y-3"><input className="field" placeholder="Search public servers" value={q} onChange={(e) => setQ(e.target.value)} />
          {err && <p role="alert" className="text-sm text-rose-400">{err}</p>}
          {list === null && [0, 1, 2].map((i) => <div key={i} className="skeleton h-16" />)}
          {list && list.length === 0 && <div className="text-center text-sm text-zinc-500 py-6"><Compass className="mx-auto mb-2" />No public servers found.</div>}
          {list && list.map((s) => <div key={s._id} className="card p-3 flex items-center gap-3"><span className="w-12 h-12 rounded-2xl overflow-hidden bg-white/10 grid place-items-center font-bold shrink-0">{s.icon ? <img src={mediaUrl(s.icon)} alt="" className="w-full h-full object-cover" /> : s.name[0]}</span><div className="min-w-0 flex-1"><div className="font-semibold truncate">{s.name}</div><div className="text-xs text-zinc-500 truncate">{s.description || `${s.memberCount} members`}</div></div>{s.joined ? <span className="text-xs text-zinc-500">Joined</span> : <button onClick={() => joinPublic(s)} className="btn-primary text-sm px-3 py-1.5">Join</button>}</div>)}</div>}
      </div>
    </div>
  );
}
