import { useEffect, useState } from 'react';
import { X, Copy, Trash2, Plus, ArrowUp, ArrowDown, Loader2, Search, ShieldAlert, Crown } from 'lucide-react';
import { api, patch, put, del } from '../socket';
import { useApp } from '../ctx';
import { PERM_GROUPS } from '../perms';
import { ImagePick } from './ServerModal';
import Avatar from './Avatar';

const Err = ({ e }) => (e ? <p role="alert" className="text-sm text-rose-400 mt-2">{e}</p> : null);
const Sec = ({ title, children }) => <section className="mb-6"><h3 className="text-xs uppercase tracking-wider text-zinc-500 mb-2">{title}</h3>{children}</section>;

export default function ServerSettings({ sd, onClose, onRefresh, onDeleted }) {
  const { me, toast } = useApp(); const { server, perms, isOwner } = sd; const has = (p) => perms.includes(p);
  const tabs = [['overview', 'Overview', has('MANAGE_SERVER')], ['roles', 'Roles', has('MANAGE_ROLES')], ['members', 'Members', true], ['invites', 'Invites', has('CREATE_INVITES') || has('MANAGE_INVITES')], ['bans', 'Bans', has('BAN_MEMBERS')], ['reports', 'Reports', has('HANDLE_REPORTS')]].filter((t) => t[2]);
  const [tab, setTab] = useState(tabs[0][0]);
  return (
    <div className="fixed inset-0 z-50 bg-black/70 grid place-items-center p-0 md:p-4" onClick={onClose}>
      <div role="dialog" aria-label="Server settings" className="glass pop w-full max-w-3xl h-full md:h-[85dvh] md:rounded-3xl border border-white/10 flex flex-col md:flex-row overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="md:w-48 shrink-0 p-3 md:border-r border-white/10 flex md:flex-col gap-1 overflow-x-auto no-scrollbar pt-[max(.75rem,env(safe-area-inset-top))]">
          <div className="hidden md:block font-bold px-2 py-2 truncate">{server.name}</div>
          {tabs.map(([k, l]) => <button key={k} onClick={() => setTab(k)} aria-current={tab === k} className={`rounded-lg px-3 py-2 text-sm text-left whitespace-nowrap ${tab === k ? 'bg-white/10 text-white' : 'text-zinc-400 hover:bg-white/5'}`}>{l}</button>)}
          <button onClick={onClose} className="md:mt-auto rounded-lg px-3 py-2 text-sm text-zinc-400 hover:bg-white/5 ml-auto md:ml-0 flex items-center gap-1"><X size={14} />Close</button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'overview' && <Overview sd={sd} onRefresh={onRefresh} onDeleted={onDeleted} />}
          {tab === 'roles' && <Roles sd={sd} onRefresh={onRefresh} />}
          {tab === 'members' && <Members sd={sd} onRefresh={onRefresh} />}
          {tab === 'invites' && <Invites sd={sd} />}
          {tab === 'bans' && <Bans sd={sd} />}
          {tab === 'reports' && <Reports sd={sd} />}
        </div>
      </div>
    </div>
  );
}

