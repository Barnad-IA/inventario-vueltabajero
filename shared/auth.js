/* =====================================================================
   Autenticación y Storage — Supabase Auth (Grupo Vueltabajero)
   ===================================================================== */

import { INV_CONFIG } from './supabase-config.js'

const SES_KEY = 'vb_inv_auth_session'
const PROF_KEY = 'vb_inv_auth_profile'

export const ROLE_ROUTES = {
  admin: 'admin/',
  owner: 'propietaria/',
  accountant: 'contador/',
  bar: 'barra/'
}

export function getStoredSession() {
  try { return JSON.parse(localStorage.getItem(SES_KEY)) } catch { return null }
}

export function getStoredProfile() {
  try { return JSON.parse(localStorage.getItem(PROF_KEY)) } catch { return null }
}

function saveSession(s) {
  if (!s) {
    localStorage.removeItem(SES_KEY)
    localStorage.removeItem(PROF_KEY)
    return
  }
  localStorage.setItem(SES_KEY, JSON.stringify({
    access_token: s.access_token,
    refresh_token: s.refresh_token,
    expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600),
    user: s.user ? { id: s.user.id, email: s.user.email } : null
  }))
}

async function authFetch(path, body, token = null) {
  const { url, anonKey } = INV_CONFIG.supabase
  const r = await fetch(`${url}/auth/v1/${path}`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(body)
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) {
    const code = j.error_code || j.error || ''
    if (code === 'invalid_credentials') throw new Error('Correo o contraseña incorrectos.')
    if (code === 'over_request_rate_limit') throw new Error('Demasiados intentos. Espera un minuto.')
    throw new Error(j.msg || j.error_description || j.message || 'No se pudo iniciar sesión.')
  }
  return j
}

export async function getValidAccessToken() {
  let s = getStoredSession()
  if (!s?.access_token) return null
  if (s.expires_at - 60 < Date.now() / 1000) {
    if (!s.refresh_token) { saveSession(null); return null }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      // Sin internet: conservar sesión local para trabajar offline sin expulsar al usuario
      return s.access_token
    }
    try {
      const refreshed = await authFetch('token?grant_type=refresh_token', { refresh_token: s.refresh_token })
      saveSession(refreshed)
      s = getStoredSession()
    } catch (err) {
      // Solo cerrar sesión si el servidor rechazó el token; si es fallo de red, mantener modo offline
      const msg = String(err?.message || '').toLowerCase()
      const isNetworkErr = err instanceof TypeError || msg.includes('failed to fetch') || msg.includes('network')
      if (isNetworkErr) return s.access_token
      saveSession(null)
      return null
    }
  }
  return s?.access_token || null
}

export async function fetchMyProfile(token) {
  const { url, anonKey } = INV_CONFIG.supabase
  try {
    const r = await fetch(`${url}/rest/v1/rpc/get_my_profile`, {
      method: 'POST',
      headers: { apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}'
    })
    if (!r.ok) return null
    const prof = await r.json().catch(() => null)
    if (prof) localStorage.setItem(PROF_KEY, JSON.stringify(prof))
    return prof
  } catch {
    return null
  }
}

export async function loginWithPassword(email, password) {
  const cleanEmail = String(email || '').trim().toLowerCase()
  if (!cleanEmail || !password) throw new Error('Ingresa tu correo y contraseña.')
  const session = await authFetch('token?grant_type=password', { email: cleanEmail, password })
  saveSession(session)
  const profile = await fetchMyProfile(session.access_token)
  if (!profile) {
    saveSession(null)
    throw new Error('Tu cuenta no tiene un perfil activo asignado. Habla con el administrador.')
  }
  return { session, profile }
}

export async function logout(redirectTo = '../index.html') {
  const s = getStoredSession()
  saveSession(null)
  clearDevicePin()
  if (s?.access_token) {
    authFetch('logout', {}, s.access_token).catch(() => {})
  }
  window.location.replace(redirectTo)
}

