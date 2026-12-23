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
    logo: '01_las_delicias_vueltabajero.png',
    thresholdFactor: 1.5
  },
  {
    id: 'el-centro',
    name: 'El Centro',
    concept: 'Vueltabajero Getsemaní',
    address: 'Getsemaní · Calle de la Media Luna',
    color: '#34D399',
    gradient: 'linear-gradient(180deg, #0B2C26 0%, #061614 100%)',
    logo: '02_el_centro_vueltabajero.png',
    thresholdFactor: 1.15
  },
  {
    id: 'mi-hermano-y-yo',
    name: 'Mi Hermano y Yo',
    concept: 'Vallenato',
    address: 'Transversal 54 · Junto a Las Delicias',
    color: '#FF8A1F',
    gradient: 'linear-gradient(180deg, #331B0B 0%, #160C05 100%)',
    logo: '03_mi_hermano_y_yo_blanco.png',
    thresholdFactor: 0.9
  },
  {
    id: 'el-patiecito',
    name: 'El Patiecito Retro',
    concept: 'Retro 80s · 90s',
    address: 'Transversal 54 #30-266 · 1.er piso',
    color: '#E6157E',
    gradient: 'linear-gradient(180deg, #271038 0%, #10071A 100%)',
    logo: '04_el_patiecito_retro.png',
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
  'Cervezas': '01_corona.png',
  'Licores': '29_buchanans_750.png',
  'Hidratación': '34_agua.png'
}