function Overview({ sd, onRefresh, onDeleted }) {
  const { me, toast } = useApp(); const { server, isOwner } = sd;
  const [f, setF] = useState({ name: server.name, description: server.description, isPublic: server.isPublic, icon: server.icon, banner: server.banner });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [confirm, setConfirm] = useState(''); const [xfer, setXfer] = useState(''); const [members, setMembers] = useState([]);
  useEffect(() => { if (isOwner) api(`/servers/${server._id}/members?limit=200`, me.token).then((r) => setMembers(r.members.filter((m) => m.userId !== me.id))).catch(() => {}); }, []);
  const save = async (e) => { e.preventDefault(); setErr(''); setBusy(true); try { await patch(`/servers/${server._id}`, me.token, f); toast('Server updated', '', 'success'); onRefresh(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  const remove = async () => { try { await del(`/servers/${server._id}`, me.token, { confirmName: confirm }); toast('Server deleted', '', 'success'); onDeleted(); } catch (x) { setErr(x.message); } };
  const transfer = async () => { try { await api(`/servers/${server._id}/transfer`, me.token, { userId: xfer, confirmName: confirm }); toast('Ownership transferred', '', 'success'); onRefresh(); } catch (x) { setErr(x.message); } };
  return (
    <div>
      <form onSubmit={save}><Sec title="Server profile">
        <ImagePick label="Banner" wide value={f.banner} onChange={(u) => setF({ ...f, banner: u })} />
        <div className="flex gap-3 items-center mt-3"><ImagePick label="Icon" value={f.icon} onChange={(u) => setF({ ...f, icon: u })} /><input className="field" maxLength={60} minLength={2} required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Server name" /></div>
        <textarea className="field mt-3" rows={3} maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Description" aria-label="Description" />
        <label className="flex items-center gap-2 mt-3 text-sm"><input type="checkbox" className="accent-cyan-400" checked={f.isPublic} onChange={(e) => setF({ ...f, isPublic: e.target.checked })} />Public — listed in Discover, anyone can join</label>
        <Err e={err} /><button disabled={busy} className="btn-primary px-5 py-2.5 mt-4 flex items-center gap-2">{busy && <Loader2 size={14} className="animate-spin" />}Save changes</button></Sec></form>
      {isOwner && <Sec title="Owner controls">
        <div className="card p-4 border-rose-500/30 space-y-3">
          <p className="text-sm text-zinc-400 flex items-start gap-2"><ShieldAlert size={16} className="text-rose-400 shrink-0 mt-0.5" />These actions are permanent. Type the server name <b className="text-white">{server.name}</b> to confirm.</p>
          <input className="field" placeholder="Type server name to confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Confirm server name" />
          <div className="flex gap-2 flex-wrap"><select className="field !w-auto flex-1" value={xfer} onChange={(e) => setXfer(e.target.value)} aria-label="New owner"><option value="">Transfer ownership to…</option>{members.map((m) => <option key={m.userId} value={m.userId}>{m.username}</option>)}</select>
            <button disabled={!xfer || confirm !== server.name} onClick={transfer} className="btn-ghost px-4 py-2 text-sm flex items-center gap-1"><Crown size={14} />Transfer</button></div>
          <button disabled={confirm !== server.name} onClick={remove} className="btn-danger px-4 py-2 text-sm flex items-center gap-1"><Trash2 size={14} />Delete server</button><Err e={err} />
        </div></Sec>}
    </div>
  );
}

function Roles({ sd, onRefresh }) {
  const { me, toast } = useApp(); const { server, roles, perms, isOwner, topPosition } = sd;
  const [sel, setSel] = useState(roles.find((r) => r.system === 'member')?._id); const role = roles.find((r) => r._id === sel);
  const [draft, setDraft] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { setDraft(role ? { name: role.name, color: role.color, permissions: [...role.permissions] } : null); setErr(''); }, [sel, roles]);
  const editable = role && role.system !== 'owner' && (isOwner || role.position < topPosition);
  const run = async (fn, ok) => { setErr(''); setBusy(true); try { await fn(); if (ok) toast(ok, '', 'success'); onRefresh(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  const create = () => run(async () => { const r = await api(`/servers/${server._id}/roles`, me.token, { name: 'New role', color: '#a78bfa', permissions: ['VIEW_CHANNEL'] }); setSel(r._id); }, 'Role created');
  const toggle = (p) => setDraft((d) => ({ ...d, permissions: d.permissions.includes(p) ? d.permissions.filter((x) => x !== p) : [...d.permissions, p] }));
  const move = (dir) => run(() => patch(`/servers/${server._id}/roles/${sel}`, me.token, { position: role.position + dir }));
  return (
    <div className="flex flex-col md:flex-row gap-4">
      <div className="md:w-44 shrink-0 space-y-1">
        <button onClick={create} disabled={busy} className="btn-ghost w-full py-2 text-sm flex items-center justify-center gap-1 mb-2"><Plus size={14} />New role</button>
        {roles.map((r) => <button key={r._id} onClick={() => setSel(r._id)} className={`w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-left ${sel === r._id ? 'bg-white/10' : 'hover:bg-white/5'}`}><span className="w-3 h-3 rounded-full shrink-0" style={{ background: r.color }} /><span className="truncate flex-1">{r.name}</span>{r.system && <span className="text-[9px] text-zinc-500 uppercase">built-in</span>}</button>)}
      </div>
      {draft && <div className="flex-1 min-w-0">
        {!editable && <p className="text-sm text-amber-300 bg-amber-500/10 rounded-xl px-3 py-2 mb-3">You can only edit roles ranked below your highest role.{role.system === 'owner' && ' The Owner role is fixed.'}</p>}
        <div className="flex gap-2 mb-4"><input className="field" value={draft.name} disabled={!editable} maxLength={32} onChange={(e) => setDraft({ ...draft, name: e.target.value })} aria-label="Role name" /><input type="color" value={draft.color} disabled={!editable} onChange={(e) => setDraft({ ...draft, color: e.target.value })} aria-label="Role color" className="w-12 h-11 rounded-lg bg-transparent border border-white/10 cursor-pointer" /></div>
        {PERM_GROUPS.map((g) => <div key={g.title} className="mb-3"><div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">{g.title}</div>
          {g.items.map(([k, l]) => { const can = editable && (isOwner || perms.includes(k) || draft.permissions.includes(k) && role.permissions.includes(k)); const locked = !isOwner && !perms.includes(k) && !role.permissions.includes(k);
            return <label key={k} className={`flex items-center justify-between rounded-lg px-3 py-1.5 hover:bg-white/5 ${locked || !editable ? 'opacity-40' : ''}`}><span className="text-sm">{l}{locked && <span className="text-[10px] text-zinc-500 ml-2">you don't have this</span>}</span><input type="checkbox" role="switch" className="accent-cyan-400 w-4 h-4" checked={draft.permissions.includes(k)} disabled={!editable || locked} onChange={() => toggle(k)} /></label>; })}</div>)}
        <Err e={err} />
        {editable && <div className="flex gap-2 flex-wrap mt-3 sticky bottom-0 py-2 bg-[#161a24]/90">
          <button disabled={busy} onClick={() => run(() => patch(`/servers/${server._id}/roles/${sel}`, me.token, draft), 'Role saved')} className="btn-primary px-5 py-2 text-sm">Save role</button>
          {role.system !== 'member' && <><button onClick={() => move(1)} aria-label="Move role up" className="btn-ghost px-3"><ArrowUp size={15} /></button><button onClick={() => move(-1)} aria-label="Move role down" className="btn-ghost px-3"><ArrowDown size={15} /></button></>}
          {!role.system && <button onClick={() => run(async () => { await del(`/servers/${server._id}/roles/${sel}`, me.token); setSel(roles.find((r) => r.system === 'member')._id); }, 'Role deleted')} className="btn-danger px-4 py-2 text-sm ml-auto">Delete</button>}</div>}
      </div>}
    </div>
  );
}

function Members({ sd, onRefresh }) {
  const { me, toast } = useApp(); const { server, roles, perms, isOwner, topPosition } = sd; const has = (p) => perms.includes(p);
  const [list, setList] = useState(null); const [q, setQ] = useState(''); const [open, setOpen] = useState(null); const [err, setErr] = useState('');
  const load = () => api(`/servers/${server._id}/members?limit=200`, me.token).then((r) => setList(r.members)).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const act = async (fn, msg) => { setErr(''); try { await fn(); toast(msg, '', 'success'); load(); onRefresh(); } catch (x) { setErr(x.message); } };
  const assignable = roles.filter((r) => r.system !== 'owner' && r.system !== 'member' && (isOwner || r.position < topPosition));
  const shown = (list || []).filter((m) => m.username.toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <div className="relative mb-3"><Search size={14} className="absolute left-3 top-3.5 text-zinc-500" /><input className="field !pl-8" placeholder="Search members" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <Err e={err} />
      {!list && [0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-14 mb-2" />)}
      {shown.map((m) => { const isMe = m.userId === me.id; const owner = m.userId === server.owner;
        return <div key={m.userId} className="card mb-2"><div className="flex items-center gap-3 p-3"><Avatar name={m.username} color={m.color} src={m.avatar} size={36} dot={m.online} /><div className="min-w-0 flex-1"><div className="font-medium truncate">{m.username}{owner && ' 👑'}{isMe && <span className="text-xs text-zinc-500"> (you)</span>}</div>
          <div className="flex flex-wrap gap-1 mt-0.5">{m.roles.map((id) => roles.find((r) => r._id === id)).filter(Boolean).map((r) => <span key={r._id} className="text-[10px] rounded-full px-2 py-0.5 border" style={{ borderColor: r.color + '88', color: r.color }}>{r.name}</span>)}{m.timeoutUntil && new Date(m.timeoutUntil) > new Date() && <span className="text-[10px] rounded-full px-2 py-0.5 bg-amber-500/20 text-amber-300">timed out</span>}</div></div>
          {!owner && !isMe && <button onClick={() => setOpen(open === m.userId ? null : m.userId)} className="btn-ghost text-xs px-3 py-1.5">Manage</button>}</div>
          {open === m.userId && <div className="border-t border-white/5 p-3 space-y-3 slide-up">
            {has('MANAGE_ROLES') && <div><div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">Roles</div><div className="flex flex-wrap gap-1.5">{assignable.length === 0 && <span className="text-xs text-zinc-500">No roles you can assign.</span>}{assignable.map((r) => { const on = m.roles.includes(r._id); return <button key={r._id} onClick={() => act(() => put(`/servers/${server._id}/members/${m.userId}/roles`, me.token, { roles: on ? m.roles.filter((x) => x !== r._id) : [...m.roles, r._id] }), 'Roles updated')} className={`text-xs rounded-full px-3 py-1 border ${on ? '' : 'opacity-50'}`} style={{ borderColor: r.color, background: on ? r.color + '33' : 'transparent', color: r.color }}>{on ? '✓ ' : '+ '}{r.name}</button>; })}</div></div>}
            <div className="flex flex-wrap gap-2">
              {has('TIMEOUT_MEMBERS') && [[10, '10 min'], [60, '1 hour'], [1440, '1 day'], [0, 'Clear timeout']].map(([min, l]) => <button key={l} onClick={() => act(() => api(`/servers/${server._id}/members/${m.userId}/timeout`, me.token, { minutes: min }), min ? `Timed out ${m.username}` : 'Timeout cleared')} className="btn-ghost text-xs px-3 py-1.5">{min ? `Timeout ${l}` : l}</button>)}
              {has('KICK_MEMBERS') && <button onClick={() => window.confirm(`Kick ${m.username}?`) && act(() => api(`/servers/${server._id}/members/${m.userId}/kick`, me.token, {}), `${m.username} was kicked`)} className="btn-ghost text-xs px-3 py-1.5 text-amber-300">Kick</button>}
              {has('BAN_MEMBERS') && <button onClick={() => window.confirm(`Ban ${m.username}? They will not be able to rejoin.`) && act(() => api(`/servers/${server._id}/members/${m.userId}/ban`, me.token, {}), `${m.username} was banned`)} className="btn-danger text-xs px-3 py-1.5">Ban</button>}
            </div></div>}
        </div>; })}
    </div>
  );
}

function Invites({ sd }) {
  const { me, toast } = useApp(); const { server } = sd;
  const [list, setList] = useState(null); const [opt, setOpt] = useState({ maxUses: 0, expiresInHours: 24 }); const [err, setErr] = useState(''); const [q, setQ] = useState(''); const [found, setFound] = useState([]);
  const load = () => api(`/servers/${server._id}/invites`, me.token).then(setList).catch((e) => { setList([]); setErr(e.message); });
  useEffect(() => { load(); }, []);
  useEffect(() => { if (q.trim().length < 2) return setFound([]); const t = setTimeout(() => api(`/users/search?q=${encodeURIComponent(q.trim())}`, me.token).then(setFound).catch(() => {}), 250); return () => clearTimeout(t); }, [q]);
  const link = (c) => `${location.origin}/?invite=${c}`;
  const create = async () => { setErr(''); try { await api(`/servers/${server._id}/invites`, me.token, opt); load(); } catch (x) { setErr(x.message); } };
  const invite = async (u) => { try { await api(`/servers/${server._id}/invite-user`, me.token, { userId: u.id }); toast(`Invited ${u.username}`, 'They received a notification', 'success'); setQ(''); } catch (x) { toast('Could not invite', x.message, 'error'); } };
  return (
    <div>
      <Sec title="Invite people"><div className="relative"><Search size={14} className="absolute left-3 top-3.5 text-zinc-500" /><input className="field !pl-8" placeholder="Search a username to invite directly" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {found.length > 0 && <div className="card mt-1 divide-y divide-white/5">{found.map((f) => <div key={f.id} className="flex items-center gap-2 px-3 py-2"><Avatar name={f.username} color={f.color} src={f.avatar} size={28} /><span className="flex-1 text-sm">{f.username}</span><button onClick={() => invite(f)} className="btn-primary text-xs px-3 py-1">Invite</button></div>)}</div>}</Sec>
      <Sec title="Invitation links"><div className="flex gap-2 flex-wrap items-center"><select className="field !w-auto" value={opt.expiresInHours} onChange={(e) => setOpt({ ...opt, expiresInHours: +e.target.value })} aria-label="Expires after"><option value={1}>1 hour</option><option value={24}>24 hours</option><option value={168}>7 days</option><option value={0}>Never</option></select>
        <select className="field !w-auto" value={opt.maxUses} onChange={(e) => setOpt({ ...opt, maxUses: +e.target.value })} aria-label="Max uses"><option value={0}>Unlimited uses</option><option value={1}>1 use</option><option value={5}>5 uses</option><option value={25}>25 uses</option></select>
        <button onClick={create} className="btn-primary px-4 py-2.5 text-sm">Create link</button></div><Err e={err} />
        <div className="mt-3 space-y-2">{!list && <div className="skeleton h-12" />}{list && list.length === 0 && <p className="text-sm text-zinc-500">No active invitation links.</p>}
          {list && list.map((i) => <div key={i.code} className="card p-3 flex items-center gap-2"><code className="text-sm flex-1 truncate">{i.code}</code><span className="text-[11px] text-zinc-500">{i.uses}{i.maxUses ? `/${i.maxUses}` : ''} uses{i.expiresAt ? ` · expires ${new Date(i.expiresAt).toLocaleDateString()}` : ''}</span>
            <button onClick={() => { navigator.clipboard.writeText(link(i.code)); toast('Link copied', '', 'success'); }} aria-label="Copy invite link" className="p-1.5 hover:bg-white/10 rounded"><Copy size={15} /></button>
            <button onClick={async () => { await del(`/servers/${server._id}/invites/${i.code}`, me.token); load(); }} aria-label="Revoke invite" className="p-1.5 hover:bg-white/10 rounded text-rose-400"><Trash2 size={15} /></button></div>)}</div></Sec>
    </div>
  );
}

function Bans({ sd }) {
  const { me, toast } = useApp(); const [list, setList] = useState(null);
  const load = () => api(`/servers/${sd.server._id}/bans`, me.token).then(setList).catch(() => setList([])); useEffect(() => { load(); }, []);
  return <div>{!list && <div className="skeleton h-12" />}{list && list.length === 0 && <p className="text-sm text-zinc-500">No banned users.</p>}
    {list && list.map((b) => <div key={b.userId} className="card p-3 mb-2 flex items-center gap-3"><div className="flex-1 min-w-0"><div className="font-medium">{b.username}</div>{b.reason && <div className="text-xs text-zinc-500 truncate">{b.reason}</div>}</div><button onClick={async () => { await del(`/servers/${sd.server._id}/bans/${b.userId}`, me.token); toast('User unbanned', '', 'success'); load(); }} className="btn-ghost text-xs px-3 py-1.5">Unban</button></div>)}</div>;
}

function Reports({ sd }) {
  const { me, toast } = useApp(); const [list, setList] = useState(null);
  const load = () => api(`/servers/${sd.server._id}/reports`, me.token).then(setList).catch(() => setList([])); useEffect(() => { load(); }, []);
  const set = async (id, status) => { try { await patch(`/servers/${sd.server._id}/reports/${id}`, me.token, { status }); load(); } catch (x) { toast('Failed', x.message, 'error'); } };
  return <div>{!list && <div className="skeleton h-16" />}{list && list.length === 0 && <p className="text-sm text-zinc-500">No open reports. 🎉</p>}
    {list && list.map((r) => <div key={r._id} className="card p-3 mb-2"><div className="text-xs text-zinc-500">Reported by {r.reporter} · {new Date(r.createdAt).toLocaleString()}</div><div className="my-1.5 rounded-lg bg-white/5 p-2 text-sm"><b>{r.snapshot?.name}</b>: {r.snapshot?.text}</div>{r.reason && <div className="text-sm text-zinc-300 mb-2">“{r.reason}”</div>}<div className="flex gap-2"><button onClick={() => set(r._id, 'resolved')} className="btn-primary text-xs px-3 py-1.5">Resolve</button><button onClick={() => set(r._id, 'dismissed')} className="btn-ghost text-xs px-3 py-1.5">Dismiss</button></div></div>)}</div>;
}
