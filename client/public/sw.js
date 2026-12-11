/* global firebase, importScripts */
/* Service worker для PWA «Расписание · группа 118» */
const CACHE_NAME = 'schedule-cache-v2'

// База приложения (например, '/oneoneeight/') — берём из scope регистрации
const BASE = new URL(self.registration.scope).pathname

const PRECACHE_URLS = [
  BASE,
  `${BASE}index.html`,
  `${BASE}manifest.webmanifest`,
  `${BASE}icon-192.png`,
  `${BASE}icon-512.png`,
  `${BASE}maskable-192.png`,
  `${BASE}maskable-512.png`,
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  )
  // Фоновая обработка FCM-push в этом же SW (второй SW на одном scope нельзя).
  // Отдельным activate-шагом: если CDN недоступен, кэш-SW уже активировался.
  try {
    importScripts(
      'https://www.gstatic.com/firebasejs/12.0.0/firebase-app-compat.js',
      'https://www.gstatic.com/firebasejs/12.0.0/firebase-messaging-compat.js',
    )
    // Конфиг приходит query-параметрами при регистрации (см. main.jsx);
    // public/ файлы Vite не обрабатывает, env туда не попадает.
    const q = new URLSearchParams(self.location.search)
    const cfg = {
      apiKey: q.get('apiKey') || '',
      authDomain: q.get('authDomain') || '',
      projectId: q.get('projectId') || '',
      storageBucket: q.get('storageBucket') || '',
      messagingSenderId: q.get('messagingSenderId') || '',
      appId: q.get('appId') || '',
    }
    if (!cfg.apiKey) throw new Error('FCM config not provided')
    firebase.initializeApp(cfg)
    const messaging = firebase.messaging()
    messaging.onBackgroundMessage((payload) => {
      const data = payload.data ?? {}
      self.registration.showNotification(data.title || 'Расписание', {
        body: data.body || '',
        icon: `${BASE}icon-192.png`,
        data: { url: data.link || `${BASE}` },
      })
    })
  } catch (err) {
    console.error('FCM background init failed:', err)
  }
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(event.notification.data?.url || `${BASE}`, self.location.origin).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.focus()
          if ('navigate' in client) client.navigate(target)
          return
        }
      }
      return self.clients.openWindow(target)
    }),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // Переходы по страницам: сеть первая, при офлайне — кэш
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(`${BASE}index.html`, copy))
          return response
        })
        .catch(() => caches.match(`${BASE}index.html`)),
    )
    return
  }

  // Остальные ресурсы: кэш первый, обновление в фоне (stale-while-revalidate)
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy))
          }
          return response
        })
        .catch(() => cached)
      return cached || network
    }),
  )
})