// [id, name, subcat, category, price, cost, min, warn, box, image]
const SEED_PRODUCTS = [
  // CERVEZAS (6) — Águila y Club Colombia en cajas de 30; Corona y Stella en cajas de 24
  ['vb-1',  'Águila Light x4',          'Cervezas',    'Cervezas',    30000,  9500,   6, 16, 30, '02_aguila_light.png'],
  ['vb-2',  'Águila Original x4',       'Cervezas',    'Cervezas',    30000,  9500,   6, 16, 30, '03_aguila_original.png'],
  ['vb-3',  'Club Colombia',            'Cervezas',    'Cervezas',    10000,  3200,  10, 24, 30, '04_club_colombia.png'],
  ['vb-4',  'Corona 355 ml',            'Cervezas',    'Cervezas',    12000,  4500,  10, 24, 24, '01_corona.png'],
  ['vb-5',  'Stella Artois',            'Cervezas',    'Cervezas',    15000,  5000,   6, 16, 24, '05_stella_artois.png'],
  ['vb-6',  'Michelada',                'Cervezas',    'Cervezas',     5000,  2000,   6, 14, 12, '06_michelada.png'],

  // LICORES - RON (8)
  ['vb-7',  'Viejo de Caldas',          'Ron',         'Licores',    220000, 52000,   2,  4, 12, '07_ron_viejo_de_caldas.png'],
  ['vb-8',  'Medellín 5 Años',          'Ron',         'Licores',    220000, 45000,   2,  4, 12, '08_ron_medellin_5.png'],
  ['vb-9',  'Medellín 8 Años',          'Ron',         'Licores',    260000, 62000,   1,  3, 12, '09_ron_medellin_8.png'],
  ['vb-10', 'Medellín 12 Años',         'Ron',         'Licores',    300000, 88000,   1,  3, 12, '10_ron_medellin_12.png'],
  ['vb-11', 'Medellín 19 Años',         'Ron',         'Licores',    600000,185000,   1,  2,  6, '11_ron_medellin_19.png'],
  ['vb-12', 'Caldas 8 Años',            'Ron',         'Licores',    260000, 55000,   1,  3, 12, '12_ron_caldas_8.png'],
  ['vb-13', 'Zacapa Ámbar',             'Ron',         'Licores',    260000, 95000,   1,  2,  6, '13_zacapa_ambar.png'],
  ['vb-14', 'Zacapa 23 Años',           'Ron',         'Licores',    600000,195000,   1,  2,  6, '14_zacapa_23.png'],

  // LICORES - AGUARDIENTE (3)
  ['vb-15', 'Antioqueño Azul',          'Aguardiente', 'Licores',    200000, 42000,   2,  5, 12, '15_aguardiente_antioqueno_azul.png'],
  ['vb-16', 'Antioqueño Verde',         'Aguardiente', 'Licores',    200000, 42000,   2,  5, 12, '16_aguardiente_antioqueno_verde.png'],
  ['vb-17', 'Amarillo de Manzanares',   'Aguardiente', 'Licores',    220000, 46000,   2,  5, 12, '17_aguardiente_amarillo_manzanares.png'],

  // LICORES - TEQUILA (2)
  ['vb-18', 'José Cuervo Tradicional',  'Tequila',     'Licores',    270000, 92000,   1,  3, 12, '18_tequila_jose_cuervo_tradicional.png'],
  ['vb-19', 'Don Julio Reposado',       'Tequila',     'Licores',    650000,185000,   1,  2,  6, '19_tequila_don_julio_reposado.png'],

  // LICORES - VODKA (4)
  ['vb-20', 'Smirnoff Ice',             'Vodka',       'Licores',     20000,  5500,   4, 10, 24, '21_smirnoff_ice.png'],
  ['vb-21', 'Vodka Lulo 700 ml',        'Vodka',       'Licores',    250000, 38000,   1,  3, 12, '22_vodka_lulo.png'],
  ['vb-22', 'Smirnoff Tamarindo',       'Vodka',       'Licores',    250000, 38000,   1,  3, 12, '23_smirnoff_tamarindo.png'],
  ['vb-23', 'Vodka Smirnoff',           'Vodka',       'Licores',    280000, 36000,   1,  3, 12, '20_vodka_smirnoff.png'],

  // LICORES - WHISKY (10)
  ['vb-24', 'Black & White 700 ml',     'Whisky',      'Licores',    200000, 55000,   1,  3, 12, '24_whisky_black_and_white.png'],
  ['vb-25', 'Buchanan’s Deluxe 375 ml', 'Whisky',      'Licores',    240000, 55000,   1,  3, 12, '25_buchanans_deluxe_375.png'],
  ['vb-26', 'Sello Rojo 700 ml',        'Whisky',      'Licores',    240000, 56000,   1,  3, 12, '26_sello_rojo.png'],
  ['vb-27', 'Sello Negro 700 ml',       'Whisky',      'Licores',    340000,120000,   1,  3, 12, '27_sello_negro.png'],
  ['vb-28', 'Old Parr 750 ml',          'Whisky',      'Licores',    340000,110000,   1,  3, 12, '28_old_parr.png'],
  ['vb-29', 'Buchanan’s 750 ml',        'Whisky',      'Licores',    340000,112000,   1,  3, 12, '29_buchanans_750.png'],
  ['vb-30', 'Buchanan’s Master',        'Whisky',      'Licores',    380000,130000,   1,  3, 12, '30_buchanans_master.png'],
  ['vb-31', 'Double Black',             'Whisky',      'Licores',    380000,150000,   1,  2,  6, '31_double_black.png'],
  ['vb-32', 'Buchanan’s Two Souls',     'Whisky',      'Licores',    480000,185000,   1,  2,  6, '32_buchanans_two_souls.png'],
  ['vb-33', 'Buchanan’s 18 Años',       'Whisky',      'Licores',    750000,320000,   1,  2,  6, '33_buchanans_18.png'],

  // HIDRATACIÓN (9 — incluye Soda, Tónica, Ginger, Gatorade, Electrolit, Redbull, Crispeta)
  ['vb-34', 'Agua',                     'Hidratación', 'Hidratación',  7000,  1500,  10, 24, 24, '34_agua.png'],
  ['vb-35', 'Agua Tónica',              'Hidratación', 'Hidratación',  7000,  2500,   6, 14, 24, '35_agua_tonica.png'],
  ['vb-36', 'Gaseosa',                  'Hidratación', 'Hidratación',  7000,  2500,   6, 14, 24, '42_gaseosa.webp'],
  ['vb-37', 'Soda',                     'Hidratación', 'Hidratación',  7000,  2000,   8, 18, 24, '36_soda.png'],
  ['vb-38', 'Ginger',                   'Hidratación', 'Hidratación',  7000,  3000,   6, 14, 24, '37_ginger.png'],
  ['vb-39', 'Gatorade',                 'Hidratación', 'Hidratación', 10000,  3800,   6, 14, 12, '38_gatorade.png'],
  ['vb-40', 'Electrolit / Hidratao',    'Hidratación', 'Hidratación', 15000,  7500,   4, 10, 12, '39_electrolit.png'],
  ['vb-41', 'Redbull',                  'Hidratación', 'Hidratación', 20000,  6500,   6, 14, 24, '40_redbull.png'],
  ['vb-42', 'Crispeta Familiar',        'Snacks',      'Hidratación', 15000,  3000,   4, 10, 12, '41_crispeta.png']
]

