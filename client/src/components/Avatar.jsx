import { mediaUrl } from '../socket';
export default function Avatar({ name = '?', color = '#7c5cff', size = 36, dot, src, ring }) {
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      {src
        ? <img src={mediaUrl(src)} alt="" loading="lazy" className={`rounded-full object-cover w-full h-full ${ring || ''}`} />
        : <span className={`grid place-items-center rounded-full font-semibold text-white w-full h-full ${ring || ''}`} style={{ background: `linear-gradient(135deg, ${color}, ${color}aa)`, fontSize: size * 0.4 }}>{String(name).slice(0, 1).toUpperCase()}</span>}
      {dot !== undefined && <span className={`absolute -right-0.5 -bottom-0.5 rounded-full border-2 border-[#12151c] ${dot ? 'bg-emerald-400' : 'bg-zinc-600'}`} style={{ width: Math.max(8, size * 0.3), height: Math.max(8, size * 0.3) }} />}
    </span>
  );
}
