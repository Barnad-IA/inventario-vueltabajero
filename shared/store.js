/* =====================================================================
   Motor de estado local (Demo interactivo) — Inventario Vueltabajero
   - 4 sedes, 4 perfiles, 3 categorías (Cervezas, Licores, Hidratación)
   - Catálogo oficial de 42 productos (Carta Licores) con precios, costos
     y fotos PNG con fondo transparente.
   - Entregas de inventario inicial de José (+) con verificación ✓ / ✕ en barra
   - Traslados directos entre barras (sin bloqueo de aprobación de admin)
   ===================================================================== */

import { INV_CONFIG } from './supabase-config.js'
import { getValidAccessToken } from './auth.js'
import { checkBroadcastAlert } from './notifications.js'

const BOGOTA_OFFSET_MS = 5 * 3600 * 1000
const NIGHT_CUTOFF_HOURS = 5 // Corte automático 5:00 a. m.: antes de 5 a.m. pertenece a la jornada anterior
export const todayBogota = (ts = Date.now()) =>
  new Date(ts - (BOGOTA_OFFSET_MS + NIGHT_CUTOFF_HOURS * 3600 * 1000)).toISOString().slice(0, 10)
export const businessDateBogota = todayBogota
export const isMadrugadaCutoff = (ts = Date.now()) => {
  const bogotaHour = new Date(ts - BOGOTA_OFFSET_MS).getUTCHours()
  return bogotaHour < NIGHT_CUTOFF_HOURS
}
const nowIso = () => new Date().toISOString()
const uid = (p = 'id') => `${p}-${Math.random().toString(36).slice(2, 9)}`
const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)

export const ROLES = {
  admin: { label: 'Administrador', short: 'Admin', color: '#ffd31a', route: 'admin' },
  owner: { label: 'Propietaria', short: 'Propietaria', color: '#e6157e', route: 'propietaria' },
  accountant: { label: 'Contador', short: 'Contador', color: '#38bdf8', route: 'contador' },
  bar: { label: 'Jefe de barra', short: 'Barra', color: '#22c55e', route: 'barra' }
}

export const SITES = [
  {
    id: 'las-delicias',
    name: 'Las Delicias',
    concept: 'Vueltabajero',
    address: 'Transversal 54 #30-266 · 2.º piso',
    color: '#22C55E',
    gradient: 'linear-gradient(180deg, #0D2F1C 0%, #071910 100%)',
    logo: '01_las_delicias_vueltabajero.webp',
    thresholdFactor: 1.5
  },
  {
    id: 'las-delicias-2',
    name: 'Las Delicias Auxiliar',
    concept: 'Vueltabajero · Barra Auxiliar',
    address: 'Transversal 54 #30-266 · Barra Auxiliar',
    color: '#10B981',
    gradient: 'linear-gradient(180deg, #0B3328 0%, #061A14 100%)',
    logo: '01_las_delicias_vueltabajero.webp',
    thresholdFactor: 1.3
  },
  {
    id: 'el-centro',
    name: 'El Centro',
    concept: 'Vueltabajero Getsemaní',
    address: 'Getsemaní · Calle de la Media Luna',
    color: '#34D399',
    gradient: 'linear-gradient(180deg, #0B2C26 0%, #061614 100%)',
    logo: '02_el_centro_vueltabajero.webp',
    thresholdFactor: 1.15
  },
  {
    id: 'mi-hermano-y-yo',
    name: 'Mi Hermano y Yo',
    concept: 'Vallenato',
    address: 'Transversal 54 · Junto a Las Delicias',
    color: '#FF8A1F',
    gradient: 'linear-gradient(180deg, #331B0B 0%, #160C05 100%)',
    logo: '03_mi_hermano_y_yo_blanco.webp',
    thresholdFactor: 0.9
  },
  {
    id: 'el-patiecito',
    name: 'El Patiecito Retro',
    concept: 'Retro 80s · 90s',
    address: 'Transversal 54 #30-266 · 1.er piso',
    color: '#E6157E',
    gradient: 'linear-gradient(180deg, #271038 0%, #10071A 100%)',
    logo: '04_el_patiecito_retro.webp',
    thresholdFactor: 0.75
  }
]