function createSeedState() {
  const today = todayBogota()
  const yesterday = addDays(today, -1)

  const users = [
    { id: 'u-jose', name: 'José', login: 'jose', role: 'admin', active: true, locations: [] },
    { id: 'u-dayana', name: 'Dayana Torres', login: 'dayana', role: 'owner', active: true, locations: [] },
    { id: 'u-david', name: 'David', login: 'david', role: 'accountant', active: true, locations: [] },
    { id: 'u-maria', name: 'María', login: 'maria', role: 'bar', active: true, locations: ['las-delicias'] },
    { id: 'u-carlos', name: 'Carlos', login: 'carlos', role: 'bar', active: true, locations: ['el-centro'] },
    { id: 'u-andrea', name: 'Andrea', login: 'andrea', role: 'bar', active: true, locations: ['mi-hermano-y-yo'] },
    { id: 'u-luis', name: 'Luis', login: 'luis', role: 'bar', active: true, locations: ['el-patiecito'] }
  ]

  const locations = [
    ...SITES.map(s => ({ id: s.id, name: `${s.name} · Barra Principal`, site: s.id, kind: 'bar', active: true })),
    ...SITES.map(s => ({ id: `b-${s.id}`, name: `Bodega · ${s.name}`, site: s.id, kind: 'store', active: true })),
    { id: 'deposito', name: 'Depósito compartido', site: '', kind: 'depot', active: true }
  ]

  const products = SEED_PRODUCTS.map(([id, name, subcat, category, price, cost, min, warn, box, image], i) => ({
    id, code: `VB-${String(i + 1).padStart(3, '0')}`, name, size: subcat, subcat, category, price, cost, min, warn, box, image, active: true
  }))

  const stock = {}
  for (const loc of locations) {
    stock[loc.id] = {}
    for (const p of products) {
      const qty = loc.kind === 'depot' ? p.box * 4 : loc.kind === 'store' ? p.box * 1 : 0
      stock[loc.id][p.id] = { qty, at: nowIso() }
    }
  }

  const barMeta = [
    {
      site: 'las-delicias', user: 'u-maria', scale: 1.0,
      discounts: [{ id: uid('ds'), reason: 'Convenio Confenalco 10% (Mesa 14)', authorizedBy: 'Dayana Torres', date: yesterday, time: '00:40', amount: 120000 }],
      payroll: [{ id: uid('py'), beneficiary: 'DJ Kike Morales', role: 'DJ invitado', method: 'Transferencia cuenta barra', paidBy: 'María', date: yesterday, time: '02:30', amount: 120000 }],
      receivables: [
        { id: uid('rc'), debtor: 'Andrés Mendoza (Palco 3)', note: 'Autorizado por José · paga lunes', authorizedBy: 'José', date: yesterday, time: '01:55', amount: 150000 },
        { id: uid('rc'), debtor: 'Cliente habitual barra', note: 'Saldo pendiente cervezas', authorizedBy: 'María', date: yesterday, time: '03:10', amount: 30000 }
      ],
      diffOffset: -91600, remittanceConfirmed: false,
      note: 'Diferencia documental pendiente de revisar ($91.600) · verificar efectivo.'
    },
    {
      site: 'el-centro', user: 'u-carlos', scale: 0.72,
      discounts: [{ id: uid('ds'), reason: 'Cumpleaños Mesa 6 (20% botella)', authorizedBy: 'José', date: yesterday, time: '23:50', amount: 80000 }],
      payroll: [{ id: uid('py'), beneficiary: 'Jhonathan Pérez', role: 'Apoyo barra temporal', method: 'Transferencia cuenta barra', paidBy: 'Carlos', date: yesterday, time: '03:00', amount: 100000 }],
      receivables: [], diffOffset: 0, remittanceConfirmed: true,
      note: 'Cierre cuadrado sin novedad.'
    },
    {
      site: 'mi-hermano-y-yo', user: 'u-andrea', scale: 0.58,
      discounts: [{ id: uid('ds'), reason: 'Cortesía agrupación vallenata', authorizedBy: 'Dayana Torres', date: yesterday, time: '01:15', amount: 60000 }],
      payroll: [{ id: uid('py'), beneficiary: 'Luis Fernando (Acordeón)', role: 'Artista turno', method: 'Transferencia cuenta barra', paidBy: 'Andrea', date: yesterday, time: '02:00', amount: 100000 }],
      receivables: [{ id: uid('rc'), debtor: 'Mesa VIP 2 (Sr. Ricardo)', note: 'Paga transferencia el lunes', authorizedBy: 'Dayana Torres', date: yesterday, time: '02:45', amount: 120000 }],
      diffOffset: 0, remittanceConfirmed: false,
      note: 'Remesa enviada por Nequi a Dayana, pendiente de confirmación bancaria.'
    },
    {
      site: 'el-patiecito', user: 'u-luis', scale: 0.48,
      discounts: [{ id: uid('ds'), reason: 'Premio Karaoke Retro', authorizedBy: 'José', date: yesterday, time: '00:25', amount: 40000 }],
      payroll: [{ id: uid('py'), beneficiary: 'Animador Karaoke', role: 'Animación turno', method: 'Efectivo caja', paidBy: 'Luis', date: yesterday, time: '02:20', amount: 80000 }],
      receivables: [], diffOffset: 0, remittanceConfirmed: true,
      note: 'Jornada de karaoke sin novedad.'
    }
  ]

  // Cantidades realistas base por categoría
  const baseQty = (p, idx) => {
    if (p.category === 'Cervezas') return { init: 36 + (idx % 3) * 14, sold: 24 + (idx % 4) * 7, liveInit: 18 + (idx % 3) * 6, liveSold: 7 + (idx % 4) * 3 }
    if (p.category === 'Hidratación') return { init: 24 + (idx % 3) * 8, sold: 12 + (idx % 3) * 5, liveInit: 14 + (idx % 3) * 4, liveSold: 4 + (idx % 3) * 2 }
    const highEnd = p.price >= 450000
    return highEnd
      ? { init: 3, sold: 1, liveInit: 2, liveSold: idx % 2 }
      : { init: 6 + (idx % 3) * 2, sold: 2 + (idx % 3), liveInit: 4 + (idx % 2) * 2, liveSold: 1 + (idx % 2) }
  }

  const shifts = []
  const moves = []

  for (const bm of barMeta) {
    const closedLines = {}
    let grossClosed = 0
    products.forEach((p, idx) => {
      const b = baseQty(p, idx)
      const initial = Math.max(2, Math.round(b.init * bm.scale))
      const sold = Math.min(initial - 1, Math.max(0, Math.round(b.sold * bm.scale)))
      const final = Math.max(0, initial - sold)
      closedLines[p.id] = { initial, final, price: p.price, cost: p.cost, method: 'physical', at: yesterday + 'T09:15:00Z' }
      grossClosed += sold * p.price
    })

    const discSum = bm.discounts.reduce((a, x) => a + x.amount, 0)
    const paySum = bm.payroll.reduce((a, x) => a + x.amount, 0)
    const recSum = bm.receivables.reduce((a, x) => a + x.amount, 0)
    const expected = grossClosed - discSum - recSum
    const targetCollected = expected + bm.diffOffset
    const voucher = Math.round(targetCollected * 0.58 / 1000) * 1000
    const transfersTotal = Math.round(targetCollected * 0.28 / 1000) * 1000
    const cashCounted = Math.max(0, targetCollected - voucher - transfersTotal - paySum)
    const remitAmt = Math.max(0, transfersTotal - paySum)

    const siteObj = SITES.find(s => s.id === bm.site)
    const refCode = `REM-${yesterday.replaceAll('-', '')}-${bm.site.slice(0, 3).toUpperCase()}`
    shifts.push({
      id: `sh-closed-${bm.site}`,
      location: bm.site,
      date: yesterday,
      user: bm.user,
      status: 'closed',
      openedAt: yesterday + 'T23:00:00Z',
      closedAt: today + 'T08:40:00Z',
      lines: closedLines,
      audits: {}, // Revisión física de José el lunes: { [productId]: { check:'ok'|'diff', actualQty, note, at, by } }
      cash: {
        cashCounted,
        voucher,
        transfers: [
          { id: uid('tr'), time: '23:45', reference: `TRF-${bm.site.slice(0, 3).toUpperCase()}-01`, amount: Math.round(transfersTotal * 0.55) },
          { id: uid('tr'), time: '02:15', reference: `TRF-${bm.site.slice(0, 3).toUpperCase()}-02`, amount: transfersTotal - Math.round(transfersTotal * 0.55) }
        ],
        discounts: bm.discounts,
        payroll: bm.payroll,
        receivables: bm.receivables,
        recompras: [],
        remittance: {
          declared: true,
          amount: remitAmt,
          declaredAt: today + 'T08:35:00Z',
          declaredBy: bm.user,
          reference: refCode,
          proofImage: makeDemoReceiptImage(siteObj?.name || bm.site, remitAmt, refCode),
          confirmed: bm.remittanceConfirmed,
          confirmedAt: bm.remittanceConfirmed ? today + 'T11:20:00Z' : null,
          confirmedBy: bm.remittanceConfirmed ? 'u-dayana' : null
        },
        note: bm.note
      }
    })

    const openLines = {}
    products.forEach((p, idx) => {
      const b = baseQty(p, idx)
      const initial = Math.max(2, Math.round(b.liveInit * bm.scale))
      const sold = Math.min(initial, Math.max(0, Math.round(b.liveSold * bm.scale)))
      const final = Math.max(0, initial - sold)
      openLines[p.id] = { initial, final, price: p.price, cost: p.cost, method: p.category === 'Cervezas' ? 'caps' : 'physical', at: nowIso() }
      stock[bm.site][p.id] = { qty: final, at: nowIso() }
    })

    // Dejar Corona crítica en Las Delicias para que destaque el semáforo rojo
    if (bm.site === 'las-delicias') {
      openLines['vb-4'].final = 3
      stock['las-delicias']['vb-4'].qty = 3
    }

    shifts.push({
      id: `sh-live-${bm.site}`,
      location: bm.site,
      date: today,
      user: bm.user,
      status: 'open',
      initialDelivered: bm.site !== 'el-patiecito', // El Patiecito muestra botón grande "+ Sumar inventario inicial"
      openedAt: today + 'T23:00:00Z',
      closedAt: null,
      lines: openLines,
      audits: {},
      cash: {
        cashCounted: 120000,
        voucher: 1450000,
        transfers: [{ id: uid('tr'), time: '00:40', reference: `LIVE-${bm.site.slice(0, 3).toUpperCase()}-1`, amount: 480000 }],
        discounts: [],
        payroll: [],
        receivables: [],
        recompras: [],
        remittance: { declared: false, amount: 0, declaredAt: null, declaredBy: null, reference: '', proofImage: null, confirmed: false, confirmedAt: null, confirmedBy: null },
        note: ''
      }
    })
  }

  const deliveries = [
    {
      id: 'del-1',
      location: 'las-delicias',
      sentBy: 'u-jose',
      sentAt: nowIso(),
      note: 'Entrega inicial jueves · verificar botellas antes de abrir',
      status: 'pending',
      items: [
        { product: 'vb-4',  qtySent: 48, check: null, qtyReceived: null, note: '' }, // Corona 355 ml
        { product: 'vb-29', qtySent: 10, check: null, qtyReceived: null, note: '' }, // Buchanan's 750 ml
        { product: 'vb-1',  qtySent: 24, check: null, qtyReceived: null, note: '' }, // Águila Light x4
        { product: 'vb-34', qtySent: 24, check: null, qtyReceived: null, note: '' }  // Agua
      ]
    }
  ]

  const transfers = [
    {
      id: 'tr-1',
      product: 'vb-4',
      qty: 12,
      from: 'el-patiecito',
      to: 'las-delicias',
      status: 'transit',
      reason: 'Apoyo rápido de Corona para barra principal',
      sentBy: 'u-luis',
      sentAt: nowIso(),
      receivedBy: null,
      receivedAt: null
    },
    {
      id: 'tr-req-1',
      product: 'vb-10', // Medellín 12 Años
      qty: 2,
      from: null, // Solicitud abierta a las otras barras
      to: 'mi-hermano-y-yo',
      status: 'requested',
      reason: 'Nos quedamos cortos de Medellín 12 Años',
      requestedBy: 'u-andrea',
      requestedAt: nowIso(),
      sentBy: null,
      sentAt: null,
      receivedBy: null,
      receivedAt: null
    },
    {
      id: 'tr-2',
      product: 'vb-1',
      qty: 12,
      from: 'las-delicias',
      to: 'mi-hermano-y-yo',
      status: 'received',
      reason: 'Reposición de Águila Light durante servicio',
      sentBy: 'u-maria',
      sentAt: yesterday + 'T22:15:00Z',
      receivedBy: 'u-andrea',
      receivedAt: yesterday + 'T22:25:00Z'
    }
  ]

  moves.push(
    { id: 'mv-1', location: 'las-delicias', product: 'vb-4', shift: 'sh-live-las-delicias', kind: 'in', qty: 12, at: nowIso(), user: 'u-jose', reason: 'Reposición de bodega' },
    { id: 'mv-2', location: 'mi-hermano-y-yo', product: 'vb-16', shift: 'sh-live-mi-hermano-y-yo', kind: 'damage', qty: 1, at: nowIso(), user: 'u-andrea', reason: 'Botella rota en barra' },
    { id: 'mv-3', location: 'el-patiecito', product: 'vb-20', shift: 'sh-live-el-patiecito', kind: 'gift', qty: 2, at: nowIso(), user: 'u-luis', reason: 'Cortesía ganador karaoke (autoriza Dayana)' }
  )

  return {
    version: 7,
    updatedAt: nowIso(),
    settings: {
      alertsEnabled: true,
      broadcastAlert: null
    },
    users,
    locations,
    products,
    stock,
    shifts,
    moves,
    transfers,
    deliveries
  }
}

