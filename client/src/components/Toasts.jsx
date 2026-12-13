import { X } from 'lucide-react';
export default function Toasts({ items, onClose }) {
  return (
    <div className="fixed z-[80] top-3 right-3 left-3 sm:left-auto sm:w-80 space-y-2 pt-[env(safe-area-inset-top)] pointer-events-none" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} role="status" className={`pop pointer-events-auto glass rounded-2xl border px-4 py-3 text-sm shadow-xl flex gap-2 ${t.kind === 'error' ? 'border-rose-400/40' : t.kind === 'success' ? 'border-emerald-400/40' : 'border-cyan-300/20'}`}>
          <div className="flex-1 min-w-0"><div className="font-semibold">{t.title}</div>{t.body && <div className="text-zinc-400 text-xs mt-0.5 break-words">{t.body}</div>}</div>
          <button onClick={() => onClose(t.id)} aria-label="Dismiss" className="text-zinc-500 hover:text-white self-start"><X size={14} /></button>
        </div>))}
    </div>
  );
}
