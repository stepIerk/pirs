import { doc, setDoc, deleteDoc, serverTimestamp } from 'firebase/firestore'
import { app, db } from './config'

/**
 * Web-push через FCM (бесплатен и на Spark).
 *
 * SDK messaging грузится ЛЕНИВО только по кнопке включения уведомлений —
 * в стартовый бандл не попадает. Фоновая обработка пушей живёт в основном
 * service worker (public/sw.js): два SW на одном scope не уживаются,
 * поэтому firebase-messaging-sw.js не используем.
 *
 * Токены устройств: users/{uid}/devices/{tokenHash}.
 * Отправка пушей — серверная часть (Yandex-функция, action 'notify');
 * на Blaze её заменит Cloud Functions.
 */

const VAPID_KEY = String(import.meta.env.VITE_FIREBASE_VAPID_KEY ?? '')

export function pushSupported() {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in window && 'PushManager' in window
}

export function pushConfigured() {
  return Boolean(VAPID_KEY)
}

function tokenDocId(token) {
  return token.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120)
}

async function messagingInstance() {
  const { getMessaging, isSupported } = await import('firebase/messaging')
  if (!(await isSupported())) throw new Error('Push не поддерживается в этом браузере')
  return { getMessaging: () => getMessaging(app), getToken: (await import('firebase/messaging')).getToken }
}

async function getServiceWorkerRegistration() {
  const existing = await navigator.serviceWorker.getRegistration()
  if (existing) return existing
  return navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`)
}

/** Запросить разрешение и зарегистрировать токен устройства. Возвращает token. */
export async function enablePush(uid) {
  if (!pushSupported()) throw new Error('Браузер не поддерживает уведомления')
  if (!pushConfigured()) throw new Error('Push не настроен (нет VITE_FIREBASE_VAPID_KEY)')
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Разрешение на уведомления не выдано')
  const { getMessaging, getToken } = await messagingInstance()
  const registration = await getServiceWorkerRegistration()
  const token = await getToken(getMessaging(), { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration })
  if (!token) throw new Error('Не удалось получить push-токен устройства')
  await setDoc(doc(db, 'users', uid, 'devices', tokenDocId(token)), {
    token,
    platform: 'web',
    enabled: true,
    userAgent: navigator.userAgent.slice(0, 200),
    updatedAt: serverTimestamp(),
  })
  return token
}

/** Отключить push на этом устройстве (удаляет токен). */
export async function disablePush(uid, token) {
  if (!uid || !token) return
  await deleteDoc(doc(db, 'users', uid, 'devices', tokenDocId(token))).catch(() => {})
}

/** Токен текущего устройства из локального хранилища (для кнопки отключения). */
export function getStoredPushToken() {
  try { return localStorage.getItem('fcm-token') } catch { return null }
}

export function storePushToken(token) {
  try { localStorage.setItem('fcm-token', token) } catch { /* noop */ }
}

/** Foreground-сообщения: колбэк вызывается при пуше в открытой вкладке. */
export async function onForegroundPush(callback) {
  const { onMessage } = await import('firebase/messaging')
  const { getMessaging } = await messagingInstance()
  return onMessage(getMessaging(), callback)
}
