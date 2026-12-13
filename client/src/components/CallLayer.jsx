import { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, Mic, MicOff, Phone, PhoneOff, SwitchCamera, Video, Loader2 } from 'lucide-react';
import Avatar from './Avatar';

/** Soft repeating ring using WebAudio (no audio asset needed). Silent if the browser blocks autoplay. */
function useRing(on) {
  useEffect(() => {
    if (!on) return; let ctx, t; try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
    const beep = () => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 520; o.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.6); o.start(); o.stop(ctx.currentTime + 0.65); navigator.vibrate?.([300, 200, 300]); };
    beep(); t = setInterval(beep, 2200); return () => { clearInterval(t); ctx.close().catch(() => {}); };
  }, [on]);
}
const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
function Stream({ stream, muted, className }) { const r = useRef(); useEffect(() => { if (r.current && r.current.srcObject !== stream) r.current.srcObject = stream || null; }, [stream]); return <video ref={r} autoPlay playsInline muted={muted} className={className} />; }

export default function CallLayer({ cl }) {
  const { call, incoming } = cl; const [sec, setSec] = useState(0);
  useRing(!!incoming || call?.phase === 'calling');
  useEffect(() => { if (!call?.startedAt) return setSec(0); const t = setInterval(() => setSec(Math.floor((Date.now() - call.startedAt) / 1000)), 500); return () => clearInterval(t); }, [call?.startedAt]);

  if (incoming) return (
    <div className="fixed inset-0 z-[70] bg-black/80 grid place-items-center p-4" role="alertdialog" aria-label="Incoming call">
      <div className="glass pop w-full max-w-xs rounded-3xl border border-white/10 p-7 text-center">
        <div className="inline-block rounded-full ring-pulse"><Avatar name={incoming.peer.username} color={incoming.peer.color} size={88} /></div>
        <h2 className="text-xl font-extrabold mt-4">{incoming.peer.username}</h2><p className="text-sm text-zinc-400 flex items-center justify-center gap-1.5 mt-1">{incoming.type === 'video' ? <Video size={14} /> : <Phone size={14} />}Incoming {incoming.type} call…</p>
        <div className="flex justify-center gap-8 mt-7">
          <div><button onClick={cl.reject} aria-label="Decline call" className="w-16 h-16 rounded-full bg-rose-600 hover:bg-rose-500 grid place-items-center mx-auto"><PhoneOff size={26} /></button><span className="text-xs text-zinc-400 mt-1 block">Decline</span></div>
          <div><button onClick={cl.accept} aria-label="Accept call" autoFocus className="w-16 h-16 rounded-full bg-emerald-500 hover:bg-emerald-400 grid place-items-center mx-auto animate-bounce"><Phone size={26} /></button><span className="text-xs text-zinc-400 mt-1 block">Accept</span></div>
        </div>
      </div>
    </div>);
  if (!call) return null;
  const video = call.type === 'video'; const status = { calling: 'Ringing…', connecting: 'Connecting…', reconnecting: 'Reconnecting…', connected: fmt(sec) }[call.phase];
  return (
    <div className="fixed inset-0 z-[70] bg-[#07080c] flex flex-col" role="dialog" aria-label={`Call with ${call.peer.username}`}>
      <div className="flex-1 relative grid place-items-center overflow-hidden">
        <Stream stream={cl.remoteStream} className={video && !call.remoteVideo === false ? 'absolute inset-0 w-full h-full object-cover' : 'absolute w-px h-px opacity-0'} />
        {(!video || call.remoteVideo === false || !cl.remoteStream) && <div className="text-center z-10"><div className={`inline-block rounded-full ${call.phase === 'calling' ? 'ring-pulse' : ''}`}><Avatar name={call.peer.username} color={call.peer.color} size={112} /></div><h2 className="text-2xl font-extrabold mt-4">{call.peer.username}</h2></div>}
        <div className="absolute top-0 inset-x-0 p-4 pt-[max(1rem,env(safe-area-inset-top))] bg-gradient-to-b from-black/60 to-transparent text-center z-10">
          {video && cl.remoteStream && call.remoteVideo !== false && <div className="font-semibold">{call.peer.username}</div>}
          <div className={`text-sm flex items-center justify-center gap-2 ${call.phase === 'connected' ? 'text-emerald-400' : 'text-amber-300'}`} role="status">{call.phase !== 'connected' && <Loader2 size={13} className="animate-spin" />}{status}{call.remoteMuted && call.phase === 'connected' && <span className="text-zinc-300 flex items-center gap-1"><MicOff size={12} />muted</span>}</div>
        </div>
        {video && <Stream stream={cl.localStream} muted className={`absolute right-3 bottom-3 w-28 sm:w-40 aspect-[3/4] sm:aspect-video object-cover rounded-2xl border border-white/20 shadow-2xl z-10 ${call.camOff ? 'opacity-0' : ''}`} />}
      </div>
      <div className="glass border-t border-white/5 py-4 flex justify-center gap-4 pb-[max(1rem,env(safe-area-inset-bottom))]" role="toolbar" aria-label="Call controls">
        <button onClick={cl.toggleMute} aria-label={call.muted ? 'Unmute microphone' : 'Mute microphone'} aria-pressed={call.muted} className={`w-14 h-14 rounded-full grid place-items-center ${call.muted ? 'bg-white text-black' : 'bg-white/10 hover:bg-white/20'}`}>{call.muted ? <MicOff size={22} /> : <Mic size={22} />}</button>
        {video && <button onClick={cl.toggleCam} aria-label={call.camOff ? 'Turn camera on' : 'Turn camera off'} aria-pressed={call.camOff} className={`w-14 h-14 rounded-full grid place-items-center ${call.camOff ? 'bg-white text-black' : 'bg-white/10 hover:bg-white/20'}`}>{call.camOff ? <CameraOff size={22} /> : <Camera size={22} />}</button>}
        {video && call.canSwitch && <button onClick={cl.switchCamera} aria-label="Switch camera" className="w-14 h-14 rounded-full bg-white/10 hover:bg-white/20 grid place-items-center"><SwitchCamera size={22} /></button>}
        <button onClick={cl.end} aria-label="End call" className="w-14 h-14 rounded-full bg-rose-600 hover:bg-rose-500 grid place-items-center"><PhoneOff size={22} /></button>
      </div>
    </div>
  );
}
