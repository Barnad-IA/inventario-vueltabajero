/* =====================================================================
   PWA, Alertas Push, Vibración y Sonido — Inventario Grupo Vueltabajero
   ===================================================================== */

import { toast } from './ui.js'

let deferredInstallPrompt = null
let swReg = null

export async function initPWA() {
  if ('serviceWorker' in navigator) {
    try {
      const swPath = location.pathname.includes('/admin/') || location.pathname.includes('/propietaria/') || location.pathname.includes('/contador/') || location.pathname.includes('/barra/')
        ? '../sw.js'
        : './sw.js'
      swReg = await navigator.serviceWorker.register(swPath)
    } catch (_) {}
  }

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault()
    deferredInstallPrompt = e
    document.querySelectorAll('[data-install-pwa]').forEach(b => { b.hidden = false })
  })
}

export function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true
}

export async function triggerInstallPWA() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt()
    const choice = await deferredInstallPrompt.userChoice
    deferredInstallPrompt = null
    if (choice?.outcome === 'accepted') toast('App instalada en tu celular')
    return true
  }
  // Guía para iPhone / Safari o navegadores sin prompt automático
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
  if (isIOS) {
    toast('En iPhone: toca el botón Compartir (↑) abajo y luego "Agregar a pantalla de inicio".', false)
  } else {
    toast('En Chrome: toca el menú (⋮) arriba a la derecha y selecciona "Instalar aplicación".', false)
  }
  return false
}

export function haptic(pattern = 25) {
  try { if (navigator.vibrate) navigator.vibrate(pattern) } catch (_) {}
}

export function playAlertTone() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const playBeep = (freq, start, dur) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.18, ctx.currentTime + start)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(ctx.currentTime + start)
      osc.stop(ctx.currentTime + start + dur)
    }
    playBeep(880, 0, 0.14)
    playBeep(1120, 0.17, 0.18)
  } catch (_) {}
}

export function notificationsStatus() {
  if (!('Notification' in window)) return 'unsupported'
  return Notification.permission // 'default' | 'granted' | 'denied'
}

export async function requestAlertsPermission() {
  if (!('Notification' in window)) {
    toast('Este navegador no soporta notificaciones push. Instala la app en pantalla de inicio.', true)
    return false
  }
  const perm = await Notification.requestPermission()
  if (perm === 'granted') {
    haptic([120, 60, 120])
    playAlertTone()
    await sendCriticalAlert({
      title: 'Alertas activadas · Vueltabajero',
      body: 'Recibirás aviso con sonido y vibración cuando un producto llegue a stock crítico.',
      tag: 'vb-test-ok'
    })
    toast('Alertas activadas en este dispositivo')
    return true
  }
  toast('Permiso de notificaciones bloqueado. Actívalo en ajustes del navegador.', true)
  return false
}

export async function sendCriticalAlert({ title, body, tag = 'vb-stock-critico', url = '/' }) {
  haptic([220, 90, 220, 90, 220])
  playAlertTone()
  if (!('Notification' in window) || Notification.permission !== 'granted') return false
  const iconPath = location.pathname.includes('/admin/') || location.pathname.includes('/propietaria/') || location.pathname.includes('/contador/') || location.pathname.includes('/barra/')
    ? '../assets/logos/01_las_delicias_vueltabajero.png'
    : './assets/logos/01_las_delicias_vueltabajero.png'
  const opts = {
    body,
    icon: iconPath,
    badge: iconPath,
    vibrate: [220, 90, 220, 90, 220],
    tag,
    renotify: true,
    data: { url }
  }
  try {
    const reg = swReg || (await navigator.serviceWorker?.getRegistration())
    if (reg?.showNotification) {
      await reg.showNotification(title, opts)
      return true
    }
    new Notification(title, opts)
    return true
  } catch (_) {
    return false
  }
}

const LAST_BROADCAST_KEY = 'vb_last_broadcast_id'

export function checkBroadcastAlert(state) {
  const cfg = state?.settings
  if (!cfg || cfg.alertsEnabled === false) return
  const b = cfg.broadcastAlert
  if (!b?.id) return
  const seen = localStorage.getItem(LAST_BROADCAST_KEY)
  if (seen === b.id) return
  // Solo disparar alertas recientes (últimos 2 minutos) para no sonar al abrir días después
  const ageMs = Date.now() - Date.parse(b.sentAt || '')
  localStorage.setItem(LAST_BROADCAST_KEY, b.id)
  if (Number.isNaN(ageMs) || ageMs > 120000) return
  sendCriticalAlert({
    title: b.title || 'Alerta · Grupo Vueltabajero',
    body: b.body || 'Tienes una nueva notificación en el inventario.',
    tag: `vb-bc-${b.id}`
  })
  toast(`${b.title}: ${b.body}`)
}
