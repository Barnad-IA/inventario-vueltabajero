/* =====================================================================
   Control Rápido de Meseros — Exclusivo El Patiecito Retro (Solo Local)
   - Guardado 100% local en localStorage (no escribe en Supabase)
   - Paso 1: Elegir productos de la noche (Cervezas / Licores / Hidratación)
   - Paso 2: Elegir meseros en turno (+ agregar mesero)
   - Operación rápida: − / + / +N acumulativo, Facturas pagas, Ocultar totales
   ===================================================================== */

import { esc, money as fmtMoney, modal, toast } from './ui.js'

const STORAGE_KEY = 'vb_patiecito_control_meseros_v2'
const DEFAULT_WAITERS = ['MARÍA', 'HAMILTON', 'LUDY']
const DEFAULT_PROD_IDS = ['vb-1', 'vb-2', 'vb-3', 'vb-4', 'vb-5', 'vb-16', 'vb-22', 'vb-34', 'vb-37', 'vb-39']
const uid = () => 'pm-' + Math.random().toString(36).slice(2, 8)

function createInitialState(products) {
  const activeIds = products.filter(p => p.active && DEFAULT_PROD_IDS.includes(p.id)).map(p => p.id)
  return {
    screen: 'setup-products', // 'setup-products' | 'setup-waiters' | 'board'
    activeCat: 'Cervezas',
    hideTotals: false,
    selectedProductIds: activeIds,
    waiterPool: [...DEFAULT_WAITERS],
    waiters: [] // { id, name, qtyByProd: { [prodId]: number }, pagados: [{ id, mesa, amount }] }
  }
}

function loadLocalState(products) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && Array.isArray(parsed.selectedProductIds) && Array.isArray(parsed.waiters)) {
        return parsed
      }
    }
  } catch (_) {}
  return createInitialState(products)
}

function saveLocalState(st) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(st))
}

function unitPriceForPatiecito(p) {
  // En El Patiecito la cerveza unitaria en barra se maneja a $7.500 (Águila Light/Orig) si el catálogo general dice 30000 (x4)
  if ((p.id === 'vb-1' || p.id === 'vb-2') && Number(p.price) === 30000) return 7500
  return Number(p.price || 0)
}

function calcWaiter(st, w, prodMap) {
  let despacho = 0, uds = 0
  for (const pid of st.selectedProductIds) {
    const p = prodMap[pid]
    const q = Number(w.qtyByProd?.[pid] || 0)
    if (p && q > 0) {
      despacho += q * unitPriceForPatiecito(p)
      uds += q
    }
  }
  const pagado = (w.pagados || []).reduce((a, x) => a + Number(x.amount || 0), 0)
  return { despacho, uds, pagado, pendiente: despacho - pagado }
}

