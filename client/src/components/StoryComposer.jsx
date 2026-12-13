import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Type, Video, X, Loader2, RotateCcw, Search } from 'lucide-react';
import { api, uploadFile } from '../socket';
import { useApp } from '../ctx';

const BG = ['#7c5cff', '#22d3ee', '#f43f5e', '#f59e0b', '#10b981', '#ec4899', '#1f2937'];
const PRIV = [['contacts', 'My contacts', 'Everyone you share a room or server with'], ['selected', 'Only share with…', 'Pick specific people'], ['except', 'My contacts except…', 'Hide from specific people']];

export default function StoryComposer({ onClose, onPosted }) {
  const { me, toast, caps } = useApp();
  const [tab, setTab] = useState('photo');
  const [file, setFile] = useState(null); const [preview, setPreview] = useState('');
  const [text, setText] = useState(''); const [bg, setBg] = useState(BG[0]); const [caption, setCaption] = useState('');
  const [privacy, setPrivacy] = useState('contacts'); const [aud, setAud] = useState([]); const [q, setQ] = useState(''); const [found, setFound] = useState([]);
  const [prog, setProg] = useState(null); const [err, setErr] = useState(''); const job = useRef(null);
  const maxMb = tab === 'video' ? (caps?.maxVideoMb || 50) : (caps?.maxImageMb || 8);

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);
  useEffect(() => { if (q.trim().length < 2) return setFound([]); const t = setTimeout(() => api(`/users/search?q=${encodeURIComponent(q.trim())}`, me.token).then(setFound).catch(() => {}), 250); return () => clearTimeout(t); }, [q]);

  const pick = (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return; setErr('');
    if (f.size > maxMb * 1024 * 1024) return setErr(`That file is ${(f.size / 1048576).toFixed(1)} MB. The limit is ${maxMb} MB.`);
    if (!f.type.startsWith(tab === 'video' ? 'video/' : 'image/')) return setErr(`Please choose ${tab === 'video' ? 'a video' : 'an image'} file.`);
    setFile(f); setPreview(URL.createObjectURL(f));
  };
  const post = async () => {
    setErr(''); setProg(0);
    try {
      let body = { type: tab, privacy, audience: aud.map((a) => a.id), caption };
      if (tab === 'text') body = { ...body, text, background: bg };
      else { job.current = uploadFile(me.token, file, 'story', setProg); const up = await job.current; body.media = up.url; }
      setProg(100);
      const s = await api('/stories', me.token, body);
      toast('Story posted', 'It will disappear in 24 hours', 'success'); onPosted(s); onClose();
    } catch (e) { setProg(null); if (!e.cancelled) setErr(e.message); }
  };
  const ready = tab === 'text' ? text.trim().length > 0 : !!file;
  const needAud = privacy !== 'contacts' && aud.length === 0 && privacy === 'selected';
  const busy = prog !== null;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-3" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-label="Create story" className="glass pop w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-3xl border border-white/10 p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4"><h2 className="text-lg font-extrabold dm-gradient-text">New story</h2><button onClick={() => (busy ? job.current?.cancel() : onClose())} aria-label="Close"><X size={20} /></button></div>
        <div className="flex rounded-xl bg-white/5 p-1 mb-4" role="tablist">
          {[['photo', ImageIcon, 'Photo'], ['video', Video, 'Video'], ['text', Type, 'Status']].map(([k, I, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} disabled={busy} onClick={() => { setTab(k); setFile(null); setPreview(''); setErr(''); }} className={`flex-1 flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-medium ${tab === k ? 'dm-gradient' : 'text-zinc-400'}`}><I size={15} />{l}</button>))}
        </div>
        {tab === 'text' ? (
          <div className="rounded-2xl aspect-[9/12] max-h-72 w-full grid place-items-center p-5 relative" style={{ background: `linear-gradient(160deg, ${bg}, ${bg}88)` }}>
            <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, 700))} placeholder="Type a status" aria-label="Status text" className="w-full bg-transparent text-center text-xl font-semibold outline-none resize-none placeholder:text-white/50" rows={5} />
            <span className="absolute bottom-2 right-3 text-xs text-white/60">{text.length}/700</span>
          </div>
        ) : (
          <label className="block rounded-2xl border border-dashed border-white/20 bg-white/5 hover:bg-white/10 cursor-pointer overflow-hidden aspect-[9/12] max-h-72 w-full relative">
            {preview ? (tab === 'video' ? <video src={preview} controls className="w-full h-full object-contain bg-black" /> : <img src={preview} alt="Preview" className="w-full h-full object-contain bg-black" />)
              : <span className="absolute inset-0 grid place-items-center text-center text-zinc-400 text-sm p-4"><span>{tab === 'video' ? <Video className="mx-auto mb-2" /> : <ImageIcon className="mx-auto mb-2" />}Tap to choose a {tab}<br /><span className="text-xs text-zinc-500">up to {maxMb} MB</span></span></span>}
            <input type="file" hidden accept={tab === 'video' ? 'video/mp4,video/quicktime,video/webm' : 'image/jpeg,image/png,image/gif,image/webp'} onChange={pick} />
          </label>)}
        {tab === 'text' && <div className="flex gap-2 mt-3">{BG.map((c) => <button key={c} onClick={() => setBg(c)} aria-label={`Background ${c}`} className={`w-7 h-7 rounded-full ${bg === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[#161a24]' : ''}`} style={{ background: c }} />)}</div>}
        {tab !== 'text' && <input className="field mt-3" placeholder="Add a caption (optional)" maxLength={300} value={caption} onChange={(e) => setCaption(e.target.value)} />}

        <fieldset className="mt-4 space-y-1.5"><legend className="text-xs uppercase tracking-wider text-zinc-500 mb-1">Who can see this</legend>
          {PRIV.map(([k, l, d]) => <label key={k} className={`flex items-start gap-2 rounded-xl px-3 py-2 cursor-pointer ${privacy === k ? 'bg-white/10' : 'hover:bg-white/5'}`}><input type="radio" name="priv" checked={privacy === k} onChange={() => setPrivacy(k)} className="mt-1 accent-cyan-400" /><span><span className="block text-sm font-medium">{l}</span><span className="block text-xs text-zinc-500">{d}</span></span></label>)}
        </fieldset>
        {privacy !== 'contacts' && (
          <div className="mt-2">
            <div className="relative"><Search size={14} className="absolute left-3 top-3.5 text-zinc-500" /><input className="field !pl-8" placeholder="Search people by username" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            {found.length > 0 && <div className="card mt-1 divide-y divide-white/5">{found.filter((f) => !aud.some((a) => a.id === f.id)).map((f) => <button key={f.id} onClick={() => { setAud([...aud, f]); setQ(''); }} className="w-full text-left px-3 py-2 text-sm hover:bg-white/5">{f.username}</button>)}</div>}
            <div className="flex flex-wrap gap-1.5 mt-2">{aud.map((a) => <span key={a.id} className="text-xs rounded-full bg-violet-500/25 px-2.5 py-1 flex items-center gap-1">{a.username}<button aria-label={`Remove ${a.username}`} onClick={() => setAud(aud.filter((x) => x.id !== a.id))}><X size={11} /></button></span>)}</div>
          </div>)}

        {busy && <div className="mt-4" role="progressbar" aria-valuenow={prog} aria-valuemin={0} aria-valuemax={100}><div className="h-2 rounded-full bg-white/10 overflow-hidden"><div className="h-full dm-gradient transition-all" style={{ width: `${prog}%` }} /></div><p className="text-xs text-zinc-400 mt-1">{prog < 100 ? `Uploading… ${prog}%` : 'Publishing…'}</p></div>}
        {err && <p role="alert" className="mt-3 text-sm text-rose-400 flex items-center gap-2">{err}{file && !busy && <button onClick={post} className="underline inline-flex items-center gap-1"><RotateCcw size={12} />Retry</button>}</p>}
        <button onClick={post} disabled={!ready || busy || needAud} className="btn-primary w-full py-3 mt-4 flex items-center justify-center gap-2">{busy && <Loader2 size={16} className="animate-spin" />}{busy ? 'Posting…' : 'Share story'}</button>
      </div>
    </div>
  );
}
