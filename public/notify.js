// Bildirishnomalar: tizim xabari (SMS kabi), push obunasi, ilovani o'rnatish.
//
// Qanday ishlaydi:
//  - Ilova ochiq bo'lsa: har 4 soniyada yangi xabarlar tekshiriladi → ovoz + ekrandagi xabar.
//  - Ilova orqa fonda yoki yopiq bo'lsa: server push yuboradi → telefon/kompyuter tizim xabarini ko'rsatadi.
// Push faqat xavfsiz manzilda (https:// yoki shu kompyuterdagi localhost) ishlaydi.

import { call } from './lib.js';

let registration = null;
let pushActive = false;
let installPrompt = null;
const listeners = new Set();
const changed = () => listeners.forEach((fn) => fn());
export const onNotifyChange = (fn) => listeners.add(fn);

export const supported = () => 'Notification' in window && 'serviceWorker' in navigator;

// Holat: unsupported | insecure | default | granted | denied
export function permissionState() {
  if (!window.isSecureContext) return 'insecure';
  if (!supported()) return 'unsupported';
  return Notification.permission;
}

export async function initServiceWorker() {
  if (!window.isSecureContext || !('serviceWorker' in navigator)) return;
  try {
    registration = await navigator.serviceWorker.register('/sw.js');
  } catch (err) { console.warn('Service worker ishga tushmadi:', err); }
}

// Android/kompyuter Chrome: "Ilovani o'rnatish" taklifi
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; changed(); });
window.addEventListener('appinstalled', () => { installPrompt = null; changed(); });
export const canInstall = () => !!installPrompt;
export async function install() {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => null);
  installPrompt = null;
  changed();
}

const keyToBytes = (b64) => {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

// Shu qurilmani hozirgi xodimga push uchun bog'lash
// Oxirgi obuna xatosi (mobil ilova «Profil»da ko'rsatadi)
export let pushError = '';
export async function syncPush() {
  pushActive = false;
  pushError = '';
  if (permissionState() !== 'granted' || !registration || !('PushManager' in window)) return;
  try {
    await navigator.serviceWorker.ready;
    let sub = await registration.pushManager.getSubscription();
    if (!sub) {
      const { key } = await call('GET', '/api/push/key');
      sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(key) });
    }
    await call('POST', '/api/push/subscribe', { endpoint: sub.endpoint });
    pushActive = true;
  } catch (err) {
    // Push xizmati bo'lmasa ham, ilova ochiq turganda tizim xabarlari baribir ishlaydi
    console.warn('Push obunasi bo‘lmadi:', err);
    pushError = String(err?.message || err);
  }
}

export async function currentEndpoint() {
  try { return (await registration?.pushManager.getSubscription())?.endpoint || null; } catch { return null; }
}

// Tugma bosilganda: ruxsat so'rash (brauzerlar buni faqat foydalanuvchi bosganda ruxsat beradi)
export async function enableNotifications() {
  if (permissionState() === 'default') await Notification.requestPermission();
  await syncPush();
  changed();
  return permissionState();
}

// Ilova ochiq, lekin ko'rinmayotgan bo'lsa (boshqa oyna/varaq) — tizim xabarini ko'rsatamiz.
// Push ishlayotgan bo'lsa, buni service worker qiladi — takrorlamaymiz.
export async function showSystemNotification(n) {
  if (!document.hidden || pushActive || permissionState() !== 'granted') return;
  const opts = { body: n.body, icon: '/icons/icon-192.png', badge: '/icons/icon-96.png', tag: `req-${n.request_id}`, renotify: true };
  try {
    if (registration) await registration.showNotification(n.title, opts);
    else new Notification(n.title, opts);
  } catch { /* ko'rsatib bo'lmadi */ }
}