export async function requireAuth(expectedRole) {
  if (isPinLocked()) {
    window.location.replace('../index.html')
    return null
  }
  const token = await getValidAccessToken()
  if (!token) {
    window.location.replace('../index.html')
    return null
  }
  const profile = await fetchMyProfile(token) || getStoredProfile()
  if (!profile || !profile.active) {
    saveSession(null)
    window.location.replace('../index.html')
    return null
  }
  if (expectedRole && profile.role !== expectedRole) {
    const target = ROLE_ROUTES[profile.role] || ''
    window.location.replace(`../${target}index.html`)
    return null
  }
  return profile
}

export async function compressImageFile(file, maxSide = 1280, quality = 0.78) {
  try {
    if (!file || !file.type?.startsWith('image/') || file.type === 'image/svg+xml' || file.size < 180000) return file
    const url = URL.createObjectURL(file)
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image()
        el.onload = () => resolve(el)
        el.onerror = reject
        el.src = url
      })
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
      const w = Math.max(1, Math.round(img.naturalWidth * scale))
      const h = Math.max(1, Math.round(img.naturalHeight * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, w, h)
      ctx.drawImage(img, 0, 0, w, h)
      const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', quality))
      if (!blob || blob.size >= file.size) return file
      return new File([blob], (file.name || 'comprobante').replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
    } finally {
      URL.revokeObjectURL(url)
    }
  } catch {
    return file
  }
}

export async function uploadProofToStorage(file, siteId) {
  const token = await getValidAccessToken()
  const { url, anonKey } = INV_CONFIG.supabase
  if (!token || !url) return null
  const optimized = await compressImageFile(file)
  const ext = (optimized.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
  const path = `${siteId}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`
  const up = await fetch(`${url}/storage/v1/object/comprobantes/${path}`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': optimized.type || 'image/jpeg',
      'x-upsert': 'false'
    },
    body: optimized
  })
  if (!up.ok) return null

  // Crear URL firmada (válida 30 días para revisión contable y de Dayana)
  const sign = await fetch(`${url}/storage/v1/object/sign/comprobantes/${path}`, {
    method: 'POST',
    headers: { apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: 2592000 })
  })
  if (!sign.ok) return null
  const j = await sign.json().catch(() => null)
  return j?.signedURL ? `${url}/storage/v1${j.signedURL}` : null
}

/* ---------- ACCESO RÁPIDO POR PIN DE 4 DÍGITOS (POR DISPOSITIVO) ---------- */
const PIN_KEY = 'vb_inv_pin_hash'
const PIN_LOCK_KEY = 'vb_inv_pin_locked'

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export function hasPinConfigured() {
  return !!localStorage.getItem(PIN_KEY)
}

export async function saveDevicePin(pin4) {
  if (!/^\d{4}$/.test(String(pin4))) throw new Error('El PIN debe ser de 4 números exactos.')
  const prof = getStoredProfile()
  const hash = await sha256(`vb-pin:${prof?.id || 'user'}:${pin4}`)
  localStorage.setItem(PIN_KEY, hash)
  localStorage.removeItem(PIN_LOCK_KEY)
}

export async function verifyDevicePin(pin4) {
  const stored = localStorage.getItem(PIN_KEY)
  if (!stored) return false
  const prof = getStoredProfile()
  const hash = await sha256(`vb-pin:${prof?.id || 'user'}:${pin4}`)
  if (hash === stored) {
    localStorage.removeItem(PIN_LOCK_KEY)
    return true
  }
  return false
}

export function clearDevicePin() {
  localStorage.removeItem(PIN_KEY)
  localStorage.removeItem(PIN_LOCK_KEY)
}

export function lockSessionWithPin(redirectTo = '../index.html') {
  if (hasPinConfigured()) {
    localStorage.setItem(PIN_LOCK_KEY, '1')
    window.location.replace(redirectTo)
  }
}

export function isPinLocked() {
  return hasPinConfigured() && localStorage.getItem(PIN_LOCK_KEY) === '1'
}