export function renderPatiecitoMeserosView(ctx) {
  const { view } = ctx
  const activeProds = view.products.filter(p => p.active)
  const prodMap = Object.fromEntries(activeProds.map(p => [p.id, p]))
  const st = loadLocalState(activeProds)
  const showMoney = n => st.hideTotals ? '••••••' : fmtMoney(n)

  if (st.screen === 'setup-products') {
    const prods = activeProds.filter(p => p.category === st.activeCat)
    const count = st.selectedProductIds.length
    return `
      <div class="stack">
        <div class="between">
          <div>
            <span class="tag info" style="margin-bottom:6px">Herramienta Auxiliar · Solo Guardado Local (Sin BD)</span>
            <h1>Control de Meseros · Paso 1: Productos de hoy</h1>
            <p class="small muted">Haz clic en los productos que vas a vender esta noche (no necesitas poner cantidades).</p>
          </div>
          <div class="row">
            <button type="button" class="btn sm" id="pm-usual-prods">Usar los 10 habituales</button>
            <button type="button" class="btn primary" id="pm-next-waiters" ${count ? '' : 'disabled'}>
              ${st.waiters.length ? `Volver a Planilla (${count} prod.) →` : `Siguiente: Meseros (${count} prod.) →`}
            </button>
          </div>
        </div>

        <div class="bar-pills">
          ${view.categories.map(c => {
            const cCount = activeProds.filter(p => p.category === c && st.selectedProductIds.includes(p.id)).length
            return `<button type="button" class="bar-pill ${st.activeCat === c ? 'active' : ''}" data-pm-cat="${esc(c)}">${esc(c)} (${cCount})</button>`
          }).join('')}
        </div>

        <div class="pm-pick-grid">
          ${prods.map(p => {
            const on = st.selectedProductIds.includes(p.id)
            return `
              <button type="button" class="pm-pick ${on ? 'selected' : ''}" data-pm-toggle-prod="${esc(p.id)}">
                ${p.image ? `<img src="../assets/productos/${esc(String(p.image).replace(/\.png$/i, '.webp'))}" alt="">` : ''}
                <div style="min-width:0">
                  <strong>${esc(p.name)}</strong>
                  <div class="small muted">${fmtMoney(unitPriceForPatiecito(p))}</div>
                </div>
                <span class="pm-chk">✓</span>
              </button>`
          }).join('')}
        </div>
      </div>`
  }

  if (st.screen === 'setup-waiters') {
    const selectedNames = st.waiters.map(w => w.name)
    return `
      <div class="stack">
        <div class="between">
          <div>
            <span class="tag info" style="margin-bottom:6px">Paso 2 de 2 · Equipo de hoy</span>
            <h1>¿Qué meseros trabajan esta noche?</h1>
            <p class="small muted">Toca los nombres para crear sus tablas de control o agrega un mesero nuevo.</p>
          </div>
          <div class="row">
            <button type="button" class="btn ghost" id="pm-back-prods">← Productos</button>
            <button type="button" class="btn primary" id="pm-start-board" ${st.waiters.length ? '' : 'disabled'}>Abrir Planilla (${st.waiters.length}) →</button>
          </div>
        </div>

        <div class="panel stack">
          <div class="row" style="gap:10px;flex-wrap:wrap">
            ${st.waiterPool.map(name => {
              const on = selectedNames.includes(name)
              return `<button type="button" class="pm-w-chip ${on ? 'selected' : ''}" data-pm-toggle-w="${esc(name)}">${on ? '✓ ' : '+ '}${esc(name)}</button>`
            }).join('')}
          </div>
          <form id="pm-new-waiter-form" class="row" style="max-width:440px;gap:8px;flex-wrap:nowrap">
            <input id="pm-new-w-name" placeholder="Agregar otro mesero (ej: CARLOS)..." style="flex:1">
            <button type="submit" class="btn primary sm">+ Agregar</button>
          </form>
        </div>
      </div>`
  }

  // Board screen
  let totDesp = 0, totPag = 0, totUds = 0
  st.waiters.forEach(w => {
    const c = calcWaiter(st, w, prodMap)
    totDesp += c.despacho; totPag += c.pagado; totUds += c.uds
  })
  const totPend = totDesp - totPag
  const selProds = st.selectedProductIds.map(id => prodMap[id]).filter(Boolean)

  return `
    <div class="stack">
      <div class="between">
        <div>
          <span class="tag info" style="margin-bottom:6px">Solo Guardado Local · Auxiliar El Patiecito</span>
          <h1>Control de Meseros</h1>
          <p class="small muted">Suma los pedidos de cada mesero y cruza contra lo facturado en el otro software.</p>
        </div>
        <div class="row" style="gap:8px">
          <button type="button" class="btn sm ${st.hideTotals ? 'primary' : ''}" id="pm-privacy">
            ${st.hideTotals ? '👁 Mostrar totales' : '🙈 Ocultar totales'}
          </button>
          <button type="button" class="btn sm" id="pm-edit-prods">Productos (${selProds.length})</button>
          <button type="button" class="btn sm primary" id="pm-add-waiter">+ Mesero</button>
          <button type="button" class="btn sm" id="pm-summary">Total por producto</button>
          <button type="button" class="btn sm" id="pm-export-excel">📥 Exportar Excel</button>
          <button type="button" class="btn sm danger" id="pm-new-night">↺ Nueva noche</button>
        </div>
      </div>

      <div class="grid3">
        <div class="metric"><span>Total Despachado</span><strong class="money warn">${showMoney(totDesp)}</strong><small>${totUds} unidades entregadas</small></div>
        <div class="metric"><span>Facturas Pagas</span><strong class="money ok">${showMoney(totPag)}</strong><small>Cruce contra facturación</small></div>
        <div class="metric"><span>Pendiente por Facturar</span><strong class="money ${totPend > 0 ? 'bad' : 'ok'}">${showMoney(totPend)}</strong><small>Despachado − Facturas pagas</small></div>
      </div>

      <div class="pm-waiters-grid">
        ${st.waiters.map((w, wi) => {
          const c = calcWaiter(st, w, prodMap)
          return `
            <article class="panel pm-w-card stack">
              <div class="pm-w-head between">
                <strong>${esc(w.name)}</strong>
                <div class="row" style="gap:8px">
                  <span class="small muted">${c.uds} uds</span>
                  <button type="button" class="btn sm ghost" data-pm-del-w="${wi}" title="Quitar mesero" style="color:var(--red);padding:2px 7px">✕</button>
                </div>
              </div>

              <div class="table-wrap">
                <table>
                  <thead><tr><th>Producto</th><th class="right">Cantidad</th><th class="right">Total</th></tr></thead>
                  <tbody>
                    ${selProds.map(p => {
                      const q = Number(w.qtyByProd?.[p.id] || 0)
                      const uPrice = unitPriceForPatiecito(p)
                      const sub = q * uPrice
                      return `<tr>
                        <td>
                          <div class="verify-item-head" style="gap:8px">
                            ${p.image ? `<img class="prod-thumb" style="width:22px;height:30px" src="../assets/productos/${esc(String(p.image).replace(/\.png$/i, '.webp'))}" alt="">` : ''}
                            <div><strong style="font-size:.82rem">${esc(p.name)}</strong><div class="small muted">${fmtMoney(uPrice)}</div></div>
                          </div>
                        </td>
                        <td class="right">
                          <div class="row" style="justify-content:flex-end;gap:4px;flex-wrap:nowrap">
                            <button type="button" class="step-btn" style="width:28px;height:28px" data-pm-step="${wi}|${esc(p.id)}|-1">−</button>
                            <strong style="min-width:26px;text-align:center">${q}</strong>
                            <button type="button" class="step-btn" style="width:28px;height:28px" data-pm-step="${wi}|${esc(p.id)}|1">+</button>
                            <button type="button" class="box-add-btn" style="padding:4px 7px" data-pm-batch="${wi}|${esc(p.id)}" title="Sumar pedido (ej: +8, +10)">+N</button>
                          </div>
                        </td>
                        <td class="right money" style="font-weight:800;color:${sub ? '#fff' : 'var(--muted)'}">${sub ? showMoney(sub) : '—'}</td>
                      </tr>`
                    }).join('')}
                  </tbody>
                </table>
              </div>

              <div class="detail-capsule" style="gap:4px">
                <div class="between small"><span>Despachado</span><strong class="money warn">${showMoney(c.despacho)}</strong></div>
                <div class="between small"><span>Facturado / Pagado</span><strong class="money ok">− ${showMoney(c.pagado)}</strong></div>
                <div class="between" style="padding-top:6px;border-top:1px dashed var(--line)">
                  <strong>Pendiente</strong>
                  <strong class="money ${c.pendiente > 0 ? 'bad' : 'ok'}">${showMoney(c.pendiente)}</strong>
                </div>
              </div>

              <div class="stack" style="gap:6px">
                <div class="between">
                  <span class="eyebrow">Facturas pagas / Mesas (${showMoney(c.pagado)})</span>
                  <button type="button" class="btn sm" data-pm-add-mesa="${wi}">+ Factura</button>
                </div>
                ${(w.pagados || []).length ? w.pagados.map((p, pi) => `
                  <div class="row" style="gap:6px;flex-wrap:nowrap">
                    <input style="flex:1;min-height:34px" placeholder="Ej: Mesa 3" value="${esc(p.mesa)}" data-pm-mesa-lbl="${wi}|${pi}">
                    <input style="width:110px;min-height:34px;text-align:right" type="number" min="0" step="1000" value="${p.amount || 0}" data-pm-mesa-amt="${wi}|${pi}">
                    <button type="button" class="btn sm ghost" style="color:var(--red);padding:4px 8px" data-pm-del-mesa="${wi}|${pi}">✕</button>
                  </div>`).join('') : '<div class="small muted">Registra aquí cada factura paga del otro programa.</div>'}
              </div>
            </article>`
        }).join('')}
      </div>
    </div>`
}

