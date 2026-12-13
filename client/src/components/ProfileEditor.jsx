import { useState } from 'react';
import { Camera, X, Loader2 } from 'lucide-react';
import { patch, uploadFile } from '../socket';
import { useApp } from '../ctx';
import Avatar from './Avatar';

export default function ProfileEditor({ onClose, onSaved }) {
  const { me, toast } = useApp(); const [bio, setBio] = useState(me.bio || ''); const [avatar, setAvatar] = useState(me.avatar || null); const [busy, setBusy] = useState(false);
  const pick = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; setBusy(true); try { setAvatar((await uploadFile(me.token, f, 'avatar')).url); } catch (x) { toast('Upload failed', x.message, 'error'); } finally { setBusy(false); } };
  const save = async () => { setBusy(true); try { onSaved(await patch('/me', me.token, { bio, avatar })); toast('Profile updated', '', 'success'); onClose(); } catch (x) { toast('Could not save', x.message, 'error'); } finally { setBusy(false); } };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-3" onClick={onClose}>
      <div role="dialog" aria-label="Edit profile" className="glass pop w-full max-w-sm rounded-3xl border border-white/10 p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between mb-4"><h2 className="text-lg font-extrabold dm-gradient-text">Your profile</h2><button onClick={onClose} aria-label="Close"><X size={20} /></button></div>
        <label className="relative block w-24 h-24 mx-auto cursor-pointer"><Avatar name={me.username} color={me.color} src={avatar} size={96} /><span className="absolute bottom-0 right-0 w-8 h-8 rounded-full dm-gradient grid place-items-center">{busy ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}</span><input type="file" hidden accept="image/jpeg,image/png,image/gif,image/webp" onChange={pick} aria-label="Change profile picture" /></label>
        <div className="text-center font-bold mt-2">{me.username}</div>
        <textarea className="field mt-4" rows={3} maxLength={200} placeholder="Write a short bio" value={bio} onChange={(e) => setBio(e.target.value)} aria-label="Bio" />
        <div className="flex gap-2 mt-4">{avatar && <button onClick={() => setAvatar(null)} className="btn-ghost px-4 py-2.5 text-sm">Remove photo</button>}<button disabled={busy} onClick={save} className="btn-primary flex-1 py-2.5">Save</button></div>
      </div>
    </div>
  );
}