export function loadRawState() {
  try {
    const raw = localStorage.getItem(INV_CONFIG.storageKey)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && parsed.version === 7 && parsed.users && parsed.products && parsed.shifts) {
        return parsed
      }
    }
  } catch (_) {}
  const seeded = createSeedState()
  saveRawState(seeded)
  return seeded
}

async function supaRpc(fn, body = {}) {
  const { url, anonKey } = INV_CONFIG.supabase
  if (INV_CONFIG.mode !== 'supabase' || !url || !anonKey) return null
  const token = await getValidAccessToken()
  if (!token) return null
  const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  if (!r.ok) return null
  return r.json().catch(() => null)
}

const PENDING_SYNC_KEY = 'vb_inv_pending_sync'
let syncTimer = null

export function hasPendingOfflineSync() {
  return localStorage.getItem(PENDING_SYNC_KEY) === '1'
}

export function flushPendingSync() {
  if (INV_CONFIG.mode !== 'supabase' || !INV_CONFIG.supabase.url) return Promise.resolve(false)
  if (!hasPendingOfflineSync()) return Promise.resolve(false)
  const local = loadRawState()
  return supaRpc('save_live_state', { p_payload: local }).then(res => {
    if (res !== null) localStorage.removeItem(PENDING_SYNC_KEY)
    return res !== null
  }).catch(() => false)
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { flushPendingSync() })
}

