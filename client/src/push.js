import { api } from './socket';
const b64 = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...r].map((c) => c.charCodeAt(0))); };

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** Ask permission, subscribe through the service worker and register with the server. Returns 'granted' | 'denied' | 'unsupported' | 'server-off'. */
export async function enablePush(token) {
  if (!('Notification' in window)) return 'unsupported';
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm;                       // in-tab notifications still work when granted
  if (!pushSupported()) return 'granted';
  const { enabled, key } = await api('/push/key', token);
  if (!enabled) return 'server-off';                          // permission granted, but the server has no VAPID keys
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) }));
  await api('/push/subscribe', token, { subscription: sub.toJSON() });
  return 'granted';
}
export function showNative(title, body, tag) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || document.visibilityState === 'visible') return;
  try { new Notification(title, { body, tag, icon: '/icons/diamond-192.png', badge: '/icons/diamond-192.png' }); } catch { /* some mobile browsers need the SW */ }
}
