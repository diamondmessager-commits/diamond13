import { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, Send, Trash2, X, Heart } from 'lucide-react';
import { api, del, mediaUrl, socket } from '../socket';
import { useApp } from '../ctx';
import Avatar from './Avatar';

const REACT = ['❤️', '🔥', '😂', '😮', '👏', '😢'];
const ago = (d) => { const m = Math.floor((Date.now() - new Date(d)) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`; };

export default function StoryViewer({ groups, startUser, onClose, onChange }) {
  const { me, toast } = useApp();
  const [gi, setGi] = useState(Math.max(0, groups.findIndex((g) => g.user.id === startUser)));
  const [si, setSi] = useState(0); const [paused, setPaused] = useState(false); const [key, setKey] = useState(0);
  const [panel, setPanel] = useState(false); const [info, setInfo] = useState(null); const [reply, setReply] = useState(''); const [confirm, setConfirm] = useState(false);
  const vid = useRef(); const g = groups[gi]; const s = g && g.stories[si]; const mine = g && g.user.id === me.id;

  const next = useCallback(() => {
    if (si < g.stories.length - 1) { setSi(si + 1); setKey((k) => k + 1); }
    else if (gi < groups.length - 1) { setGi(gi + 1); setSi(0); setKey((k) => k + 1); } else onClose();
  }, [si, gi, g, groups.length]);
  const prev = () => { if (si > 0) { setSi(si - 1); setKey((k) => k + 1); } else if (gi > 0) { setGi(gi - 1); setSi(0); setKey((k) => k + 1); } };

  useEffect(() => { if (!s) return; setInfo(null); setPanel(false); if (!mine) api(`/stories/${s._id}/view`, me.token, {}).then(() => onChange({ type: 'viewed', id: s._id })).catch(() => {}); }, [s?._id]);
  useEffect(() => { if (s && s.type !== 'video' && !paused && !panel) { const t = setTimeout(next, 5500); return () => clearTimeout(t); } }, [s?._id, paused, panel, key]);
  useEffect(() => { const k = (e) => { if (e.key === 'ArrowRight') next(); if (e.key === 'ArrowLeft') prev(); if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [next]);
  // live updates for the author: viewers / reactions / replies arrive over the socket
  useEffect(() => {
    if (!mine || !s) return;
    const reload = () => panel && api(`/stories/${s._id}/viewers`, me.token).then(setInfo).catch(() => {});
    socket.on('story:viewed', reload); socket.on('story:reply', reload); socket.on('story:reaction', reload);
    return () => { socket.off('story:viewed', reload); socket.off('story:reply', reload); socket.off('story:reaction', reload); };
  }, [mine, s?._id, panel]);
  useEffect(() => { if (vid.current) paused || panel ? vid.current.pause() : vid.current.play().catch(() => {}); }, [paused, panel, s?._id]);

  if (!s) return null;
  const openPanel = async () => { setPanel(true); try { setInfo(await api(`/stories/${s._id}/viewers`, me.token)); } catch (e) { toast('Could not load viewers', e.message, 'error'); } };
  const react = async (emoji) => { try { await api(`/stories/${s._id}/react`, me.token, { emoji }); onChange({ type: 'react', id: s._id, emoji }); toast(`Reacted ${emoji}`, '', 'success'); } catch (e) { toast('Could not react', e.message, 'error'); } };
  const send = async (e) => { e.preventDefault(); if (!reply.trim()) return; try { await api(`/stories/${s._id}/reply`, me.token, { text: reply }); setReply(''); toast('Reply sent', '', 'success'); } catch (x) { toast('Could not send reply', x.message, 'error'); } };
  const remove = async () => { try { await del(`/stories/${s._id}`, me.token); onChange({ type: 'deleted', id: s._id }); toast('Story deleted', '', 'success'); setConfirm(false); if (g.stories.length > 1) { setSi(Math.max(0, si - 1)); } else onClose(); } catch (e) { toast('Could not delete', e.message, 'error'); } };

  return (
    <div className="fixed inset-0 z-[60] bg-black grid place-items-center" role="dialog" aria-label={`${g.user.username}'s story`}>
      <div className="relative w-full h-full sm:h-[94dvh] sm:max-w-[420px] sm:rounded-3xl overflow-hidden bg-[#0b0d12] flex flex-col">
        <div className="absolute top-0 inset-x-0 z-20 p-3 pt-[max(.75rem,env(safe-area-inset-top))] bg-gradient-to-b from-black/70 to-transparent">
          <div className="flex gap-1 mb-3">{g.stories.map((x, i) => <div key={x._id} className="h-[3px] flex-1 rounded bg-white/30 overflow-hidden"><div key={i === si ? key : 'x'} className="h-full bg-white origin-left" style={{ transform: i < si ? 'scaleX(1)' : 'scaleX(0)', animation: i === si && x.type !== 'video' ? `storyBar 5.5s linear forwards` : undefined, animationPlayState: paused || panel ? 'paused' : 'running' }} /></div>)}</div>
          <div className="flex items-center gap-2"><Avatar name={g.user.username} color={g.user.color} src={g.user.avatar} size={36} /><div className="flex-1 min-w-0"><div className="text-sm font-semibold truncate">{mine ? 'Your story' : g.user.username}</div><div className="text-[11px] text-zinc-300">{ago(s.createdAt)}</div></div>
            {mine && <button onClick={() => setConfirm(true)} aria-label="Delete story" className="p-2 text-white/80 hover:text-rose-400"><Trash2 size={18} /></button>}
            <button onClick={onClose} aria-label="Close stories" className="p-2"><X size={22} /></button></div>
        </div>
        <div className="flex-1 grid place-items-center select-none" onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)}>
          {s.type === 'text' && <div className="w-full h-full grid place-items-center p-8 text-center" style={{ background: `linear-gradient(160deg, ${s.background}, ${s.background}77)` }}><p className="text-2xl sm:text-3xl font-bold break-words whitespace-pre-wrap">{s.text}</p></div>}
          {s.type === 'photo' && <img src={mediaUrl(s.media)} alt={s.caption || 'Story photo'} className="max-w-full max-h-full object-contain" draggable={false} />}
          {s.type === 'video' && <video ref={vid} key={s._id} src={mediaUrl(s.media)} autoPlay playsInline onEnded={next} className="max-w-full max-h-full" />}
          <button aria-label="Previous" onClick={prev} className="absolute left-0 top-20 bottom-24 w-1/3" /><button aria-label="Next" onClick={next} className="absolute right-0 top-20 bottom-24 w-1/3" />
        </div>
        {s.caption && <div className="absolute bottom-24 inset-x-0 text-center px-6 text-sm"><span className="bg-black/50 rounded-xl px-3 py-1.5 inline-block">{s.caption}</span></div>}
        <div className="absolute bottom-0 inset-x-0 z-20 p-3 pb-[max(.75rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-black/80 to-transparent">
          {mine ? <button onClick={openPanel} className="mx-auto flex items-center gap-2 text-sm bg-white/10 rounded-full px-4 py-2"><Eye size={16} />{s.viewCount} view{s.viewCount === 1 ? '' : 's'}</button> : (
            <div className="space-y-2">
              <div className="flex justify-center gap-1">{REACT.map((r) => <button key={r} onClick={() => react(r)} aria-label={`React ${r}`} className={`text-xl px-1.5 hover:scale-125 transition-transform ${s.myReaction === r ? 'drop-shadow-[0_0_6px_#22d3ee]' : ''}`}>{r}</button>)}</div>
              <form onSubmit={send} className="flex gap-2"><input value={reply} onChange={(e) => setReply(e.target.value)} maxLength={500} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)} placeholder={`Reply to ${g.user.username}…`} aria-label="Reply" className="flex-1 rounded-full bg-white/10 border border-white/20 px-4 py-2 text-sm outline-none focus:border-cyan-300" /><button aria-label="Send reply" className="p-2.5 rounded-full dm-gradient"><Send size={16} /></button></form>
            </div>)}
        </div>
        {panel && (
          <div className="absolute inset-x-0 bottom-0 z-30 max-h-[70%] glass rounded-t-3xl border-t border-white/10 p-4 overflow-y-auto slide-up">
            <div className="flex items-center justify-between mb-3"><h3 className="font-bold">Viewers {info ? `(${info.viewCount})` : ''}</h3><button onClick={() => setPanel(false)} aria-label="Close viewers"><X size={18} /></button></div>
            {!info ? <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-10" />)}</div> : <>
              {info.viewers.length === 0 && <p className="text-sm text-zinc-500">No views yet.</p>}
              {info.viewers.map((v, i) => <div key={i} className="flex items-center gap-2 py-1.5"><Avatar name={v.user.username} color={v.user.color} src={v.user.avatar} size={32} /><div className="flex-1 min-w-0"><div className="text-sm truncate">{v.user.username}</div><div className="text-[11px] text-zinc-500">{ago(v.viewedAt)}</div></div>{v.reaction && <span className="text-lg">{v.reaction}</span>}</div>)}
              {info.replies.length > 0 && <><h4 className="text-xs uppercase tracking-wider text-zinc-500 mt-4 mb-2">Replies</h4>{info.replies.map((r) => <div key={r._id} className="rounded-xl bg-white/5 px-3 py-2 mb-1.5 text-sm"><b className="text-xs" style={{ color: r.user.color }}>{r.user.username}</b><div>{r.text}</div></div>)}</>}</>}
          </div>)}
        {confirm && <div className="absolute inset-0 z-40 bg-black/70 grid place-items-center p-6"><div className="glass pop rounded-2xl border border-white/10 p-5 w-full"><h3 className="font-bold mb-1">Delete this story?</h3><p className="text-sm text-zinc-400 mb-4">It will be removed for everyone, including its viewers and replies.</p><div className="flex gap-2"><button onClick={() => setConfirm(false)} className="btn-ghost flex-1 py-2">Cancel</button><button onClick={remove} className="btn-danger flex-1 py-2">Delete</button></div></div></div>}
      </div>
    </div>
  );
}
