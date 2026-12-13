import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Hash, Megaphone, Image as ImageIcon, Pin, Send, Settings, Users, X, Lock, Loader2, Trash2, Flag } from 'lucide-react';
import { api, emitAck, socket, uploadFile } from '../socket';
import { useApp } from '../ctx';
import MessageBubble from './MessageBubble';

export default function ChannelChat({ channel, server, perms, timedOut, onBack, onMembers, onSettings, onRevoked }) {
  const { me, toast, openProfile } = useApp();
  const id = channel._id;
  const [msgs, setMsgs] = useState([]); const [loading, setLoading] = useState(true); const [loadErr, setLoadErr] = useState('');
  const [text, setText] = useState(''); const [reply, setReply] = useState(null); const [typing, setTyping] = useState({}); const [more, setMore] = useState(true);
  const [pins, setPins] = useState(null); const [light, setLight] = useState(null); const [del, setDel] = useState(null); const [rep, setRep] = useState(null); const [repText, setRepText] = useState('');
  const [prog, setProg] = useState(null); const [slowUntil, setSlowUntil] = useState(0);
  const box = useRef(), end = useRef(), stick = useRef(true), lastT = useRef(0), busy = useRef(false);
  const has = (p) => perms.includes(p);
  const reason = timedOut ? 'You are timed out and cannot send messages.' : !has('SEND_MESSAGES') ? 'You do not have permission to send messages in this channel.'
    : channel.type === 'announcement' && !has('MANAGE_MESSAGES') ? 'Only moderators can post announcements.' : '';

  const join = () => emitAck('channel:join', { channelId: id }).then((r) => { if (r.error) onRevoked && onRevoked(); });
  useEffect(() => {
    setMsgs([]); setLoading(true); setLoadErr(''); setReply(null); setTyping({}); setPins(null); stick.current = true;
    join(); socket.on('connect', join);
    api(`/channels/${id}/messages`, me.token).then((l) => { setMsgs(l); setMore(l.length === 40); setLoading(false); emitAck('channel:read', { channelId: id }); }).catch((e) => { setLoadErr(e.message); setLoading(false); });
    const onNew = (m) => { if (m.roomId !== id) return; setMsgs((p) => (p.some((x) => x._id === m._id) ? p : [...p, m])); setTyping((t) => ({ ...t, [m.sender]: 0 })); if (document.visibilityState === 'visible') emitAck('channel:read', { channelId: id }); };
    const onDel = (d) => d.roomId === id && setMsgs((p) => p.map((m) => (m._id === d.id ? { _id: m._id, roomId: m.roomId, sender: m.sender, name: m.name, color: m.color, createdAt: m.createdAt, type: m.type, deleted: true, reactions: {} } : m)));
    const onReact = (d) => d.roomId === id && setMsgs((p) => p.map((m) => (m._id === d.id ? { ...m, reactions: d.reactions } : m)));
    const onPinEv = (d) => { if (d.roomId !== id) return; setMsgs((p) => p.map((m) => (m._id === d.id ? { ...m, pinned: d.pinned } : m))); setPins((p) => (p ? null : p)); };
    const onTyp = (d) => { if (d.channelId !== id) return; setTyping((t) => ({ ...t, [d.userId]: Date.now(), [`n${d.userId}`]: d.name })); setTimeout(() => setTyping((t) => (Date.now() - (t[d.userId] || 0) > 2400 ? { ...t, [d.userId]: 0 } : t)), 2500); };
    const onRev = (d) => d.channelId === id && onRevoked && onRevoked(d.deleted);
    socket.on('channel:message:new', onNew); socket.on('channel:message:deleted', onDel); socket.on('channel:message:reaction', onReact); socket.on('channel:message:pinned', onPinEv); socket.on('channel:typing', onTyp); socket.on('channel:revoked', onRev);
    return () => { socket.off('connect', join); socket.off('channel:message:new', onNew); socket.off('channel:message:deleted', onDel); socket.off('channel:message:reaction', onReact); socket.off('channel:message:pinned', onPinEv); socket.off('channel:typing', onTyp); socket.off('channel:revoked', onRev); emitAck('channel:leave', { channelId: id }); };
  }, [id]);
  useEffect(() => { if (stick.current) end.current?.scrollIntoView(); }, [msgs.length]);

  const onScroll = async () => {
    const b = box.current; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 120;
    if (b.scrollTop < 60 && more && !busy.current && msgs.length) {
      busy.current = true; const prev = b.scrollHeight;
      try { const l = await api(`/channels/${id}/messages?before=${encodeURIComponent(msgs[0].createdAt)}`, me.token); setMore(l.length === 40); setMsgs((p) => [...l, ...p]); requestAnimationFrame(() => { b.scrollTop = b.scrollHeight - prev; }); } finally { busy.current = false; }
    }
  };
  const send = async (payload) => {
    const tempId = 't' + Date.now() + Math.random(); const base = { channelId: id, replyTo: reply ? { id: reply.id } : undefined, ...payload };
    stick.current = true;
    setMsgs((x) => [...x, { _id: tempId, roomId: id, sender: me.id, name: me.username, color: me.color, createdAt: new Date().toISOString(), reactions: {}, status: 'sending', type: payload.media ? 'image' : 'text', text: payload.text || '', media: payload.preview, replyTo: reply || undefined }]);
    setReply(null);
    const r = await emitAck('channel:message:send', base);
    if (r.error) { setMsgs((x) => x.filter((y) => y._id !== tempId)); toast('Message not sent', r.error, 'error'); if (/Slowmode: wait (\d+)s/.test(r.error)) setSlowUntil(Date.now() + 1000 * Number(RegExp.$1)); if (payload.text) setText(payload.text); return; }
    setMsgs((x) => (x.some((y) => y._id === r._id) ? x.filter((y) => y._id !== tempId) : x.map((y) => (y._id === tempId ? { ...r, status: 'sent' } : y))));
  };
  const submit = (e) => { e.preventDefault(); if (!text.trim() || reason) return; const t = text.trim(); setText(''); send({ text: t }); };
  const onType = (e) => { setText(e.target.value); if (Date.now() - lastT.current > 1500) { lastT.current = Date.now(); emitAck('channel:typing', { channelId: id }); } };
  const pick = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    setProg(0);
    try { const up = await uploadFile(me.token, f, 'channel', setProg); await send({ media: up.url, text: '', preview: up.url }); }
    catch (x) { if (!x.cancelled) toast('Upload failed', x.message, 'error'); } finally { setProg(null); }
  };
  const doDelete = async () => { const r = await emitAck('channel:message:delete', { id: del._id }); if (r.error) toast('Could not delete', r.error, 'error'); setDel(null); };
  const doReport = async () => { try { await api(`/channels/${id}/messages/${rep._id}/report`, me.token, { reason: repText }); toast('Report sent', 'Moderators have been notified', 'success'); } catch (e) { toast('Could not report', e.message, 'error'); } setRep(null); setRepText(''); };
  const loadPins = async () => { setPins([]); try { setPins(await api(`/channels/${id}/pins`, me.token)); } catch { setPins([]); } };
  const typers = Object.keys(typing).filter((k) => !k.startsWith('n') && typing[k] && k !== me.id).map((k) => typing[`n${k}`]);
  const Icon = channel.type === 'announcement' ? Megaphone : Hash;

  return (
    <section className="flex flex-col h-full w-full min-w-0 bg-[#0b0d12]">
      <header className="glass sticky top-0 z-20 flex items-center gap-2 px-3 py-2.5 border-b border-white/5 pt-[max(.5rem,env(safe-area-inset-top))]">
        <button onClick={onBack} aria-label="Back to channels" className="md:hidden p-1"><ArrowLeft size={22} /></button>
        <Icon size={20} className="text-zinc-400 shrink-0" />
        <div className="min-w-0 flex-1"><div className="font-semibold truncate">{channel.name}</div>{channel.description && <div className="text-xs text-zinc-500 truncate">{channel.description}</div>}</div>
        <button onClick={loadPins} aria-label="Pinned messages" className="p-2 rounded-lg hover:bg-white/10 text-zinc-300"><Pin size={18} /></button>
        <button onClick={onMembers} aria-label="Toggle member list" className="p-2 rounded-lg hover:bg-white/10 text-zinc-300"><Users size={18} /></button>
        {onSettings && <button onClick={onSettings} aria-label="Channel settings" className="p-2 rounded-lg hover:bg-white/10 text-zinc-300"><Settings size={18} /></button>}
      </header>
      <div ref={box} onScroll={onScroll} className="flex-1 overflow-y-auto py-3 space-y-1">
        {loading && <div className="px-4 space-y-3">{[0, 1, 2, 3].map((i) => <div key={i} className="flex gap-2"><div className="skeleton w-8 h-8 !rounded-full" /><div className="skeleton h-12 w-2/3" /></div>)}</div>}
        {loadErr && <div role="alert" className="m-6 card p-4 text-sm text-rose-300">{loadErr}</div>}
        {!loading && !loadErr && msgs.length === 0 && <div className="text-center mt-16 text-zinc-500"><Icon className="mx-auto mb-2" size={36} /><p className="font-semibold text-zinc-300">Welcome to #{channel.name}</p><p className="text-sm">This is the start of the channel. {!reason && 'Say hello!'}</p></div>}
        {msgs.map((m) => <MessageBubble key={m._id} m={m} mine={m.sender === me.id} me={me.id} onReply={(x) => setReply({ id: x._id, name: x.name, text: x.text || 'Attachment' })} onReact={(mid, emoji) => has('ADD_REACTIONS') && emitAck('channel:message:react', { id: mid, emoji })} onImage={setLight}
          onDelete={setDel} canDelete={has('MANAGE_MESSAGES')} canPin={has('PIN_MESSAGES')} onPin={(x) => emitAck('channel:message:pin', { id: x._id, pinned: !x.pinned }).then((r) => r.error && toast('Could not pin', r.error, 'error'))} onReport={setRep} onProfile={openProfile} />)}
        <div ref={end} />
      </div>
      <div className="h-5 px-4 text-xs text-cyan-300">{typers.length > 0 && `${typers.join(', ')} ${typers.length > 1 ? 'are' : 'is'} typing...`}</div>
      <div className="px-3 pb-[max(.75rem,env(safe-area-inset-bottom))]">
        {prog !== null && <div className="mb-1 flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={12} className="animate-spin" />Uploading {prog}%<div className="flex-1 h-1 bg-white/10 rounded"><div className="h-full dm-gradient rounded" style={{ width: `${prog}%` }} /></div></div>}
        {reply && <div className="flex items-center gap-2 rounded-t-xl bg-white/5 px-3 py-2 text-xs border-l-2 border-violet-400"><div className="flex-1 min-w-0"><b>{reply.name}</b><div className="truncate opacity-70">{reply.text}</div></div><button onClick={() => setReply(null)} aria-label="Cancel reply"><X size={16} /></button></div>}
        {reason ? <div className="flex items-center gap-2 rounded-2xl bg-[#161a24] border border-white/10 px-4 py-3 text-sm text-zinc-400"><Lock size={16} />{reason}</div> : (
          <form onSubmit={submit} className="flex items-center gap-1 rounded-2xl bg-[#161a24] border border-white/10 px-2 py-1 focus-within:border-cyan-400/60">
            {has('ATTACH_FILES') && <label className="p-2 text-zinc-400 hover:text-white cursor-pointer" aria-label="Attach image or video"><ImageIcon size={22} /><input type="file" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/webm" hidden onChange={pick} disabled={prog !== null} /></label>}
            <input value={text} onChange={onType} maxLength={4000} placeholder={`Message #${channel.name}${channel.slowmodeSeconds ? ` · slowmode ${channel.slowmodeSeconds}s` : ''}`} aria-label="Message" className="flex-1 min-w-0 bg-transparent outline-none py-2 text-base" />
            <button aria-label="Send" disabled={!text.trim()} className="p-2 rounded-full dm-gradient disabled:opacity-40"><Send size={18} /></button>
          </form>)}
      </div>
      {pins && <div className="absolute inset-0 z-30 bg-black/60 grid md:place-items-center place-items-end p-3" onClick={() => setPins(null)}><div className="glass pop w-full max-w-md max-h-[75dvh] overflow-y-auto rounded-2xl border border-white/10 p-4" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Pinned messages">
        <div className="flex justify-between mb-3"><h3 className="font-bold flex items-center gap-2"><Pin size={16} />Pinned messages</h3><button onClick={() => setPins(null)} aria-label="Close"><X size={18} /></button></div>
        {pins.length === 0 && <p className="text-sm text-zinc-500">Nothing pinned yet.</p>}
        {pins.map((m) => <div key={m._id} className="rounded-xl bg-white/5 p-3 mb-2 text-sm"><b className="text-xs" style={{ color: m.color }}>{m.name}</b><div className="whitespace-pre-wrap break-words">{m.text || (m.media ? 'Attachment' : '')}</div></div>)}
      </div></div>}
      {del && <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={() => setDel(null)}><div className="glass pop w-full max-w-sm rounded-2xl border border-white/10 p-5" onClick={(e) => e.stopPropagation()}><h3 className="font-bold mb-1">Delete message?</h3><p className="text-sm text-zinc-400 mb-4">{del.sender === me.id ? 'This removes it for everyone in the channel.' : 'You are deleting this as a moderator. The author will be notified.'}</p><div className="flex gap-2"><button onClick={() => setDel(null)} className="btn-ghost flex-1 py-2">Cancel</button><button onClick={doDelete} className="btn-danger flex-1 py-2 flex items-center justify-center gap-1"><Trash2 size={15} />Delete</button></div></div></div>}
      {rep && <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={() => setRep(null)}><div className="glass pop w-full max-w-sm rounded-2xl border border-white/10 p-5" onClick={(e) => e.stopPropagation()}><h3 className="font-bold mb-2 flex items-center gap-2"><Flag size={16} />Report message</h3><textarea className="field" rows={3} maxLength={300} placeholder="What's wrong with this message?" value={repText} onChange={(e) => setRepText(e.target.value)} /><div className="flex gap-2 mt-3"><button onClick={() => setRep(null)} className="btn-ghost flex-1 py-2">Cancel</button><button onClick={doReport} className="btn-primary flex-1 py-2">Send report</button></div></div></div>}
      {light && <div className="fixed inset-0 z-50 bg-black/90 grid place-items-center p-4" onClick={() => setLight(null)}><img src={light} alt="Preview" className="max-w-full max-h-full rounded-lg" /></div>}
    </section>
  );
}
