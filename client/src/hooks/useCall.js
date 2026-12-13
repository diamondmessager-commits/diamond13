import { useCallback, useEffect, useRef, useState } from 'react';
import { api, emitAck, socket } from '../socket';
import { showNative } from '../push';

const mediaErr = (e, video) => {
  const what = video ? 'camera and microphone' : 'microphone';
  if (!navigator.mediaDevices?.getUserMedia) return 'Calling needs a secure (HTTPS) connection and a modern browser.';
  if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) return `Permission to use your ${what} was denied. Allow access in your browser's site settings and try again.`;
  if (e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')) return `No ${what} was found on this device.`;
  if (e && e.name === 'NotReadableError') return `Your ${what} is being used by another application.`;
  return `Could not access your ${what}.`;
};
const REASON = { rejected: 'Call declined', cancelled: 'Call cancelled', no_answer: 'No answer', busy: 'User is busy', offline: 'User is offline', connection_lost: 'Connection lost', disconnected: 'Connection lost', ended: 'Call ended', missed: 'Missed call' };

/** 1:1 audio/video calls. Socket.IO = signaling only; media flows peer-to-peer over WebRTC (STUN/TURN from /api/rtc/config). */
export function useCall({ me, toast }) {
  const [call, setCall] = useState(null);       // active/outgoing call
  const [incoming, setIncoming] = useState(null);
  const [, setTick] = useState(0); const bump = () => setTick((t) => t + 1);
  const pc = useRef(null), local = useRef(null), remote = useRef(null), ice = useRef([]), pending = useRef([]), cur = useRef(null), timers = useRef({}), facing = useRef('user');
  cur.current = call;

  const patch = (p) => setCall((c) => (c ? { ...c, ...p } : c));
  const stopMedia = () => { local.current?.getTracks().forEach((t) => t.stop()); local.current = null; remote.current = null; };
  const cleanup = useCallback(() => {
    Object.values(timers.current).forEach(clearTimeout); timers.current = {};
    if (pc.current) { pc.current.onicecandidate = pc.current.ontrack = pc.current.onconnectionstatechange = null; pc.current.close(); pc.current = null; }
    stopMedia(); pending.current = []; setCall(null); setIncoming(null); bump();
  }, []);

  const getMedia = async (type) => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: type === 'video' ? { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } : false });
    local.current = stream; return stream;
  };
  const loadIce = async () => { try { ice.current = (await api('/rtc/config', me.token)).iceServers; } catch { ice.current = [{ urls: 'stun:stun.l.google.com:19302' }]; } };
  const sig = (data) => cur.current && emitAck('call:signal', { callId: cur.current.id, data });

  const restartIce = async () => {
    const p = pc.current; if (!p || cur.current?.direction !== 'outgoing') return;           // the caller drives ICE restarts
    try { const o = await p.createOffer({ iceRestart: true }); await p.setLocalDescription(o); sig({ kind: 'offer', sdp: { type: o.type, sdp: o.sdp } }); } catch { /* next attempt on state change */ }
  };

  const makePc = () => {
    const p = new RTCPeerConnection({ iceServers: ice.current, bundlePolicy: 'max-bundle' }); pc.current = p;
    local.current?.getTracks().forEach((t) => p.addTrack(t, local.current));
    p.onicecandidate = (e) => e.candidate && sig({ kind: 'candidate', candidate: e.candidate.toJSON() });
    p.ontrack = (e) => { remote.current = e.streams[0] || remote.current || new MediaStream([e.track]); bump(); };
    p.onconnectionstatechange = () => {
      const s = p.connectionState;
      if (s === 'connected') { clearTimeout(timers.current.lost); clearTimeout(timers.current.retry); setCall((c) => c && { ...c, phase: 'connected', startedAt: c.startedAt || Date.now() }); }
      else if (s === 'disconnected' || s === 'failed') {
        patch({ phase: 'reconnecting' });
        clearTimeout(timers.current.retry); timers.current.retry = setTimeout(restartIce, s === 'failed' ? 0 : 4000);
        clearTimeout(timers.current.lost); timers.current.lost = setTimeout(() => { if (pc.current && pc.current.connectionState !== 'connected') end('connection_lost'); }, 30000);
      }
    };
    return p;
  };

  const startCall = useCallback(async (peer, type) => {
    if (cur.current || incoming) return toast('You are already in a call', '', 'error');
    try { await getMedia(type); } catch (e) { return toast('Cannot start call', mediaErr(e, type === 'video'), 'error'); }
    await loadIce();
    const r = await emitAck('call:invite', { to: peer.id, type });
    if (r.error) { stopMedia(); return toast('Call failed', r.error, 'error'); }
    const cams = type === 'video' ? (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'videoinput').length : 0;
    setCall({ id: r.callId, peer, type, direction: 'outgoing', phase: 'calling', muted: false, camOff: false, canSwitch: cams > 1, remoteMuted: false, startedAt: null });
  }, [incoming, me.token]);

  const accept = useCallback(async () => {
    const inc = incoming; if (!inc) return;
    try { await getMedia(inc.type); } catch (e) { emitAck('call:reject', { callId: inc.id }); setIncoming(null); return toast('Could not answer', mediaErr(e, inc.type === 'video'), 'error'); }
    await loadIce();
    const r = await emitAck('call:accept', { callId: inc.id });
    if (r.error) { stopMedia(); setIncoming(null); return toast('Call unavailable', r.error, 'error'); }
    const cams = inc.type === 'video' ? (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'videoinput').length : 0;
    setIncoming(null); setCall({ id: inc.id, peer: inc.peer, type: inc.type, direction: 'incoming', phase: 'connecting', muted: false, camOff: false, canSwitch: cams > 1, remoteMuted: false, startedAt: null });
  }, [incoming]);
  const reject = useCallback(() => { if (incoming) emitAck('call:reject', { callId: incoming.id }); setIncoming(null); }, [incoming]);

  const end = useCallback((reason) => {
    const c = cur.current; if (c) { emitAck(c.phase === 'calling' ? 'call:cancel' : 'call:end', { callId: c.id }); if (reason === 'connection_lost') toast('Call ended', 'The connection was lost', 'error'); }
    cleanup();
  }, [cleanup]);

  // ---- signaling events
  useEffect(() => {
    const onIncoming = (d) => {
      if (cur.current) return;
      setIncoming({ id: d.callId, type: d.type, peer: d.from }); showNative(`${d.from.username} is calling`, d.type === 'video' ? 'Video call' : 'Voice call', 'call');
    };
    const onAccepted = async ({ callId }) => {
      if (!cur.current || cur.current.id !== callId) return; patch({ phase: 'connecting' });
      const p = makePc(); const o = await p.createOffer(); await p.setLocalDescription(o); sig({ kind: 'offer', sdp: { type: o.type, sdp: o.sdp } });
    };
    const onSignal = async ({ callId, data }) => {
      if (!cur.current || cur.current.id !== callId) return;
      try {
        if (data.kind === 'offer') {
          const p = pc.current || makePc(); await p.setRemoteDescription(data.sdp);
          for (const c of pending.current.splice(0)) await p.addIceCandidate(c).catch(() => {});
          const a = await p.createAnswer(); await p.setLocalDescription(a); sig({ kind: 'answer', sdp: { type: a.type, sdp: a.sdp } });
        } else if (data.kind === 'answer') {
          await pc.current?.setRemoteDescription(data.sdp); for (const c of pending.current.splice(0)) await pc.current.addIceCandidate(c).catch(() => {});
        } else if (data.kind === 'candidate') {
          if (pc.current?.remoteDescription) await pc.current.addIceCandidate(data.candidate).catch(() => {}); else pending.current.push(data.candidate);
        }
      } catch (e) { console.warn('signal error', e); }
    };
    const onEnded = (d) => {
      const c = cur.current; const i = incoming;
      if ((!c || c.id !== d.callId) && !(i && i.id === d.callId)) return;
      const who = c?.peer?.username || i?.peer?.username || '';
      toast(REASON[d.reason] || 'Call ended', d.duration ? `${Math.floor(d.duration / 60)}:${String(d.duration % 60).padStart(2, '0')}` : who, d.reason === 'ended' ? 'info' : 'error'); cleanup();
    };
    const onHandled = (d) => setIncoming((i) => (i && i.id === d.callId ? null : i));
    const onMedia = (d) => cur.current?.id === d.callId && patch({ remoteMuted: d.muted, remoteVideo: d.video });
    const onPeerBack = () => { if (cur.current) restartIce(); };
    const onPeerGone = () => cur.current && patch({ phase: 'reconnecting' });
    const onSockBack = async () => { const c = cur.current; if (!c) return; const r = await emitAck('call:resume', { callId: c.id }); if (r.error) { toast('Call ended', r.error, 'error'); cleanup(); } else if (c.direction === 'outgoing') restartIce(); };
    const onSockDown = () => cur.current?.phase === 'connected' && patch({ phase: 'reconnecting' });
    socket.on('call:incoming', onIncoming); socket.on('call:accepted', onAccepted); socket.on('call:signal', onSignal); socket.on('call:ended', onEnded); socket.on('call:handled', onHandled);
    socket.on('call:media', onMedia); socket.on('call:peer-reconnected', onPeerBack); socket.on('call:peer-disconnected', onPeerGone); socket.io.on('reconnect', onSockBack); socket.on('disconnect', onSockDown);
    return () => { socket.off('call:incoming', onIncoming); socket.off('call:accepted', onAccepted); socket.off('call:signal', onSignal); socket.off('call:ended', onEnded); socket.off('call:handled', onHandled); socket.off('call:media', onMedia); socket.off('call:peer-reconnected', onPeerBack); socket.off('call:peer-disconnected', onPeerGone); socket.io.off('reconnect', onSockBack); socket.off('disconnect', onSockDown); };
  }, [incoming]);
  useEffect(() => () => cleanup(), []);

  const toggleMute = () => { const c = cur.current; if (!c || !local.current) return; const m = !c.muted; local.current.getAudioTracks().forEach((t) => { t.enabled = !m; }); patch({ muted: m }); emitAck('call:media', { callId: c.id, muted: m, video: !c.camOff }); };
  const toggleCam = () => { const c = cur.current; if (!c || !local.current) return; const off = !c.camOff; local.current.getVideoTracks().forEach((t) => { t.enabled = !off; }); patch({ camOff: off }); emitAck('call:media', { callId: c.id, muted: c.muted, video: !off }); };
  const switchCamera = async () => {
    if (!pc.current || !local.current) return; const next = facing.current === 'user' ? 'environment' : 'user';
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: next } }, audio: false }); const nt = s.getVideoTracks()[0];
      const sender = pc.current.getSenders().find((x) => x.track && x.track.kind === 'video'); if (sender) await sender.replaceTrack(nt);
      local.current.getVideoTracks().forEach((t) => { t.stop(); local.current.removeTrack(t); }); local.current.addTrack(nt); nt.enabled = !cur.current.camOff; facing.current = next; bump();
    } catch (e) { toast('Could not switch camera', mediaErr(e, true), 'error'); }
  };
  return { call, incoming, startCall, accept, reject, end: () => end(), toggleMute, toggleCam, switchCamera, localStream: local.current, remoteStream: remote.current };
}