export function syncFromSupabase(onUpdated) {
  if (INV_CONFIG.mode !== 'supabase' || !INV_CONFIG.supabase.url) return Promise.resolve(false)
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve(false)
  // Si hay cambios guardados sin internet, subirlos primero para no perderlos
  const pushFirst = hasPendingOfflineSync() ? flushPendingSync() : Promise.resolve(false)
  return pushFirst.then(() => supaRpc('get_live_state')).then(remote => {
    if (remote && remote.version === 7 && remote.products && remote.shifts) {
      checkBroadcastAlert(remote)
      const local = loadRawState()
      if (!local.updatedAt || remote.updatedAt > local.updatedAt) {
        localStorage.setItem(INV_CONFIG.storageKey, JSON.stringify(remote))
        onUpdated?.()
        return true
      }
    } else if (!remote) {
      // Primera vez en la nube: subir semilla inicial
      supaRpc('save_live_state', { p_payload: loadRawState() }).catch(() => {})
    }
    return false
  }).catch(() => false)
}

export function saveRawState(state) {
  state.updatedAt = nowIso()
  localStorage.setItem(INV_CONFIG.storageKey, JSON.stringify(state))
  if (INV_CONFIG.mode === 'supabase' && INV_CONFIG.supabase.url) {
    localStorage.setItem(PENDING_SYNC_KEY, '1')
    clearTimeout(syncTimer)
    syncTimer = setTimeout(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      supaRpc('save_live_state', { p_payload: state }).then(res => {
        if (res !== null) localStorage.removeItem(PENDING_SYNC_KEY)
      }).catch(() => {})
    }, 250)
  }
}