export function bindPatiecitoMeserosEvents(ctx) {
  const { view, rerender } = ctx
  const activeProds = view.products.filter(p => p.active)
  const prodMap = Object.fromEntries(activeProds.map(p => [p.id, p]))
  const st = loadLocalState(activeProds)
  const commit = () => { saveLocalState(st); rerender() }

  if (st.screen === 'setup-products') {
    document.querySelectorAll('[data-pm-cat]').forEach(b => {
      b.onclick = () => { st.activeCat = b.dataset.pmCat; commit() }
    })
    document.querySelectorAll('[data-pm-toggle-prod]').forEach(b => {
      b.onclick = () => {
        const id = b.dataset.pmToggleProd
        const idx = st.selectedProductIds.indexOf(id)
        if (idx >= 0) st.selectedProductIds.splice(idx, 1)
        else st.selectedProductIds.push(id)
        commit()
      }
    })
    const usualBtn = document.getElementById('pm-usual-prods')
    if (usualBtn) usualBtn.onclick = () => {
      st.selectedProductIds = activeProds.filter(p => DEFAULT_PROD_IDS.includes(p.id)).map(p => p.id)
      commit()
    }
    const nextBtn = document.getElementById('pm-next-waiters')
    if (nextBtn) nextBtn.onclick = () => {
      st.screen = st.waiters.length ? 'board' : 'setup-waiters'
      commit()
    }
    return
  }

  if (st.screen === 'setup-waiters') {
    const backBtn = document.getElementById('pm-back-prods')
    if (backBtn) backBtn.onclick = () => { st.screen = 'setup-products'; commit() }
    const startBtn = document.getElementById('pm-start-board')
    if (startBtn) startBtn.onclick = () => { st.screen = 'board'; commit() }
    document.querySelectorAll('[data-pm-toggle-w]').forEach(b => {
      b.onclick = () => {
        const name = b.dataset.pmToggleW
        const idx = st.waiters.findIndex(w => w.name === name)
        if (idx >= 0) st.waiters.splice(idx, 1)
        else st.waiters.push({ id: uid(), name, qtyByProd: {}, pagados: [] })
        commit()
      }
    })
    const form = document.getElementById('pm-new-waiter-form')
    if (form) form.onsubmit = e => {
      e.preventDefault()
      const clean = (document.getElementById('pm-new-w-name')?.value || '').trim().toUpperCase()
      if (!clean) return
      if (!st.waiterPool.includes(clean)) st.waiterPool.push(clean)
      if (!st.waiters.some(w => w.name === clean)) st.waiters.push({ id: uid(), name: clean, qtyByProd: {}, pagados: [] })
      commit()
    }
    return
  }

  // Board events
  const privBtn = document.getElementById('pm-privacy')
  if (privBtn) privBtn.onclick = () => { st.hideTotals = !st.hideTotals; commit() }

  const editPBtn = document.getElementById('pm-edit-prods')
  if (editPBtn) editPBtn.onclick = () => { st.screen = 'setup-products'; commit() }

  const addWBtn = document.getElementById('pm-add-waiter')
  if (addWBtn) addWBtn.onclick = () => {
    const name = prompt('Nombre del mesero o mesera:', '')
    if (!name || !name.trim()) return
    const clean = name.trim().toUpperCase()
    if (!st.waiterPool.includes(clean)) st.waiterPool.push(clean)
    st.waiters.push({ id: uid(), name: clean, qtyByProd: {}, pagados: [] })
    commit()
  }

  const newNightBtn = document.getElementById('pm-new-night')
  if (newNightBtn) newNightBtn.onclick = () => {
    if (!confirm('¿Reiniciar la planilla de meseros para una nueva noche? (No afecta tu inventario oficial)')) return
    saveLocalState(createInitialState(activeProds))
    toast('Planilla de meseros reiniciada para nueva noche')
    rerender()
  }

  const exportBtn = document.getElementById('pm-export-excel')
  if (exportBtn) exportBtn.onclick = () => {
    const q = v => `"${String(v ?? '').replaceAll('"', '""')}"`
    const lines = []
    const fecha = new Date().toISOString().slice(0, 10)
    lines.push(['PLANILLA DE MESEROS - EL PATIECITO RETRO', fecha].map(q).join(','))
    lines.push('')
    lines.push(['RESUMEN POR MESERO'].map(q).join(','))
    lines.push(['Mesero', 'Unidades', 'Total Despachado', 'Facturas Pagas', 'Pendiente'].map(q).join(','))
    st.waiters.forEach(w => {
      const c = calcWaiter(st, w, prodMap)
      lines.push([w.name, c.uds, c.despacho, c.pagado, c.pendiente].map(q).join(','))
    })
    lines.push('')
    lines.push(['DETALLE DE PRODUCTOS POR MESERO'].map(q).join(','))
    lines.push(['Mesero', 'Producto', 'Cantidad', 'Valor Unitario', 'Total'].map(q).join(','))
    st.waiters.forEach(w => {
      st.selectedProductIds.forEach(pid => {
        const p = prodMap[pid]
        const qty = Number(w.qtyByProd?.[pid] || 0)
        if (p && qty > 0) {
          const uPrice = unitPriceForPatiecito(p)
          lines.push([w.name, p.name, qty, uPrice, qty * uPrice].map(q).join(','))
        }
      })
    })
    lines.push('')
    lines.push(['FACTURAS PAGAS / MESAS'].map(q).join(','))
    lines.push(['Mesero', 'Mesa / Factura', 'Valor Pagado'].map(q).join(','))
    st.waiters.forEach(w => {
      ;(w.pagados || []).forEach(pg => {
        lines.push([w.name, pg.mesa, Number(pg.amount || 0)].map(q).join(','))
      })
    })
    lines.push('')
    lines.push(['TOTAL CONSOLIDADO POR PRODUCTO'].map(q).join(','))
    lines.push(['Producto', 'Total Unidades', 'Valor Total'].map(q).join(','))
    st.selectedProductIds.forEach(pid => {
      const p = prodMap[pid]
      const qty = st.waiters.reduce((a, w) => a + Number(w.qtyByProd?.[pid] || 0), 0)
      if (p && qty > 0) {
        lines.push([p.name, qty, qty * unitPriceForPatiecito(p)].map(q).join(','))
      }
    })
    const csv = '\uFEFF' + lines.join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `planilla-meseros-patiecito-${fecha}.csv`
    a.click()
    toast('Archivo Excel (CSV) descargado correctamente')
  }

  const sumBtn = document.getElementById('pm-summary')
  if (sumBtn) sumBtn.onclick = () => {
    const showMoney = n => st.hideTotals ? '••••••' : fmtMoney(n)
    const rows = st.selectedProductIds.map(pid => {
      const p = prodMap[pid]
      const qty = st.waiters.reduce((a, w) => a + Number(w.qtyByProd?.[pid] || 0), 0)
      return { name: p?.name || pid, qty, total: qty * (p ? unitPriceForPatiecito(p) : 0) }
    }).filter(r => r.qty > 0).sort((a, b) => b.qty - a.qty)
    modal('Total Despachado por Producto (Solo Local)', rows.length ? `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Producto</th><th class="right">Total Uds</th><th class="right">Valor</th></tr></thead>
          <tbody>
            ${rows.map(r => `<tr>
              <td><strong>${esc(r.name)}</strong></td>
              <td class="right"><strong class="info">${r.qty}</strong></td>
              <td class="right money"><strong>${showMoney(r.total)}</strong></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>` : '<div class="empty">Aún no se han sumado pedidos esta noche.</div>')
  }

  document.querySelectorAll('[data-pm-del-w]').forEach(b => {
    b.onclick = () => {
      if (!confirm('¿Quitar a este mesero de la planilla?')) return
      st.waiters.splice(+b.dataset.pmDelW, 1)
      if (!st.waiters.length) st.screen = 'setup-waiters'
      commit()
    }
  })

  document.querySelectorAll('[data-pm-step]').forEach(b => {
    b.onclick = () => {
      const [wi, pid, d] = b.dataset.pmStep.split('|')
      const w = st.waiters[+wi]
      w.qtyByProd ??= {}
      w.qtyByProd[pid] = Math.max(0, Number(w.qtyByProd[pid] || 0) + Number(d))
      commit()
    }
  })

  document.querySelectorAll('[data-pm-batch]').forEach(b => {
    b.onclick = () => {
      const [wi, pid] = b.dataset.pmBatch.split('|')
      const w = st.waiters[+wi]
      const p = prodMap[pid]
      const cur = Number(w.qtyByProd?.[pid] || 0)
      const val = prompt(`Sumar pedido de ${p?.name || pid} a ${w.name} (lleva ${cur} uds).\n¿Cuántas pidió ahora? (ej: 8, 10):`, '')
      if (val === null || val.trim() === '') return
      const n = parseInt(val.trim(), 10)
      if (!Number.isFinite(n) || n <= 0) return toast('Ingresa un número entero mayor a 0.', true)
      w.qtyByProd ??= {}
      w.qtyByProd[pid] = cur + n
      commit()
    }
  })

  document.querySelectorAll('[data-pm-add-mesa]').forEach(b => {
    b.onclick = () => {
      const w = st.waiters[+b.dataset.pmAddMesa]
      w.pagados.push({ id: uid(), mesa: `Mesa ${w.pagados.length + 1}`, amount: 0 })
      commit()
    }
  })
  document.querySelectorAll('[data-pm-mesa-lbl]').forEach(el => {
    el.onchange = () => { const [wi, pi] = el.dataset.pmMesaLbl.split('|').map(Number); st.waiters[wi].pagados[pi].mesa = el.value; saveLocalState(st) }
  })
  document.querySelectorAll('[data-pm-mesa-amt]').forEach(el => {
    el.onchange = () => { const [wi, pi] = el.dataset.pmMesaAmt.split('|').map(Number); st.waiters[wi].pagados[pi].amount = Math.max(0, parseInt(el.value, 10) || 0); commit() }
  })
  document.querySelectorAll('[data-pm-del-mesa]').forEach(b => {
    b.onclick = () => { const [wi, pi] = b.dataset.pmDelMesa.split('|').map(Number); st.waiters[wi].pagados.splice(pi, 1); commit() }
  })
}