// Comprobante de ejemplo (SVG) para previsualizar el flujo de foto en modo demo
export function makeDemoReceiptImage(siteName, amount, ref) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="260" viewBox="0 0 420 260">
    <rect width="420" height="260" rx="18" fill="#0f172a"/>
    <rect x="14" y="14" width="392" height="232" rx="12" fill="#1e293b" stroke="#38bdf8" stroke-width="2"/>
    <text x="210" y="50" text-anchor="middle" fill="#4ade80" font-family="Arial,sans-serif" font-size="14" font-weight="bold">COMPROBANTE DE TRANSFERENCIA</text>
    <text x="210" y="88" text-anchor="middle" fill="#ffffff" font-family="Arial,sans-serif" font-size="30" font-weight="bold">$${Number(amount).toLocaleString('es-CO')}</text>
    <text x="210" y="124" text-anchor="middle" fill="#cbd5e1" font-family="Arial,sans-serif" font-size="14">Origen: Barra ${siteName}</text>
    <text x="210" y="150" text-anchor="middle" fill="#cbd5e1" font-family="Arial,sans-serif" font-size="14">Destino: Cuenta Dayana Torres</text>
    <text x="210" y="186" text-anchor="middle" fill="#94a3b8" font-family="monospace" font-size="13">Ref: ${ref}</text>
    <text x="210" y="220" text-anchor="middle" fill="#facc15" font-family="Arial,sans-serif" font-size="11">Imagen de ejemplo (Demo local)</text>
  </svg>`
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}

export const CATEGORIES = ['Cervezas', 'Licores', 'Hidratación']

export const CATEGORY_HERO_IMAGE = {
  'Cervezas': '01_corona.webp',
  'Licores': '29_buchanans_750.webp',
  'Hidratación': '34_agua.webp'
}

// [id, name, subcat, category, price, cost, min, warn, box, image]
const SEED_PRODUCTS = [
  // CERVEZAS — Águila y Club Colombia en cajas de 30; Corona y Stella en cajas de 24
  ['vb-1',  'Águila Light',             'Cervezas',    'Cervezas',     7500,  2500,   6, 16, 30, '02_aguila_light.webp'],
  ['vb-2',  'Águila Original',          'Cervezas',    'Cervezas',     7500,  2500,   6, 16, 30, '03_aguila_original.webp'],
  ['vb-3',  'Club Colombia',            'Cervezas',    'Cervezas',    10000,  3200,  10, 24, 30, '04_club_colombia.webp'],
  ['vb-4',  'Corona 355 ml',            'Cervezas',    'Cervezas',    12000,  4500,  10, 24, 24, '01_corona.webp'],
  ['vb-5',  'Stella Artois',            'Cervezas',    'Cervezas',    15000,  5000,   6, 16, 24, '05_stella_artois.webp'],
  ['vb-44', 'Águila Light lata',        'Cervezas',    'Cervezas',     7500,  2500,   6, 16, 24, '02_aguila_light.webp'],
  ['vb-45', 'Águila Original lata',     'Cervezas',    'Cervezas',     7500,  2500,   6, 16, 24, '03_aguila_original.webp'],
  ['vb-6',  'Michelada',                'Cervezas',    'Cervezas',     5000,  2000,   6, 14, 12, '06_michelada.webp'],

  // LICORES - RON (8)
  ['vb-7',  'Viejo de Caldas',          'Ron',         'Licores',    220000, 52000,   2,  4, 12, '07_ron_viejo_de_caldas.webp'],
  ['vb-8',  'Medellín 5 Años',          'Ron',         'Licores',    220000, 45000,   2,  4, 12, '08_ron_medellin_5.webp'],
  ['vb-9',  'Medellín 8 Años',          'Ron',         'Licores',    260000, 62000,   1,  3, 12, '09_ron_medellin_8.webp'],
  ['vb-10', 'Medellín 12 Años',         'Ron',         'Licores',    300000, 88000,   1,  3, 12, '10_ron_medellin_12.webp'],
  ['vb-11', 'Medellín 19 Años',         'Ron',         'Licores',    600000,185000,   1,  2,  6, '11_ron_medellin_19.webp'],
  ['vb-12', 'Caldas 8 Años',            'Ron',         'Licores',    260000, 55000,   1,  3, 12, '12_ron_caldas_8.webp'],
  ['vb-13', 'Zacapa Ámbar',             'Ron',         'Licores',    260000, 95000,   1,  2,  6, '13_zacapa_ambar.webp'],
  ['vb-14', 'Zacapa 23 Años',           'Ron',         'Licores',    600000,195000,   1,  2,  6, '14_zacapa_23.webp'],

  // LICORES - AGUARDIENTE (3)
  ['vb-15', 'Antioqueño Azul',          'Aguardiente', 'Licores',    200000, 42000,   2,  5, 12, '15_aguardiente_antioqueno_azul.webp'],
  ['vb-16', 'Antioqueño Verde',         'Aguardiente', 'Licores',    200000, 42000,   2,  5, 12, '16_aguardiente_antioqueno_verde.webp'],
  ['vb-17', 'Amarillo de Manzanares',   'Aguardiente', 'Licores',    220000, 46000,   2,  5, 12, '17_aguardiente_amarillo_manzanares.webp'],

  // LICORES - TEQUILA (3)
  ['vb-18', 'José Cuervo Tradicional',  'Tequila',     'Licores',    270000, 92000,   1,  3, 12, '18_tequila_jose_cuervo_tradicional.webp'],
  ['vb-19', 'Don Julio Reposado',       'Tequila',     'Licores',    650000,185000,   1,  2,  6, '19_tequila_don_julio_reposado.webp'],
  ['vb-43', 'Don Julio 70',             'Tequila',     'Licores',    750000,230000,   1,  2,  6, '43_tequila_don_julio_70.webp'],

  // LICORES - VODKA (4)
  ['vb-20', 'Smirnoff Ice',             'Cervezas',    'Cervezas',     20000,  5500,   4, 10, 24, '21_smirnoff_ice.webp'],
  ['vb-21', 'Vodka Lulo 700 ml',        'Vodka',       'Licores',    250000, 38000,   1,  3, 12, '22_vodka_lulo.webp'],
  ['vb-22', 'Smirnoff Tamarindo',       'Vodka',       'Licores',    250000, 38000,   1,  3, 12, '23_smirnoff_tamarindo.webp'],
  ['vb-23', 'Vodka Smirnoff',           'Vodka',       'Licores',    280000, 36000,   1,  3, 12, '20_vodka_smirnoff.webp'],

  // LICORES - WHISKY (10)
  ['vb-24', 'Black & White 700 ml',     'Whisky',      'Licores',    200000, 55000,   1,  3, 12, '24_whisky_black_and_white.webp'],
  ['vb-25', 'Buchanan’s Deluxe 375 ml', 'Whisky',      'Licores',    240000, 55000,   1,  3, 12, '25_buchanans_deluxe_375.webp'],
  ['vb-26', 'Sello Rojo 700 ml',        'Whisky',      'Licores',    240000, 56000,   1,  3, 12, '26_sello_rojo.webp'],
  ['vb-27', 'Sello Negro 700 ml',       'Whisky',      'Licores',    340000,120000,   1,  3, 12, '27_sello_negro.webp'],
  ['vb-28', 'Old Parr 750 ml',          'Whisky',      'Licores',    340000,110000,   1,  3, 12, '28_old_parr.webp'],
  ['vb-29', 'Buchanan’s 750 ml',        'Whisky',      'Licores',    340000,112000,   1,  3, 12, '29_buchanans_750.webp'],
  ['vb-30', 'Buchanan’s Master',        'Whisky',      'Licores',    380000,130000,   1,  3, 12, '30_buchanans_master.webp'],
  ['vb-31', 'Double Black',             'Whisky',      'Licores',    380000,150000,   1,  2,  6, '31_double_black.webp'],
  ['vb-32', 'Buchanan’s Two Souls',     'Whisky',      'Licores',    480000,185000,   1,  2,  6, '32_buchanans_two_souls.webp'],
  ['vb-33', 'Buchanan’s 18 Años',       'Whisky',      'Licores',    750000,320000,   1,  2,  6, '33_buchanans_18.webp'],

  // HIDRATACIÓN (10)
  ['vb-34', 'Agua',                     'Hidratación', 'Hidratación',  7000,  1500,  10, 24, 24, '34_agua.webp'],
  ['vb-46', 'Agua pequeña',             'Hidratación', 'Hidratación',  5000,  1200,  10, 24, 24, '34_agua.webp'],
  ['vb-35', 'Agua Tónica',              'Hidratación', 'Hidratación',  7000,  2500,   6, 14, 24, '35_agua_tonica.webp'],
  ['vb-36', 'Gaseosa',                  'Hidratación', 'Hidratación',  7000,  2500,   6, 14, 24, '42_gaseosa.webp'],
  ['vb-37', 'Soda',                     'Hidratación', 'Hidratación',  7000,  2000,   8, 18, 24, '36_soda.webp'],
  ['vb-38', 'Ginger',                   'Hidratación', 'Hidratación',  7000,  3000,   6, 14, 24, '37_ginger.webp'],
  ['vb-39', 'Gatorade',                 'Hidratación', 'Hidratación', 10000,  3800,   6, 14, 12, '38_gatorade.webp'],
  ['vb-40', 'Electrolit / Hidratao',    'Hidratación', 'Hidratación', 15000,  7500,   4, 10, 12, '39_electrolit.webp'],
  ['vb-41', 'Redbull',                  'Hidratación', 'Hidratación', 20000,  6500,   6, 14, 24, '40_redbull.webp'],
  ['vb-42', 'Crispeta Familiar',        'Snacks',      'Hidratación', 15000,  3000,   4, 10, 12, '41_crispeta.webp']
]

function createSeedState() {
  const today = todayBogota()
  const yesterday = addDays(today, -1)

  const users = [
    { id: 'u-jose', name: 'José', login: 'jose', role: 'admin', active: true, locations: [] },
    { id: 'u-dayana', name: 'Dayana Torres', login: 'dayana', role: 'owner', active: true, locations: [] },
    { id: 'u-david', name: 'David', login: 'david', role: 'accountant', active: true, locations: [] },
    { id: 'u-maria', name: 'María', login: 'maria', role: 'bar', active: true, locations: ['las-delicias'] },
    { id: 'u-delicias2', name: 'Barra Delicias Auxiliar', login: 'delicias2', role: 'bar', active: true, locations: ['las-delicias-2'] },
    { id: 'u-carlos', name: 'Carlos', login: 'carlos', role: 'bar', active: true, locations: ['el-centro'] },
    { id: 'u-andrea', name: 'Andrea', login: 'andrea', role: 'bar', active: true, locations: ['mi-hermano-y-yo'] },
    { id: 'u-luis', name: 'Hamilton Tardecilla', login: 'hamilton', role: 'bar', active: true, locations: ['el-patiecito'] }
  ]

  const locations = [
    ...SITES.map(s => ({ id: s.id, name: `${s.name} · Barra Principal`, site: s.id, kind: 'bar', active: true })),
    ...SITES.map(s => ({ id: `b-${s.id}`, name: `Bodega · ${s.name}`, site: s.id, kind: 'store', active: true })),
    { id: 'deposito', name: 'Depósito compartido', site: '', kind: 'depot', active: true }
  ]

  const products = SEED_PRODUCTS.map(([id, name, subcat, category, price, cost, min, warn, box, image], i) => ({
    id, code: `VB-${String(i + 1).padStart(3, '0')}`, name, size: subcat, subcat, category, price, cost, min, warn, box, image,
    active: id !== 'vb-6' // Michelada oculta por ahora
  }))

  // Estado limpio en 0 para iniciar prueba real en vivo (solo El Patiecito al arranque)
  const stock = {}
  for (const loc of locations) {
    stock[loc.id] = {}
    for (const p of products) {
      stock[loc.id][p.id] = { qty: 0, at: nowIso() }
    }
  }

  const barUsers = {
    'las-delicias': 'u-maria',
    'las-delicias-2': 'u-delicias2',
    'el-centro': 'u-carlos',
    'mi-hermano-y-yo': 'u-andrea',
    'el-patiecito': 'u-luis'
  }

  const shifts = SITES.map(site => {
    const openLines = {}
    for (const p of products) {
      openLines[p.id] = {
        initial: 0,
        final: 0,
        price: p.price,
        cost: p.cost,
        method: 'physical',
        at: nowIso()
      }
    }
    return {
      id: `sh-live-${site.id}`,
      location: site.id,
      date: today,
      user: barUsers[site.id] || 'u-luis',
      status: 'open',
      initialDelivered: false,
      openedAt: nowIso(),
      closedAt: null,
      lines: openLines,
      audits: {},
      cash: {
        cashCounted: 0,
        voucher: 0,
        transfers: [],
        discounts: [],
        payroll: [],
        receivables: [],
        reservations: [],
        recompras: [],
        remittance: { declared: false, amount: 0, declaredAt: null, declaredBy: null, reference: '', proofImage: null, confirmed: false, confirmedAt: null, confirmedBy: null },
        note: ''
      }
    }
  })

  return {
    version: 8,
    updatedAt: '', // N05: semilla vacía sin timestamp para que cualquier dato real de la nube gane al primer inicio
    isSeed: true,
    settings: {
      alertsEnabled: true,
      broadcastAlert: null
    },
    users,
    locations,
    products,
    stock,
    shifts,
    moves: [],
    transfers: [],
    deliveries: []
  }
}

/* Migración suave sin borrar datos en vivo: renombra Águila sin "x4" y asegura Don Julio 70 */
function normalizeCatalog(state) {
  if (!state?.products) return state
  for (const p of state.products) {
    if (p.id === 'vb-1' && p.name.includes('x4')) p.name = 'Águila Light'
    if (p.id === 'vb-2' && p.name.includes('x4')) p.name = 'Águila Original'
    if (p.id === 'vb-6') p.active = false
    if (p.id === 'vb-20') { p.category = 'Cervezas'; p.subcat = 'Cervezas'; p.size = 'Cervezas' }
    if (p.id === 'vb-43') p.image = '43_tequila_don_julio_70.png'
  }
  if (!state.products.some(p => p.id === 'vb-43')) {
    const dj70 = {
      id: 'vb-43', code: 'VB-043', name: 'Don Julio 70', size: 'Tequila', subcat: 'Tequila',
      category: 'Licores', price: 750000, cost: 230000, min: 1, warn: 2, box: 6,
      image: '43_tequila_don_julio_70.png', active: true
    }
    const idx19 = state.products.findIndex(p => p.id === 'vb-19')
    if (idx19 >= 0) state.products.splice(idx19 + 1, 0, dj70)
    else state.products.push(dj70)
    for (const loc of (state.locations || [])) {
      state.stock[loc.id] ??= {}
      state.stock[loc.id]['vb-43'] ??= { qty: 0, at: nowIso() }
    }
    for (const sh of (state.shifts || [])) {
      if (sh.status === 'open' && sh.lines && !sh.lines['vb-43']) {
        sh.lines['vb-43'] = { initial: 0, final: 0, price: dj70.price, cost: dj70.cost, method: 'physical', at: nowIso() }
      }
    }
  }
  // Reparación suave: si una entrega inicial de José quedó registrada como move 'in' con initial=0, pasarla a initial sin duplicar
  if (Array.isArray(state.moves) && Array.isArray(state.shifts)) {
    const keptMoves = []
    for (const m of state.moves) {
      const isInitDeliveryMove = m.kind === 'in' && typeof m.reason === 'string' && m.reason.startsWith('Entrega inicial')
      if (isInitDeliveryMove) {
        const sh = state.shifts.find(s => s.id === m.shift && s.status === 'open')
        if (sh?.lines?.[m.product]) {
          sh.lines[m.product].initial = Number(sh.lines[m.product].initial || 0) + Number(m.qty || 0)
          continue
        }
      }
      keptMoves.push(m)
    }
    state.moves = keptMoves
  }
  return state
}

export function loadRawState() {
  try {
    const raw = localStorage.getItem(INV_CONFIG.storageKey)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && parsed.version === 8 && parsed.users && parsed.products && parsed.shifts) {
        return normalizeCatalog(parsed)
      }
    }
  } catch (_) {}
  const seeded = createSeedState()
  // En dispositivo nuevo solo guardar localmente (NO subir a Supabase automáticamente hasta leer nube — fix F12)
  localStorage.setItem(INV_CONFIG.storageKey, JSON.stringify(seeded))
  return seeded
}

async function supaRpc(fn, body = {}) {
  const { url, anonKey } = INV_CONFIG.supabase
  if (INV_CONFIG.mode !== 'supabase' || !url || !anonKey) return { ok: false, data: null }
  const token = await getValidAccessToken()
  if (!token) return { ok: false, data: null }
  try {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    if (!r.ok) return { ok: false, data: null }
    const data = await r.json().catch(() => null)
    return { ok: true, data }
  } catch {
    return { ok: false, data: null }
  }
}

const PENDING_SYNC_KEY = 'vb_inv_pending_sync'
let syncTimer = null
let localSaveSeq = 0

export function hasPendingOfflineSync() {
  return Number(localStorage.getItem(PENDING_SYNC_KEY) || 0) > 0
}

export function flushPendingSync() {
  if (INV_CONFIG.mode !== 'supabase' || !INV_CONFIG.supabase.url) return Promise.resolve(false)
  const seqAtStart = Number(localStorage.getItem(PENDING_SYNC_KEY) || 0)
  if (!seqAtStart) return Promise.resolve(false)
  const local = loadRawState()
  return supaRpc('save_live_state', { p_payload: local }).then(res => {
    // F13: solo limpiar la marca pendiente si NO ocurrió otra edición más reciente mientras se subía
    if (res.ok && Number(localStorage.getItem(PENDING_SYNC_KEY) || 0) === seqAtStart) {
      localStorage.removeItem(PENDING_SYNC_KEY)
    }
    return res.ok
  }).catch(() => false)
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { flushPendingSync() })
}

export function syncFromSupabase(onUpdated) {
  if (INV_CONFIG.mode !== 'supabase' || !INV_CONFIG.supabase.url) return Promise.resolve(false)
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve(false)
  // Si hay cambios guardados sin internet, subirlos primero; si falla el push, NO pisar el estado local (fix N06)
  const hadPending = hasPendingOfflineSync()
  const pushFirst = hadPending ? flushPendingSync() : Promise.resolve(true)
  return pushFirst.then(pushOk => {
    if (hadPending && !pushOk) return false
    if (hasPendingOfflineSync()) return false
    return supaRpc('get_live_state').then(res => {
      // F12: ante error HTTP o fallo de red, CERO escrituras automáticas (nunca sobrescribir la nube)
      if (!res.ok) return false
      if (hasPendingOfflineSync()) return false
      const remote = res.data
      if (remote && remote.version === 8 && remote.products && remote.shifts) {
        checkBroadcastAlert(remote)
        const local = loadRawState()
        // N05: si local es semilla vacía (isSeed o !updatedAt), adoptar SIEMPRE la nube aunque el reloj sea distinto
        const shouldAdopt = local.isSeed || !local.updatedAt || (remote.updatedAt && remote.updatedAt > local.updatedAt)
        if (shouldAdopt) {
          const clean = normalizeCatalog(remote)
          delete clean.isSeed
          localStorage.setItem(INV_CONFIG.storageKey, JSON.stringify(clean))
          onUpdated?.()
          return true
        }
      }
      return false
    })
  }).catch(() => false)
}

export function saveRawState(state) {
  delete state.isSeed
  state.updatedAt = nowIso()
  localStorage.setItem(INV_CONFIG.storageKey, JSON.stringify(state))
  if (INV_CONFIG.mode === 'supabase' && INV_CONFIG.supabase.url) {
    localSaveSeq = Math.max(localSaveSeq + 1, Number(localStorage.getItem(PENDING_SYNC_KEY) || 0) + 1)
    const mySeq = localSaveSeq
    localStorage.setItem(PENDING_SYNC_KEY, String(mySeq))
    clearTimeout(syncTimer)
    syncTimer = setTimeout(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      supaRpc('save_live_state', { p_payload: state }).then(res => {
        if (res.ok && Number(localStorage.getItem(PENDING_SYNC_KEY) || 0) === mySeq) {
          localStorage.removeItem(PENDING_SYNC_KEY)
        }
      }).catch(() => {})
    }, 250)
  }
}

/* Cierre de turno: archiva la jornada cerrada y actualiza el stock físico.
   El siguiente turno se abre explícitamente cuando el jefe de barra pulsa "Empezar nuevo turno". */
export function closeShiftAndCarryOver(raw, shiftId) {
  const sh = raw.shifts.find(x => x.id === shiftId)
  if (!sh || sh.status === 'closed') return null
  const closedAt = nowIso()
  // N01: usar el disponible real del motor para que un final vacío JAMÁS resucite unidades agotadas
  const sheet = computeSheet(raw, sh, true)
  const sheetMap = Object.fromEntries(sheet.map(r => [r.product, r]))
  sh.status = 'closed'
  sh.closedAt = closedAt

  // Sincronizar stock físico de la sede con el conteo final cerrado
  if (!raw.stock[sh.location]) raw.stock[sh.location] = {}
  let totalCarry = 0
  for (const p of raw.products) {
    const prevLine = sh.lines[p.id] || { initial: 0, final: 0, price: p.price, cost: p.cost, method: 'physical' }
    const row = sheetMap[p.id]
    const carryQty = prevLine.final != null
      ? Math.max(0, Number(prevLine.final))
      : Math.max(0, Number(row?.total ?? 0))
    raw.stock[sh.location][p.id] = { qty: carryQty, at: closedAt }
    totalCarry += carryQty
  }
  sh.closedTotalUnits = totalCarry
  return sh
}

/* Abre explícitamente una nueva hoja/turno para hoy (Viernes/Sábado/Domingo/Festivo)
   arrastrando lo que quedó del último cierre como "Quedó [día anterior]". */
export function openNewShiftForSite(raw, siteId, userId) {
  const alreadyOpen = raw.shifts.find(x => x.location === siteId && x.status === 'open')
  if (alreadyOpen) return alreadyOpen
  const lastClosed = getLatestShift(raw.shifts, siteId, 'closed')
  const openedAt = nowIso()
  const bizDate = todayBogota()
  const nextLines = {}
  let carriedTotal = 0
  for (const p of raw.products) {
    const carryQty = lastClosed
      ? Math.max(0, Number(lastClosed.lines?.[p.id]?.final ?? raw.stock?.[siteId]?.[p.id]?.qty ?? 0))
      : Math.max(0, Number(raw.stock?.[siteId]?.[p.id]?.qty ?? 0))
    nextLines[p.id] = {
      initial: carryQty,
      final: carryQty,
      price: p.price,
      cost: p.cost,
      method: 'physical',
      at: openedAt
    }
    carriedTotal += carryQty
  }
  const nextShift = {
    id: uid(`sh-${siteId.slice(0, 4)}`),
    location: siteId,
    date: bizDate,
    user: userId || lastClosed?.user || 'u-luis',
    status: 'open',
    initialDelivered: false,
    carriedFromDate: lastClosed?.date || null,
    carriedTotalUnits: carriedTotal,
    openedAt,
    closedAt: null,
    lines: nextLines,
    audits: {},
    cash: {
      cashCounted: 0,
      voucher: 0,
      voucherProofImage: null,
      closureRegistered: false,
      auditLog: [],
      transfers: [],
      discounts: [],
      payroll: [],
      expenses: [],
      receivables: [],
      reservations: [],
      recompras: [],
      remittance: { declared: false, amount: 0, declaredAt: null, declaredBy: null, reference: '', proofImage: null, confirmed: false, confirmedAt: null, confirmedBy: null },
      note: ''
    }
  }
  raw.shifts.push(nextShift)
  return nextShift
}

export function resetDemoState() {
  const seeded = createSeedState()
  saveRawState(seeded)
  return seeded
}

export function computeSheet(state, shift, includeCost = true) {
  const shiftMoves = state.moves.filter(m => m.shift === shift.id)
  return state.products.filter(p => p.active).map(p => {
    const line = shift.lines[p.id] || { initial: 0, final: null, price: p.price, cost: p.cost, method: 'physical' }
    const sumKind = k => shiftMoves.filter(m => m.product === p.id && m.kind === k).reduce((a, b) => a + b.qty, 0)
    const entrada = sumKind('in')
    const buy = sumKind('buy')
    const transferIn = sumKind('transferIn')
    const transferReturn = sumKind('transferReturn')
    const transferOut = Math.max(0, sumKind('transferOut') - transferReturn)
    const damage = sumKind('damage')
    const gift = sumKind('gift')
    const total = line.initial + entrada + buy + transferIn - transferOut - damage - gift
    const final = line.final
    const sold = final == null ? null : total - final
    const price = line.price ?? p.price
    const amount = sold == null || sold < 0 ? null : sold * price
    const unitCost = includeCost ? (line.cost ?? p.cost ?? 0) : null
    const costTotal = includeCost && sold != null && sold >= 0 ? sold * unitCost : null
    return {
      product: p.id,
      name: p.name,
      size: p.size,
      subcat: p.subcat || p.category,
      category: p.category,
      image: p.image || null,
      min: p.min,
      warn: p.warn,
      initial: line.initial,
      in: entrada,
      buy,
      transferIn,
      transferOut,
      damage,
      gift,
      total,
      final,
      method: line.method || 'physical',
      sold,
      price,
      amount,
      unitCost,
      costTotal,
      issue: sold != null && sold < 0
    }
  })
}

export function computeSummary(state, shift, includeCost = true) {
  const sheet = computeSheet(state, shift, includeCost)
  const gross = sheet.reduce((a, r) => a + (r.amount || 0), 0)
  const costSold = includeCost ? sheet.reduce((a, r) => a + (r.costTotal || 0), 0) : null
  const c = shift.cash || {}
  const discounts = (c.discounts || []).reduce((a, x) => a + Number(x.amount || 0), 0)
  const payrollItems = c.payroll || []
  const payroll = payrollItems.reduce((a, x) => a + Number(x.amount || 0), 0)
  // F04: distinguir nómina pagada desde cuenta barra vs efectivo en caja
  const isAccPay = x => /transfer|cuenta|nequi|banco/i.test(String(x.method || ''))
  const payrollAcc = payrollItems.filter(isAccPay).reduce((a, x) => a + Number(x.amount || 0), 0)
  const payrollCash = payroll - payrollAcc
  const expenseItems = c.expenses || []
  const expenses = expenseItems.reduce((a, x) => a + Number(x.amount || 0), 0)
  const expensesAcc = expenseItems.filter(isAccPay).reduce((a, x) => a + Number(x.amount || 0), 0)
  const expensesCash = expenses - expensesAcc
  const receivables = (c.receivables || []).reduce((a, x) => a + Number(x.amount || 0), 0)
  const reservations = (c.reservations || []).reduce((a, x) => a + Number(x.amount || 0), 0)
  const recomprasCash = (c.recompras || []).filter(x => x.source === 'cash').reduce((a, x) => a + Number(x.amount || 0), 0)
  const recomprasAcc = (c.recompras || []).filter(x => x.source === 'account').reduce((a, x) => a + Number(x.amount || 0), 0)
  const transfersTotal = (c.transfers || []).reduce((a, x) => a + Number(x.amount || 0), 0)
  const voucher = Number(c.voucher || 0)
  const cashCounted = Number(c.cashCounted || 0)

  const netSales = gross - discounts
  // Reservas/abonos adelantados ya fueron pagados antes del turno (no entran en efectivo/datáfono de la barra)
  const expectedCollection = netSales - receivables - reservations
  // F01: los gastos desde cuenta de barra ya salen del total bruto de transferencias recibidas (no se suman doble);
  // los gastos en efectivo SÍ se suman al efectivo remanente contado en caja.
  const collected = cashCounted + voucher + transfersTotal + payrollCash + recomprasCash + expensesCash
  const diff = collected - expectedCollection
  const transferBalanceDue = Math.max(0, transfersTotal - payrollAcc - recomprasAcc - expensesAcc)
  const grossProfit = includeCost ? netSales - costSold : null
  const marginPct = includeCost && netSales > 0 ? Math.round((grossProfit / netSales) * 100) : null

  return {
    sheet,
    gross,
    discounts,
    netSales,
    payroll,
    payrollCash,
    payrollAcc,
    expenses,
    expensesCash,
    expensesAcc,
    receivables,
    reservations,
    recomprasCash,
    recomprasAcc,
    transfersTotal,
    voucher,
    cashCounted,
    expectedCollection,
    collected,
    diff,
    transferBalanceDue,
    costSold,
    grossProfit,
    marginPct,
    remittance: c.remittance || { declared: false, confirmed: false, amount: 0 }
  }
}

/* F09: devuelve siempre el turno más reciente ordenado por fecha operativa y hora de cierre/apertura */
export function getLatestShift(shifts, locationId, status = null) {
  const list = (shifts || []).filter(sh => sh.location === locationId && (!status || sh.status === status))
  if (!list.length) return null
  return [...list].sort((a, b) => {
    const da = `${a.date || ''}|${a.closedAt || a.openedAt || ''}`
    const db = `${b.date || ''}|${b.closedAt || b.openedAt || ''}`
    return db.localeCompare(da)
  })[0]
}

/* Consulta stock real en vivo de una barra para un producto */
export function getLiveBarQty(raw, siteId, productId) {
  const openShift = raw.shifts.find(sh => sh.location === siteId && sh.status === 'open')
  if (openShift) {
    const line = openShift.lines[productId]
    if (line && line.final != null) return Math.max(0, Number(line.final))
    if (line && line.initial != null) return Math.max(0, Number(line.initial))
  }
  return Math.max(0, Number(raw.stock?.[siteId]?.[productId]?.qty || 0))
}

/* Devuelve únicamente las otras barras que tienen stock >= qty para atender la solicitud */
export function findEligibleBarsForRequest(raw, requesterSiteId, productId, qty) {
  return SITES
    .map(s => s.id)
    .filter(id => id !== requesterSiteId && getLiveBarQty(raw, id, productId) >= qty)
}

export function getScopedView(role, activeUserId = null) {
  const raw = loadRawState()
  const me = activeUserId
    ? raw.users.find(u => u.id === activeUserId)
    : raw.users.find(u => u.role === role) || raw.users[0]

  const isBar = role === 'bar'
  const allowedLocs = isBar ? me.locations : raw.locations.map(l => l.id)
  const includeCost = role === 'admin' || role === 'accountant' || role === 'owner'

  const products = raw.products.map(p => (isBar ? { ...p, cost: null } : { ...p }))
  const locations = isBar
    ? raw.locations.filter(l => allowedLocs.includes(l.id))
    : raw.locations
  const allBarLocations = raw.locations.filter(l => l.kind === 'bar')
  const sites = isBar
    ? SITES.filter(s => allowedLocs.includes(s.id))
    : SITES
  const shifts = (isBar
    ? raw.shifts.filter(sh => allowedLocs.includes(sh.location))
    : raw.shifts
  ).map(sh => ({
    ...sh,
    summary: computeSummary(raw, sh, includeCost)
  }))
  const moves = isBar
    ? raw.moves.filter(m => allowedLocs.includes(m.location))
    : raw.moves
  const myBarId = isBar ? allowedLocs[0] : null
  const transfers = isBar
    ? raw.transfers.filter(t => {
        if (allowedLocs.includes(t.to) || allowedLocs.includes(t.from)) return true
        if (t.status === 'requested' && myBarId) {
          const inList = !Array.isArray(t.eligibleFrom) || t.eligibleFrom.includes(myBarId)
          return inList && getLiveBarQty(raw, myBarId, t.product) >= Number(t.qty || 1)
        }
        return false
      })
    : raw.transfers
  const deliveries = isBar
    ? (raw.deliveries || []).filter(d => allowedLocs.includes(d.location))
    : (raw.deliveries || [])
  const users = isBar
    ? raw.users.map(({ id, name, role: r, active, locations: locs }) => ({ id, name, role: r, active, locations: locs }))
    : raw.users

  return {
    me,
    role,
    includeCost,
    settings: raw.settings || { alertsEnabled: true, broadcastAlert: null },
    sites,
    categories: CATEGORIES,
    users,
    locations,
    allBarLocations,
    products,
    stock: raw.stock,
    shifts,
    moves,
    transfers,
    deliveries,
    updatedAt: raw.updatedAt
  }
}

export function mutate(fn) {
  const raw = loadRawState()
  fn(raw, { uid, nowIso, todayBogota })
  saveRawState(raw)
  return raw
}

export function exportShiftsCSV(view) {
  const cols = ['Turno ID', 'Fecha', 'Sede', 'Responsable', 'Estado', 'Venta Bruta', 'Descuentos', 'Venta Neta', 'Datáfono', 'Transferencias Recibidas', 'Efectivo', 'Nómina Efectivo', 'Nómina Cuenta', 'Recompras Caja', 'Recompras Cuenta', 'Cartera', 'Diferencia', ...(view.includeCost ? ['Costo Vendido', 'Utilidad Bruta', 'Margen %'] : []), 'Remesa Esperada', 'Remesa Declarada', 'Remesa a Dayana']
  const rows = view.shifts.map(sh => {
    const s = sh.summary
    const locName = view.locations.find(l => l.id === sh.location)?.name || sh.location
    const uName = view.users.find(u => u.id === sh.user)?.name || sh.user
    return [
      sh.id, sh.date, locName, uName, sh.status === 'open' ? 'En curso' : 'Cerrada',
      s.gross, s.discounts, s.netSales, s.voucher, s.transfersTotal, s.cashCounted,
      s.payrollCash, s.payrollAcc, s.recomprasCash, s.recomprasAcc, s.receivables, s.diff,
      ...(view.includeCost ? [s.costSold, s.grossProfit, s.marginPct ?? ''] : []),
      s.transferBalanceDue,
      s.remittance.declared ? s.remittance.amount : 0,
      s.remittance.confirmed ? 'Confirmada' : s.remittance.declared ? 'Por confirmar' : 'Sin enviar'
    ].map(v => `"${String(v ?? '').replaceAll('"', '""')}"`).join(',')
  })
  const csv = '\uFEFF' + [cols.join(','), ...rows].join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `inventario-vueltabajero-${todayBogota()}.csv`
  a.click()
}
