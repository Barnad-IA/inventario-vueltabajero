/* =====================================================================
   Service Worker — Inventario Grupo Vueltabajero (PWA + Offline + Push)
   ===================================================================== */

const CACHE_NAME = 'vb-inv-v52'
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/admin/index.html',
  '/propietaria/index.html',
  '/contador/index.html',
  '/barra/index.html',
  '/manifest.json',
  '/shared/base.css',
  '/shared/supabase-config.js',
  '/shared/auth.js',
  '/shared/store.js',
  '/shared/ui.js',
  '/shared/views.js',
  '/shared/patiecito-meseros.js',
  '/shared/vallenato-botellas.js',
  '/shared/notifications.js',
  '/assets/icons.svg',
  '/assets/montserrat.woff2',
  '/assets/logos/01_las_delicias_vueltabajero.webp',
  '/assets/logos/02_el_centro_vueltabajero.webp',
  '/assets/logos/03_mi_hermano_y_yo_blanco.webp',
  '/assets/logos/04_el_patiecito_retro.webp'
]

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(CORE_ASSETS).catch(() => {}))
  )
  self.skipWaiting()
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  )
  self.clients.claim()
})

self.addEventListener('fetch', event => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  // Nunca cachear llamadas a Supabase
  if (url.origin !== self.location.origin) return

  // Imágenes y fuentes: Cache-First (rápido y funciona 100% offline)
  if (/\.(png|webp|woff2|svg)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then(cached => cached || fetch(req).then(res => {
        if (res.ok) {
          const clone = res.clone()
          caches.open(CACHE_NAME).then(c => c.put(req, clone))
        }
        return res
      }).catch(() => cached))
    )
    return
  }

  // HTML / JS / CSS: Network-First con fallback a caché si se cae el Wi-Fi
  event.respondWith(
    fetch(req).then(res => {
      if (res.ok) {
        const clone = res.clone()
        caches.open(CACHE_NAME).then(c => c.put(req, clone))
      }
      return res
    }).catch(() => caches.match(req))
  )
})

// Notificaciones Push (cuando llegue un push del servidor o alerta crítica)
self.addEventListener('push', event => {
  const data = event.data ? event.data.json().catch?.(() => ({})) || {} : {}
  const title = data.title || 'Alerta de Inventario · Vueltabajero'
  const options = {
    body: data.body || 'Un producto bajó al stock crítico.',
    icon: '/assets/logos/01_las_delicias_vueltabajero.png',
    badge: '/assets/logos/01_las_delicias_vueltabajero.png',
    vibrate: [220, 100, 220, 100, 220],
    tag: data.tag || 'vb-stock-critico',
    renotify: true,
    data: { url: data.url || '/admin/index.html' }
  }
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const target = event.notification.data?.url || '/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const client of list) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          return client.focus()
        }
      }
      return self.clients.openWindow(target)
    })
  )
})
