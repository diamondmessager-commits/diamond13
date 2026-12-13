import { Plus } from 'lucide-react';
import Avatar from './Avatar';

export default function StoryBar({ feed, me, loading, onOpen, onCompose }) {
  const mine = feed.find((g) => g.user.id === me.id);
  const others = feed.filter((g) => g.user.id !== me.id);
  return (
    <div className="px-3 pb-3" aria-label="Stories">
      <div className="flex gap-3 overflow-x-auto no-scrollbar py-1">
        <div className="flex flex-col items-center gap-1 w-16 shrink-0">
          <button onClick={() => (mine ? onOpen(mine.user.id) : onCompose())} aria-label={mine ? 'View your story' : 'Add to your story'} className="relative">
            <span className={`story-ring block ${mine ? '' : 'seen'}`}><span className="block rounded-full p-[2px] bg-[#12151c]"><Avatar name={me.username} color={me.color} src={me.avatar} size={52} /></span></span>
          </button>
          <button onClick={onCompose} aria-label="Create story" className="-mt-5 ml-9 grid place-items-center w-5 h-5 rounded-full dm-gradient border-2 border-[#12151c] relative"><Plus size={12} /></button>
          <span className="text-[11px] text-zinc-400 -mt-1">Your story</span>
        </div>
        {loading && others.length === 0 && [0, 1, 2].map((i) => <div key={i} className="w-16 shrink-0 flex flex-col items-center gap-2"><div className="skeleton w-14 h-14 !rounded-full" /><div className="skeleton h-2 w-10" /></div>)}
        {others.map((g) => (
          <button key={g.user.id} onClick={() => onOpen(g.user.id)} className="flex flex-col items-center gap-1 w-16 shrink-0 slide-up" aria-label={`${g.user.username}'s story${g.unseen ? ', new' : ''}`}>
            <span className={`story-ring ${g.unseen ? '' : 'seen'}`}><span className="block rounded-full p-[2px] bg-[#12151c]"><Avatar name={g.user.username} color={g.user.color} src={g.user.avatar} size={52} /></span></span>
            <span className={`text-[11px] truncate w-full text-center ${g.unseen ? 'text-white font-medium' : 'text-zinc-500'}`}>{g.user.username}</span>
          </button>))}
      </div>
      {!loading && others.length === 0 && !mine && <p className="text-xs text-zinc-500 px-1">Share a photo, video or status. Stories vanish after 24 hours.</p>}
    </div>
  );
}