/* Empalme automático: cierra la jornada actual y abre la siguiente con Inicial = Final */
export function closeShiftAndCarryOver(raw, shiftId) {
  const sh = raw.shifts.find(x => x.id === shiftId)
  if (!sh || sh.status === 'closed') return null
  const closedAt = nowIso()
  sh.status = 'closed'
  sh.closedAt = closedAt

  // Sincronizar stock físico de la sede con el conteo final cerrado
  if (!raw.stock[sh.location]) raw.stock[sh.location] = {}
  const nextLines = {}
  for (const p of raw.products) {
    const prevLine = sh.lines[p.id] || { initial: 0, final: 0, price: p.price, cost: p.cost, method: 'physical' }
    const carryQty = prevLine.final != null ? Math.max(0, Number(prevLine.final)) : Math.max(0, Number(prevLine.initial || 0))
    raw.stock[sh.location][p.id] = { qty: carryQty, at: closedAt }
    nextLines[p.id] = {
      initial: carryQty,
      final: carryQty,
      price: p.price,
      cost: p.cost,
      method: p.category === 'Cervezas' ? 'caps' : 'physical',
      at: closedAt
    }
  }

  // Abrir automáticamente la jornada del día siguiente con Inicial = Final de hoy
  const nextDate = addDays(sh.date, 1)
  const alreadyOpen = raw.shifts.find(x => x.location === sh.location && x.status === 'open')
  if (!alreadyOpen) {
    const nextShift = {
      id: uid(`sh-${sh.location.slice(0, 4)}`),
      location: sh.location,
      date: nextDate,
      user: sh.user,
      status: 'open',
      initialDelivered: false,
      openedAt: closedAt,
      closedAt: null,
      lines: nextLines,
      audits: {},
      cash: {
        cashCounted: 0,
        voucher: 0,
        transfers: [],
        discounts: [],
        payroll: [],
        receivables: [],
        recompras: [],
        remittance: { declared: false, amount: 0, declaredAt: null, declaredBy: null, reference: '', proofImage: null, confirmed: false, confirmedAt: null, confirmedBy: null },
        note: ''
      }
    }
    raw.shifts.push(nextShift)
    return nextShift
  }
  return alreadyOpen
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
    const transferOut = sumKind('transferOut')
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
  const payroll = (c.payroll || []).reduce((a, x) => a + Number(x.amount || 0), 0)
  const receivables = (c.receivables || []).reduce((a, x) => a + Number(x.amount || 0), 0)
  const recomprasCash = (c.recompras || []).filter(x => x.source === 'cash').reduce((a, x) => a + Number(x.amount || 0), 0)
  const recomprasAcc = (c.recompras || []).filter(x => x.source === 'account').reduce((a, x) => a + Number(x.amount || 0), 0)
  const transfersTotal = (c.transfers || []).reduce((a, x) => a + Number(x.amount || 0), 0)
  const voucher = Number(c.voucher || 0)
  const cashCounted = Number(c.cashCounted || 0)

  const netSales = gross - discounts
  const expectedCollection = netSales - receivables
  const collected = cashCounted + voucher + transfersTotal + payroll + recomprasCash + recomprasAcc
  const diff = collected - expectedCollection
  const transferBalanceDue = Math.max(0, transfersTotal - payroll - recomprasAcc)
  const grossProfit = includeCost ? netSales - costSold : null
  const marginPct = includeCost && netSales > 0 ? Math.round((grossProfit / netSales) * 100) : null

  return {
    sheet,
    gross,
    discounts,
    netSales,
    payroll,
    receivables,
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
  const cols = ['Fecha', 'Sede', 'Responsable', 'Estado', 'Venta Bruta', 'Descuentos', 'Venta Neta', 'Datáfono', 'Transferencias', 'Efectivo', 'Nómina', 'Cartera', 'Diferencia', ...(view.includeCost ? ['Costo Vendido', 'Utilidad Bruta', 'Margen %'] : []), 'Remesa Declarada', 'Remesa a Dayana']
  const rows = view.shifts.map(sh => {
    const s = sh.summary
    const locName = view.locations.find(l => l.id === sh.location)?.name || sh.location
    const uName = view.users.find(u => u.id === sh.user)?.name || sh.user
    return [
      sh.date, locName, uName, sh.status === 'open' ? 'En curso' : 'Cerrada',
      s.gross, s.discounts, s.netSales, s.voucher, s.transfersTotal, s.cashCounted,
      s.payroll, s.receivables, s.diff,
      ...(view.includeCost ? [s.costSold, s.grossProfit, s.marginPct ?? ''] : []),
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
