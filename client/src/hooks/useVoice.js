import { useCallback, useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track, ConnectionState } from 'livekit-client';
import { api, emitAck, socket } from '../socket';

const micError = (e) => (e && (e.name === 'NotAllowedError' || /permission/i.test(e.message || '')) ? 'Microphone permission was denied. Allow it in your browser settings. You joined muted.'
  : e && e.name === 'NotFoundError' ? 'No microphone was found. You joined muted.' : 'Could not start your microphone. You joined muted.');
export const screenShareSupported = () => !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);

/** Group voice/video/screen-share session on LiveKit (SFU). One session at a time; survives navigation inside the app. */
export function useVoice({ me, toast, caps }) {
  const [session, setSession] = useState(null);      // { serverId, channelId, name, status }
  const [, setTick] = useState(0); const bump = useCallback(() => setTick((t) => t + 1), []);
  const [muted, setMuted] = useState(false); const [deafened, setDeafened] = useState(false); const [serverMuted, setServerMuted] = useState(false);
  const room = useRef(null), host = useRef(null), els = useRef(new Set()), hb = useRef(null), cur = useRef(null), flags = useRef({ muted: false, deafened: false, serverMuted: false });
  flags.current = { muted, deafened, serverMuted }; cur.current = session;

  const audioHost = () => { if (!host.current) { host.current = document.createElement('div'); host.current.style.display = 'none'; document.body.appendChild(host.current); } return host.current; };
  const cleanup = useCallback(() => {
    clearInterval(hb.current); els.current.forEach((e) => e.remove()); els.current.clear();
    if (room.current) { room.current.removeAllListeners(); room.current.disconnect(); room.current = null; }
    setMuted(false); setDeafened(false); setServerMuted(false);
  }, []);

  const leave = useCallback(async (silent) => {
    const s = cur.current; cleanup(); setSession(null);
    if (s && !silent) api(`/channels/${s.channelId}/voice/leave`, me.token, {}).catch(() => {});
  }, [me.token, cleanup]);

  const join = useCallback(async (channel, serverId) => {
    if (!caps?.livekit) return toast('Voice is not available', 'This server has no LiveKit credentials configured yet. Ask the administrator to set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET.', 'error');
    if (cur.current && cur.current.channelId === channel._id) return;
    if (cur.current) await leave();
    setSession({ serverId, channelId: channel._id, name: channel.name, status: 'connecting', userLimit: channel.userLimit });
    try {
      const t = await api(`/channels/${channel._id}/voice/token`, me.token, { socketId: socket.id });
      const r = new Room({ adaptiveStream: true, dynacast: true, audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      room.current = r;
      r.on(RoomEvent.TrackSubscribed, (track) => { if (track.kind === Track.Kind.Audio) { const el = track.attach(); el.muted = flags.current.deafened; audioHost().appendChild(el); els.current.add(el); } bump(); })
        .on(RoomEvent.TrackUnsubscribed, (track) => { track.detach().forEach((e) => { e.remove(); els.current.delete(e); }); bump(); })
        .on(RoomEvent.ParticipantConnected, bump).on(RoomEvent.ParticipantDisconnected, bump).on(RoomEvent.ActiveSpeakersChanged, bump)
        .on(RoomEvent.TrackMuted, bump).on(RoomEvent.TrackUnmuted, bump).on(RoomEvent.LocalTrackPublished, bump).on(RoomEvent.LocalTrackUnpublished, bump)
        .on(RoomEvent.TrackPublished, bump).on(RoomEvent.TrackUnpublished, bump).on(RoomEvent.ConnectionQualityChanged, bump)
        .on(RoomEvent.Reconnecting, () => setSession((s) => s && { ...s, status: 'reconnecting' }))
        .on(RoomEvent.Reconnected, () => { setSession((s) => s && { ...s, status: 'connected' }); emitAck('voice:resume', { channelId: channel._id }); })
        .on(RoomEvent.ConnectionStateChanged, (st) => { if (st === ConnectionState.Connected) setSession((s) => s && { ...s, status: 'connected' }); })
        .on(RoomEvent.Disconnected, () => { if (cur.current && cur.current.channelId === channel._id) { toast('Disconnected from voice', '', 'error'); leave(true); } });
      await r.connect(t.url, t.token);
      setServerMuted(!!t.serverMuted); setSession((s) => s && { ...s, status: 'connected' });
      try { if (t.perms.includes('SPEAK') && !t.serverMuted) await r.localParticipant.setMicrophoneEnabled(true); else { setMuted(true); } }
      catch (e) { setMuted(true); toast('Microphone unavailable', micError(e), 'error'); }
      emitAck('voice:state', { channelId: channel._id, muted: !r.localParticipant.isMicrophoneEnabled, deafened: false });
      hb.current = setInterval(() => emitAck('voice:ping', { channelId: channel._id }), 20000);
      bump();
    } catch (e) { cleanup(); setSession(null); toast('Could not join voice', e.message, 'error'); }
  }, [me.token, caps, leave, cleanup, bump, toast]);

  // keep our voice session bound to the socket across reconnects; react to server-side moderation
  useEffect(() => {
    const onConnect = () => cur.current && emitAck('voice:resume', { channelId: cur.current.channelId });
    const onEnded = (d) => { if (cur.current && d.channelId === cur.current.channelId) { const why = { permission_revoked: 'Your access to this voice channel was removed.', disconnected_by_moderator: 'A moderator disconnected you.', channel_deleted: 'This channel was deleted.', server_deleted: 'This server was deleted.', removed: 'You were removed from the server.', timeout: 'Connection to the voice service timed out.', switched: '' }[d.reason]; if (why) toast('Left voice', why, 'error'); leave(true); } };
    const onMod = (d) => { if (!cur.current || d.channelId !== cur.current.channelId) return; setServerMuted(d.serverMuted); if (d.serverMuted) { setMuted(true); room.current?.localParticipant.setMicrophoneEnabled(false).catch(() => {}); toast('You were server-muted', `by ${d.by}`, 'error'); } else toast('You were unmuted', 'You can speak again', 'success'); };
    socket.on('connect', onConnect); socket.on('voice:ended', onEnded); socket.on('voice:moderated', onMod);
    return () => { socket.off('connect', onConnect); socket.off('voice:ended', onEnded); socket.off('voice:moderated', onMod); };
  }, [leave, toast]);
  useEffect(() => () => cleanup(), [cleanup]);

  const toggleMute = async () => {
    if (!room.current) return; if (serverMuted) return toast('You are server-muted', 'A moderator must unmute you.', 'error');
    const next = !muted;
    try { await room.current.localParticipant.setMicrophoneEnabled(!next); setMuted(next); if (!next && deafened) { setDeafened(false); els.current.forEach((e) => { e.muted = false; }); } emitAck('voice:state', { channelId: cur.current.channelId, muted: next }); }
    catch (e) { toast('Microphone unavailable', micError(e), 'error'); }
  };
  const toggleDeafen = () => {
    const next = !deafened; setDeafened(next); els.current.forEach((e) => { e.muted = next; });
    if (next && !muted) { room.current?.localParticipant.setMicrophoneEnabled(false).catch(() => {}); setMuted(true); }
    emitAck('voice:state', { channelId: cur.current.channelId, deafened: next, muted: next ? true : muted });
  };
  const toggleCamera = async () => {
    const lp = room.current?.localParticipant; if (!lp) return;
    try { await lp.setCameraEnabled(!lp.isCameraEnabled); bump(); } catch (e) { toast('Camera unavailable', e.name === 'NotAllowedError' ? 'Camera permission was denied. Allow it in your browser settings.' : e.name === 'NotFoundError' ? 'No camera was found.' : 'Could not start the camera.', 'error'); }
  };
  const toggleScreen = async () => {
    const lp = room.current?.localParticipant; if (!lp) return;
    if (!screenShareSupported()) return toast('Screen sharing not supported', 'Your browser (most mobile browsers) cannot share its screen. Try Chrome, Edge, Firefox or Safari on a computer.', 'error');
    try { await lp.setScreenShareEnabled(!lp.isScreenShareEnabled, { audio: true, resolution: { width: 1920, height: 1080, frameRate: 30 } }); bump(); }
    catch (e) { if (e.name === 'NotAllowedError' || /denied|cancel|dismiss/i.test(e.message || '')) return; toast('Could not share screen', e.message, 'error'); }
  };

  const r = room.current;
  const participants = r ? [r.localParticipant, ...r.remoteParticipants.values()].map((p) => ({
    id: p.identity, name: p.name || p.identity, local: p === r.localParticipant, speaking: p.isSpeaking, mic: p.isMicrophoneEnabled, cam: p.isCameraEnabled, screen: p.isScreenShareEnabled, quality: p.connectionQuality,
    camTrack: p.getTrackPublication(Track.Source.Camera)?.track || null, screenTrack: p.getTrackPublication(Track.Source.ScreenShare)?.track || null
  })) : [];
  return { session, participants, muted, deafened, serverMuted, join, leave, toggleMute, toggleDeafen, toggleCamera, toggleScreen,
    sharing: !!r?.localParticipant.isScreenShareEnabled, camOn: !!r?.localParticipant.isCameraEnabled };
}
