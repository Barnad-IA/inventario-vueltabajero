/* =====================================================================
   Vistas reutilizables por perfil — Inventario Grupo Vueltabajero
   - 3 categorías: Cervezas, Licores, Hidratación
   - Botón (+) en Panel de Admin para entregar inventario inicial a cada sede
   - Verificación con ✓ / ✕ en Mi Barra para confirmar entrega de José
   - Hoja de Cierre (renombrada desde Hoja de Barra)
   - Traslados directos barra -> barra (sin bloqueo de aprobación de Admin)
   - Cápsulas clickeables de detalle en Caja (Nómina, Descuentos, Cartera, Transf.)
   ===================================================================== */

import { esc, fmt, money, dateShort, timeShort, icon, toast, modal, formModal, bottleSvg } from './ui.js'
import { mutate, exportShiftsCSV, CATEGORY_HERO_IMAGE, SITES, closeShiftAndCarryOver, openNewShiftForSite, businessDateBogota, isMadrugadaCutoff, findEligibleBarsForRequest, getLiveBarQty, getLatestShift } from './store.js'
import { uploadProofToStorage, compressImageFile, logout } from './auth.js'
import { haptic, sendCriticalAlert, notificationsStatus, requestAlertsPermission, isStandalone, triggerInstallPWA } from './notifications.js'

const WEEKDAYS_ES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
function weekdayNameEs(dateStr) {
  if (!dateStr) return ''
  const d = new Date(String(dateStr).slice(0, 10) + 'T12:00:00Z')
  return isNaN(d.getTime()) ? '' : WEEKDAYS_ES[d.getUTCDay()]
}

const stockStatus = (val, min, warn) => {
  if (val == null) return 'unknown'
  if (val <= min) return 'low'
  return val <= warn ? 'mid' : 'high'
}

// Validación estricta: rechaza negativos (-10), letras y decimales
function parseStrictQty(rawVal) {
  const s = String(rawVal ?? '').trim()
  if (s === '') return { ok: true, value: 0, empty: true }
  if (!/^\d+$/.test(s)) return { ok: false, value: null, empty: false }
  return { ok: true, value: parseInt(s, 10), empty: false }
}

// UX sin fricción: al tocar cualquier campo numérico que esté en "0", se limpia automáticamente
// + Separador de miles en vivo ($ 2.281.000) debajo de campos de dinero + bloqueo anti doble-toque
const MONEY_FIELD_NAMES = new Set(['cashCounted', 'voucher', 'transfersReceived', 'remitAmount', 'amount', 'newValue', 'unitCost', 'price', 'cost'])
function updateMoneyHint(el) {
  if (!el || el.tagName !== 'INPUT' || !MONEY_FIELD_NAMES.has(el.name)) return
  let hint = el.parentElement?.querySelector('.money-preview-hint')
  const raw = el.value.trim()
  if (!raw || !/^\d+$/.test(raw)) {
    if (hint) hint.remove()
    return
  }
  const num = parseInt(raw, 10)
  if (!hint && el.parentElement) {
    hint = document.createElement('span')
    hint.className = 'money-preview-hint'
    el.insertAdjacentElement('afterend', hint)
  }
  if (hint) hint.textContent = `→ ${money(num)}`
}

if (typeof document !== 'undefined' && !window.__vbAutoZeroBound) {
  window.__vbAutoZeroBound = true
  document.addEventListener('focusin', e => {
    const el = e.target
    if (el && el.tagName === 'INPUT' && el.getAttribute('inputmode') === 'numeric') {
      if (el.value.trim() === '0') {
        el.dataset.wasZero = '1'
        el.value = ''
      }
      updateMoneyHint(el)
    }
  })
  document.addEventListener('input', e => {
    const el = e.target
    if (el && el.tagName === 'INPUT' && MONEY_FIELD_NAMES.has(el.name)) updateMoneyHint(el)
  })
  document.addEventListener('focusout', e => {
    const el = e.target
    if (el && el.dataset?.wasZero === '1') {
      delete el.dataset.wasZero
      if (el.value.trim() === '' && el.hasAttribute('data-final-prod')) {
        el.value = '0'
      }
    }
  })
  // Bloqueo anti doble-toque global en formularios
  document.addEventListener('submit', e => {
    const form = e.target
    if (!form || form.tagName !== 'FORM') return
    const btn = form.querySelector('button[type="submit"]')
    if (!btn || btn.disabled) return
    if (form.dataset.vbSubmitting === '1') {
      e.preventDefault()
      e.stopImmediatePropagation()
      return
    }
    form.dataset.vbSubmitting = '1'
    setTimeout(() => { delete form.dataset.vbSubmitting }, 750)
  }, true)
}

async function readFileAsDataURL(file) {
  const optimized = await compressImageFile(file)
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('No se pudo leer la imagen del comprobante.'))
    reader.readAsDataURL(optimized)
  })
}

function openProofModal(title, proofImage, amount, ref, siteName) {
  modal(title, `
    <div class="stack">
      <div class="between small muted">
        <span>Origen: <strong>Barra ${esc(siteName)}</strong></span>
        <span>Ref: <code>${esc(ref || '—')}</code></span>
        <strong class="money ok">${money(amount)}</strong>
      </div>
      ${proofImage
        ? `<img class="proof-img" src="${esc(proofImage)}" alt="Comprobante de transferencia">`
        : '<div class="empty">No hay imagen de comprobante adjunta todavía.</div>'}
    </div>`)
}

const TRANSFER_LABELS = {
  requested: { txt: 'Solicitado', cls: 'info' },
  transit: { txt: 'En tránsito', cls: 'warn' },
  received: { txt: 'Recibido', cls: 'ok' },
  cancelled: { txt: 'Cancelado / Devuelto', cls: 'bad' }
}

const REMIT_LABEL = rem => {
  if (rem?.confirmed) return { txt: 'Confirmada', cls: 'ok' }
  if (rem?.declared) return { txt: 'Por confirmar', cls: 'warn' }
  return { txt: 'Sin enviar', cls: '' }
}

function productVisual(prod, catIdx, fallbackCat = null) {
  const rawImg = prod?.image || (fallbackCat ? CATEGORY_HERO_IMAGE[fallbackCat] : null)
  if (rawImg) {
    const img = String(rawImg).replace(/\.png$/i, '.webp')
    return `<img class="prod-thumb" src="../assets/productos/${esc(img)}" alt="${esc(prod?.name || fallbackCat || '')}" loading="lazy">`
  }
  return bottleSvg(catIdx)
}

/* =====================================================================
   MODAL 2 PASOS: JOSÉ ENTREGA INVENTARIO INICIAL (+) A UNA SEDE
   Conserva cantidades al saltar entre filtros + pantalla de resumen final
   ===================================================================== */
function openDeliveryModal(view, siteId, rerender) {
  const site = view.sites.find(s => s.id === siteId)
  if (!site) return
  let activeCat = 'Todas'
  let searchQ = ''
  let step = 'edit' // 'edit' | 'confirm'
  const draftRaw = {} // guarda el texto exacto digitado para detectar negativos/letras
  let draftNote = ''

  const DEL_FILTERS = ['Todas', 'Cervezas', 'Licores Nacionales', 'Whisky', 'Licores', 'Hidratación']
  const matchesFilter = (p, cat) => {
    if (cat === 'Todas') return true
    if (cat === 'Licores Nacionales') return p.subcat === 'Ron' || p.subcat === 'Aguardiente'
    if (cat === 'Whisky') return p.subcat === 'Whisky'
    return p.category === cat
  }
  const matchesSearch = (p, q) => {
    if (!q) return true
    const t = q.toLowerCase()
    return p.name.toLowerCase().includes(t) || (p.subcat || '').toLowerCase().includes(t) || p.category.toLowerCase().includes(t)
  }

  const invalidIds = () => Object.keys(draftRaw).filter(id => !parseStrictQty(draftRaw[id]).ok)
  const selectedItems = () => view.products
    .filter(p => p.active)
    .map(p => ({ p, parsed: parseStrictQty(draftRaw[p.id]) }))
    .filter(x => x.parsed.ok && x.parsed.value > 0)
    .map(x => ({ p: x.p, qty: x.parsed.value }))

  const renderEditStep = () => {
    const prods = view.products.filter(p => p.active && matchesFilter(p, activeCat) && matchesSearch(p, searchQ))
    const chosen = selectedItems()
    const totalUds = chosen.reduce((a, x) => a + x.qty, 0)
    return `
      <div class="stack">
        <div class="between">
          <p class="small muted">Marca las cantidades que entregas a <strong style="color:${site.color}">${esc(site.name)}</strong>. Puedes buscar o saltar entre categorías sin perder lo que marcaste.</p>
          <span class="tag ${chosen.length ? 'ok' : ''}" id="del-live-pill">${chosen.length} prod. · ${fmt(totalUds)} uds</span>
        </div>
        <input type="search" id="del-search-input" class="search-input" style="max-width:100%" placeholder="🔎 Buscar producto por nombre (ej: águila, buchanan, old parr, agua)..." value="${esc(searchQ)}">
        <div class="bar-pills">
          ${DEL_FILTERS.map(c => {
            const countInCat = chosen.filter(x => matchesFilter(x.p, c)).length
            return `<button type="button" class="bar-pill ${activeCat === c ? 'active' : ''}" data-del-cat="${esc(c)}">${esc(c)}${countInCat ? ` (${countInCat})` : ''}</button>`
          }).join('')}
        </div>
        <div class="table-wrap" style="max-height:340px;overflow-y:auto">
          <table>
            <thead><tr><th>Producto</th><th class="right">Cantidad</th></tr></thead>
            <tbody>
              ${prods.map(p => {
                const catIdx = view.categories.indexOf(p.category)
                const rawVal = draftRaw[p.id] ?? ''
                const bad = !parseStrictQty(rawVal).ok
                const boxSize = p.box || 30
                const isBeer = p.category === 'Cervezas'
                return `<tr>
                  <td>
                    <div class="verify-item-head">
                      ${productVisual(p, catIdx)}
                      <div style="min-width:0"><strong>${esc(p.name)}</strong><div class="small muted">${esc(p.subcat || p.size)}${isBeer ? ` · Caja ×${boxSize}` : ''}</div></div>
                    </div>
                  </td>
                  <td class="right">
                    <div class="row" style="justify-content:flex-end;gap:6px;flex-wrap:nowrap">
                      ${isBeer ? `<button type="button" class="box-add-btn" data-add-box="${esc(p.id)}" data-box-qty="${boxSize}" title="Sumar 1 caja (${boxSize} uds)">+1 caja (×${boxSize})</button>` : ''}
                      <input type="text" inputmode="numeric" class="inline-num ${bad ? 'input-invalid' : ''}" data-draft-qty="${esc(p.id)}" value="${esc(rawVal)}" placeholder="0">
                    </div>
                  </td>
                </tr>`
              }).join('')}
            </tbody>
          </table>
        </div>
        <label class="field">Nota de entrega (opcional)<input id="del-note-input" value="${esc(draftNote)}" placeholder="Ej: Entrega inicial del jueves"></label>
        <div class="form-actions row">
          <button type="button" class="btn ghost" data-close-del>Cancelar</button>
          <button type="button" class="btn primary" id="btn-del-review">Revisar resumen (${chosen.length}) →</button>
        </div>
      </div>`
  }

  const renderConfirmStep = () => {
    const chosen = selectedItems()
    const totalUds = chosen.reduce((a, x) => a + x.qty, 0)
    return `
      <div class="stack">
        <div class="notice warn">
          <strong>Confirmar envío de inventario</strong><br>
          Estás enviando <strong>${chosen.length} producto(s)</strong> (<strong>${fmt(totalUds)} unidades</strong> en total) hacia <strong style="color:${site.color}">${esc(site.name)}</strong>.
        </div>
        <div class="table-wrap" style="max-height:340px;overflow-y:auto">
          <table>
            <thead><tr><th>Producto</th><th class="right">Cantidad a enviar</th></tr></thead>
            <tbody>
              ${chosen.map(({ p, qty }) => `<tr>
                <td>
                  <div class="verify-item-head">
                    ${productVisual(p, view.categories.indexOf(p.category))}
                    <div><strong>${esc(p.name)}</strong></div>
                  </div>
                </td>
                <td class="right"><strong class="ok">${fmt(qty)} uds</strong></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        ${draftNote ? `<div class="small muted">Nota: <strong>${esc(draftNote)}</strong></div>` : ''}
        <div class="form-actions row">
          <button type="button" class="btn ghost" id="btn-del-back">← Volver a editar</button>
          <button type="button" class="btn primary" id="btn-del-send">${icon('check', 16)} Sí, confirmar y enviar</button>
        </div>
      </div>`
  }

  const mount = () => {
    const title = step === 'edit'
      ? `+ Entregar inventario · ${site.name}`
      : `Confirmar envío · ${site.name}`
    const dlg = modal(title, step === 'edit' ? renderEditStep() : renderConfirmStep(), true)

    if (step === 'edit') {
      dlg.querySelector('[data-close-del]').onclick = () => dlg.close()
      dlg.querySelector('#del-note-input').oninput = e => { draftNote = e.target.value }
      const delSearch = dlg.querySelector('#del-search-input')
      if (delSearch) {
        delSearch.oninput = e => {
          searchQ = e.target.value
          const pos = delSearch.selectionStart
          mount()
          const nextEl = document.getElementById('del-search-input')
          if (nextEl) { nextEl.focus(); try { nextEl.setSelectionRange(pos, pos) } catch {} }
        }
      }
      dlg.querySelectorAll('[data-draft-qty]').forEach(inp => {
        inp.oninput = () => {
          const id = inp.dataset.draftQty
          draftRaw[id] = inp.value
          const parsed = parseStrictQty(inp.value)
          inp.classList.toggle('input-invalid', !parsed.ok)
          const chosen = selectedItems()
          const totalUds = chosen.reduce((a, x) => a + x.qty, 0)
          const pill = dlg.querySelector('#del-live-pill')
          if (pill) {
            pill.textContent = `${chosen.length} prod. · ${fmt(totalUds)} uds`
            pill.className = `tag ${chosen.length ? 'ok' : ''}`
          }
          const btn = dlg.querySelector('#btn-del-review')
          btn.textContent = `Revisar resumen (${chosen.length}) →`
        }
      })
      dlg.querySelectorAll('[data-add-box]').forEach(btn => {
        btn.onclick = () => {
          const id = btn.dataset.addBox
          const add = parseInt(btn.dataset.boxQty, 10) || 30
          const inp = dlg.querySelector(`[data-draft-qty="${id}"]`)
          const cur = parseStrictQty(draftRaw[id])
          const next = (cur.ok ? cur.value : 0) + add
          draftRaw[id] = String(next)
          if (inp) {
            inp.value = String(next)
            inp.classList.remove('input-invalid')
            inp.dispatchEvent(new Event('input'))
          }
        }
      })
      dlg.querySelectorAll('[data-del-cat]').forEach(btn => {
        btn.onclick = () => { activeCat = btn.dataset.delCat; mount() }
      })
      dlg.querySelector('#btn-del-review').onclick = () => {
        const bad = invalidIds()
        if (bad.length) {
          const names = bad.map(id => view.products.find(p => p.id === id)?.name || id).join(', ')
          return toast(`Dato inválido en ${names}: solo se permiten números enteros positivos (sin negativos ni letras).`, true)
        }
        if (!selectedItems().length) return toast('Ingresa al menos una cantidad mayor a 0 para enviar.', true)
        step = 'confirm'
        mount()
      }
    } else {
      dlg.querySelector('#btn-del-back').onclick = () => { step = 'edit'; mount() }
      dlg.querySelector('#btn-del-send').onclick = () => {
        const items = selectedItems().map(({ p, qty }) => ({
          product: p.id, qtySent: qty, check: null, qtyReceived: null, note: ''
        }))
        mutate((raw, { uid, nowIso }) => {
          raw.deliveries ??= []
          raw.deliveries.unshift({
            id: uid('del'),
            location: site.id,
            sentBy: view.me.id,
            sentAt: nowIso(),
            note: draftNote.trim() || 'Entrega de inventario inicial',
            status: 'pending',
            items
          })
          const openSh = raw.shifts.find(sh => sh.location === site.id && sh.status === 'open')
          if (openSh) openSh.initialDelivered = true
        })
        dlg.close()
        toast(`Entrega enviada a ${site.name} (${items.length} productos). Pendiente verificación en barra.`)
        rerender()
      }
    }
  }
  mount()
}

/* =====================================================================
   MODAL RESUMEN: JEFE DE BARRA CONFIRMA INGRESO DE ENTREGA DE JOSÉ
   ===================================================================== */
function openConfirmReceiptModal(view, del, rerender) {
  const site = view.sites.find(s => s.id === del.location)
  const totalUds = del.items.reduce((a, it) => a + Number(it.qtyReceived ?? it.qtySent ?? 0), 0)
  const diffs = del.items.filter(it => it.check === 'diff')

  const dlg = modal(`Confirmar ingreso · ${site?.name || del.location}`, `
    <div class="stack">
      <div class="notice ${diffs.length ? 'warn' : 'ok'}">
        <strong>Estás confirmando el ingreso de inventario a ${esc(site?.name || del.location)}</strong><br>
        Ingresarán <strong>${del.items.length} producto(s)</strong> (<strong>${fmt(totalUds)} unidades</strong> en total).
        ${diffs.length ? `<br><span class="bad">Se reportarán <strong>${diffs.length} diferencia(s)</strong> directamente a José.</span>` : ''}
      </div>
      <div class="table-wrap" style="max-height:340px;overflow-y:auto">
        <table>
          <thead><tr><th>Producto</th><th class="right">José envió</th><th class="right">Ingresa a barra</th><th>Estado</th></tr></thead>
          <tbody>
            ${del.items.map(it => {
              const p = view.products.find(x => x.id === it.product)
              const rec = Number(it.qtyReceived ?? it.qtySent ?? 0)
              const isDiff = it.check === 'diff'
              return `<tr>
                <td>
                  <div class="row" style="gap:10px;flex-wrap:nowrap">
                    ${productVisual(p, view.categories.indexOf(p?.category || 'Licores'))}
                    <div>
                      <strong>${esc(p?.name || it.product)}</strong>
                      ${isDiff && it.note ? `<div class="small bad">Nota: ${esc(it.note)}</div>` : ''}
                    </div>
                  </div>
                </td>
                <td class="right muted">${fmt(it.qtySent)}</td>
                <td class="right"><strong class="${isDiff ? 'warn' : 'ok'}">${fmt(rec)} uds</strong></td>
                <td><span class="tag ${isDiff ? 'bad' : 'ok'}">${isDiff ? '✕ Diferencia' : '✓ Coincide'}</span></td>
              </tr>`
            }).join('')}
          </tbody>
        </table>
      </div>
      <div class="form-actions row">
        <button type="button" class="btn ghost" id="btn-rec-back">← Volver a revisar</button>
        <button type="button" class="btn primary" id="btn-rec-confirm">${icon('check', 16)} Sí, confirmar ingreso</button>
      </div>
    </div>`, true)

  dlg.querySelector('#btn-rec-back').onclick = () => dlg.close()
  dlg.querySelector('#btn-rec-confirm').onclick = () => {
    mutate((raw, { nowIso }) => {
      const target = raw.deliveries.find(d => d.id === del.id)
      if (!target || target.status !== 'pending') return
      const hasDiff = target.items.some(it => it.check === 'diff')
      target.status = hasDiff ? 'discrepancy' : 'verified'
      target.verifiedBy = view.me.id
      target.verifiedAt = nowIso()

      const openShift = raw.shifts.find(sh => sh.location === target.location && sh.status === 'open')
      for (const it of target.items) {
        const qty = Number(it.qtyReceived ?? it.qtySent) || 0
        if (qty > 0) {
          if (raw.stock[target.location]?.[it.product]) {
            raw.stock[target.location][it.product].qty += qty
            raw.stock[target.location][it.product].at = nowIso()
          }
          if (openShift) {
            openShift.initialDelivered = true
            openShift.initialAcceptedAt = openShift.initialAcceptedAt || nowIso()
            const prod = raw.products.find(p => p.id === it.product)
            if (!openShift.lines[it.product]) {
              openShift.lines[it.product] = {
                initial: 0, final: 0,
                price: prod?.price || 0, cost: prod?.cost || 0,
                method: 'physical',
                at: nowIso()
              }
            }
            // Suma directamente al Inventario Inicial y al stock Actual (sin duplicar movimiento 'in')
            openShift.lines[it.product].initial = Number(openShift.lines[it.product].initial || 0) + qty
            openShift.lines[it.product].final = Number(openShift.lines[it.product].final ?? 0) + qty
            openShift.lines[it.product].at = nowIso()
          }
        }
      }
    })
    dlg.close()
    toast('Ingreso confirmado y sumado al Inventario Inicial de tu barra')
    rerender()
  }
}

/* =====================================================================
   BLOQUE: VERIFICACIÓN DE ENTREGA DE JOSÉ EN MI BARRA (✓ / ✕)
   ===================================================================== */
function renderPendingDeliveriesBanner(view) {
  const pending = (view.deliveries || []).filter(d => d.status === 'pending')
  if (!pending.length) return ''

  const isBar = view.role === 'bar'
  if (!isBar) {
    // Para Admin/Propietaria mostrar resumen de entregas pendientes o con novedad
    const withIssues = (view.deliveries || []).filter(d => d.status === 'discrepancy')
    return `
      ${pending.length ? `<div class="notice warn"><strong>${pending.length} entrega(s) de inventario inicial</strong> esperando verificación ✓/✕ en barra.</div>` : ''}
      ${withIssues.length ? `<div class="notice bad"><strong>Atención:</strong> Hay ${withIssues.length} entrega(s) con diferencia reportada por el jefe de barra. Revisa en Traslados / Entregas.</div>` : ''}`
  }

  return pending.map(del => {
    const markedCount = del.items.filter(it => it.check === 'ok' || it.check === 'diff').length
    const allMarked = markedCount === del.items.length
    return `
      <section class="panel verify-card stack">
        <div class="between" style="flex-wrap:wrap;gap:10px">
          <div>
            <span class="tag warn">Inventario inicial por verificar (${markedCount}/${del.items.length})</span>
            <h2 style="margin-top:6px">Tienes una entrega nueva de José</h2>
          </div>
          ${!allMarked ? `<button type="button" class="btn sm ok-btn" data-del-check-all="${esc(del.id)}">${icon('check', 15)} Todo coincide (marcar todos)</button>` : ''}
        </div>
          <p class="small muted">${esc(del.note)} · Enviado ${timeShort(del.sentAt)}</p>
        </div>

        <div class="stack" style="gap:10px">
          ${del.items.map((it, idx) => {
            const p = view.products.find(x => x.id === it.product)
            const catIdx = view.categories.indexOf(p?.category || 'Licores')
            const rowCls = it.check === 'ok' ? 'ok-state' : it.check === 'diff' ? 'bad-state' : ''
            return `
              <div class="verify-row ${rowCls}">
                <div class="verify-item-head">
                  ${productVisual(p, catIdx)}
                  <div style="min-width:0">
                    <strong>${esc(p?.name || it.product)}</strong>
                    <div class="small muted">José envió: <strong style="color:#fff">${fmt(it.qtySent)} uds</strong> ${p?.size ? `· ${esc(p.size)}` : ''}</div>
                    ${it.check === 'diff' ? `<div class="small bad">Reportado: <strong>${fmt(it.qtyReceived)} uds</strong> ${it.note ? `· "${esc(it.note)}"` : ''}</div>` : ''}
                  </div>
                </div>
                <div class="row" style="gap:8px">
                  <button type="button" class="chk-btn yes ${it.check === 'ok' ? 'active' : ''}" title="Coincide exactamente" data-del-check="${esc(del.id)}|${idx}|ok">✓</button>
                  <button type="button" class="chk-btn no ${it.check === 'diff' ? 'active' : ''}" title="No coincide · reportar cantidad real" data-del-check="${esc(del.id)}|${idx}|diff">✕</button>
                </div>
              </div>`
          }).join('')}
        </div>

        <div class="stack" style="gap:8px;padding-top:6px;border-top:1px solid var(--line)">
          ${!allMarked ? `<div class="small muted">Marca <strong>✓</strong> (coincide) o <strong>✕</strong> (diferencia) en cada producto (${markedCount}/${del.items.length}) para habilitar el botón.</div>` : ''}
          <button type="button" class="btn primary" style="width:100%;min-height:46px" data-confirm-delivery="${esc(del.id)}" ${allMarked ? '' : 'disabled'}>
            ${icon('check', 17)} Confirmar recepción (${markedCount}/${del.items.length})
          </button>
        </div>
      </section>`
  }).join('')
}

function openQuickMoveModal(view, locationId, shiftId, presetKind, rerender, locked = true) {
  const kindLabels = {
    buy: 'Recompra',
    damage: 'Daño',
    gift: 'Cortesía',
    in: 'Entrada adicional (E.A.)'
  }
  const activeProds = view.products.filter(p => p.active)
  const myShift = view.shifts.find(sh => sh.id === shiftId)
  const sortedProds = [...activeProds].sort((a, b) => a.name.localeCompare(b.name, 'es'))
  let rows = [{ product: '', qty: '' }]
  let currentKind = presetKind || 'buy'

  const renderKindExtras = k => {
    if (k === 'damage') {
      const hasLiquor = rows.some(r => activeProds.find(p => p.id === r.product)?.category === 'Licores')
      return `
        ${hasLiquor ? `
          <div class="notice warn full small">
            <strong>Daño en Licor = Cuenta por Cobrar:</strong> incluiste al menos un licor; se asignará una cuenta por cobrar a la persona responsable para que la barra no salga descuadrada.
          </div>
          <label class="field full">¿Quién responde por pagar el licor dañado? (obligatorio)
            <input name="debtor" placeholder="Ej: Nombre del mesero o cliente responsable" required>
          </label>` : `
          <div class="notice full small">El daño de cerveza/hidratación se descuenta del inventario sin cobrarse como venta.</div>`}
        <label class="field full">📸 Foto del daño (opcional · cámara o galería)
          <input name="proof" type="file" accept="image/*">
        </label>`
    }
    if (k === 'buy') {
      return `
        <label class="field">Costo unitario de recompra (COP)
          <input name="unitCost" type="text" inputmode="numeric" placeholder="Ej: 45000" required>
        </label>
        <label class="field">Pagado desde
          <select name="source">
            <option value="cash">Efectivo de caja</option>
            <option value="account">Cuenta de barra</option>
          </select>
        </label>
        <div class="notice full small">La recompra suma al inventario con <strong>costo independiente</strong> (no altera el costo estándar del catálogo) y se refleja automáticamente en el cuadre de caja.</div>`
    }
    if (k === 'gift') {
      return `
        <label class="field full">¿Para quién / quién autorizó? (opcional)
          <input name="giftAuthBy" id="gift-auth-input" placeholder="Ej: Dayana Torres / Mesa VIP / Premio karaoke">
        </label>`
    }
    if (k === 'in') {
      return `
        <label class="field full">¿Quién entregó / nota? (opcional)
          <input name="deliveredBy" placeholder="Opcional · Ej: José / Bodega / Dayana">
        </label>`
    }
    return ''
  }

  const buildBody = () => {
    const kindField = locked
      ? `<input type="hidden" name="kind" value="${esc(currentKind)}">`
      : `<label class="field full">Tipo de novedad
          <select name="kind" id="qm-kind-select" required>
            ${locationId === 'el-centro' ? `<option value="buy" ${currentKind === 'buy' ? 'selected' : ''}>Recompra</option>` : ''}
            <option value="damage" ${currentKind === 'damage' ? 'selected' : ''}>Daño</option>
            <option value="gift" ${currentKind === 'gift' ? 'selected' : ''}>Cortesía</option>
            <option value="in" ${currentKind === 'in' ? 'selected' : ''}>Entrada desde Bodega</option>
          </select>
        </label>`
    const reasonRequired = currentKind !== 'damage' && currentKind !== 'in' && currentKind !== 'gift'
    const showAvail = currentKind === 'damage' || currentKind === 'gift'
    return `
      <form id="quick-move-form" class="stack">
        <div class="grid2">
          ${kindField}
          <div class="full stack" style="gap:8px">
            <div class="between">
              <span class="small" style="font-weight:750">Productos (${rows.length})</span>
              <button type="button" class="btn sm" id="btn-qm-add-row">${icon('plus', 14)} Otro producto</button>
            </div>
            ${rows.map((r, idx) => `
              <div class="row" style="gap:8px;flex-wrap:nowrap;align-items:center">
                <select data-qm-prod="${idx}" style="flex:1;min-width:0" required>
                  <option value="" ${!r.product ? 'selected' : ''} disabled>— Selecciona un producto —</option>
                  ${sortedProds.map(p => {
                    const av = myShift?.lines[p.id]?.final ?? view.stock[locationId]?.[p.id]?.qty ?? 0
                    return `<option value="${esc(p.id)}" ${p.id === r.product ? 'selected' : ''}>${esc(p.name)}${showAvail ? ` · Disp: ${fmt(av)}` : ''} (${esc(p.category)})</option>`
                  }).join('')}
                </select>
                <input type="text" inputmode="numeric" data-qm-qty="${idx}" value="${esc(r.qty)}" placeholder="Cant." style="width:76px;text-align:center" required>
                ${rows.length > 1 ? `<button type="button" class="btn sm ghost" data-qm-del="${idx}" style="color:var(--red);padding:4px 8px" title="Quitar fila">✕</button>` : ''}
              </div>`).join('')}
          </div>
          ${renderKindExtras(currentKind)}
          <label class="field full">Comentario / motivo ${reasonRequired ? '' : '(opcional)'}
            <input name="reason" placeholder="${currentKind === 'damage' ? 'Opcional · Ej: Botellas partidas en servicio' : 'Opcional · Ej: Mesa VIP / evento'}" ${reasonRequired ? 'required' : ''}>
          </label>
        </div>
        <div class="form-actions row">
          <button type="button" class="btn ghost" data-cancel-qm>Cancelar</button>
          <button type="submit" class="btn primary">Registrar (${rows.length})</button>
        </div>
      </form>`
  }

  const mountQm = () => {
    const dlg = modal(`Registrar ${kindLabels[currentKind] || 'novedad'}`, buildBody(), rows.length > 1)
    dlg.querySelector('[data-cancel-qm]').onclick = () => dlg.close()
    const kindSel = dlg.querySelector('#qm-kind-select')
    if (kindSel) kindSel.onchange = e => { currentKind = e.target.value; mountQm() }

    dlg.querySelectorAll('[data-qm-prod]').forEach(sel => {
      sel.onchange = e => {
        const idx = +sel.dataset.qmProd
        const prevCat = activeProds.find(p => p.id === rows[idx].product)?.category
        rows[idx].product = e.target.value
        const nextCat = activeProds.find(p => p.id === rows[idx].product)?.category
        if (currentKind === 'damage' && (prevCat === 'Licores' || nextCat === 'Licores')) mountQm()
      }
    })
    dlg.querySelectorAll('[data-qm-qty]').forEach(inp => {
      inp.oninput = e => { rows[+inp.dataset.qmQty].qty = e.target.value }
    })
    dlg.querySelectorAll('[data-qm-del]').forEach(btn => {
      btn.onclick = () => { rows.splice(+btn.dataset.qmDel, 1); mountQm() }
    })
    const addRowBtn = dlg.querySelector('#btn-qm-add-row')
    if (addRowBtn) addRowBtn.onclick = () => {
      rows.push({ product: '', qty: '' })
      mountQm()
    }

    const sameBtn = dlg.querySelector('#btn-same-person')
    if (sameBtn) {
      sameBtn.onclick = () => {
        const authEl = dlg.querySelector('#gift-auth-input')
        const pickEl = dlg.querySelector('#gift-picked-input')
        if (authEl && pickEl) {
          if (authEl.value.trim()) pickEl.value = authEl.value.trim()
          else if (pickEl.value.trim()) authEl.value = pickEl.value.trim()
          else toast('Escribe primero el nombre de quien autoriza.', true)
        }
      }
    }
    dlg.querySelector('#quick-move-form').onsubmit = async e => {
      e.preventDefault()
      const form = e.currentTarget
      const fd = new FormData(form)
      const kind = locked ? presetKind : String(fd.get('kind'))

      // Validar y consolidar todas las filas
      const merged = new Map()
      for (const r of rows) {
        if (!r.product) return toast('Selecciona el producto en todas las filas.', true)
        const parsed = parseStrictQty(r.qty)
        if (!parsed.ok || parsed.value < 1) return toast('Todas las cantidades deben ser enteros mayores a 0.', true)
        merged.set(r.product, (merged.get(r.product) || 0) + parsed.value)
      }
      const items = [...merged.entries()].map(([prodId, qty]) => ({ prodId, qty, prod: activeProds.find(p => p.id === prodId) }))
      const anyLiquorDamage = kind === 'damage' && items.some(it => it.prod?.category === 'Licores')
      const debtor = anyLiquorDamage ? String(fd.get('debtor') || '').trim() : ''
      if (anyLiquorDamage && !debtor) {
        return toast('Para daño de licor debes indicar quién responde por pagar la botella (cuenta por cobrar).', true)
      }

      let deliveredBy = null
      let authorizedBy = null
      let pickedUpBy = null
      if (kind === 'in') {
        deliveredBy = String(fd.get('deliveredBy') || '').trim() || 'Bodega'
        authorizedBy = String(fd.get('authorizedBy') || '').trim() || null
      }
      if (kind === 'gift') {
        authorizedBy = String(fd.get('giftAuthBy') || '').trim() || 'En turno'
        pickedUpBy = String(fd.get('giftPickedBy') || '').trim() || null
      }
      const rawReason = String(fd.get('reason') || '').trim()

      let proofUrl = null
      if (kind === 'damage') {
        const file = form.proof?.files?.[0]
        if (file) {
          const btn = form.querySelector('[type=submit]')
          if (btn) { btn.disabled = true; btn.textContent = 'Subiendo foto…' }
          const remoteUrl = await uploadProofToStorage(file, locationId).catch(() => null)
          proofUrl = remoteUrl || await readFileAsDataURL(file).catch(() => null)
        }
      }

      let unitCost = null
      let source = 'cash'
      if (kind === 'buy') {
        const pCost = parseStrictQty(fd.get('unitCost'))
        if (!pCost.ok || pCost.value <= 0) return toast('Ingresa un costo unitario válido de recompra (mayor a 0).', true)
        unitCost = pCost.value
        source = String(fd.get('source') || 'cash')
      }

      let alertInfo = null
      let stockErr = ''
      mutate((raw, { uid, nowIso }) => {
        if (kind === 'damage' || kind === 'gift') {
          for (const it of items) {
            const avail = getLiveBarQty(raw, locationId, it.prodId)
            if (it.qty > avail) {
              stockErr = `Solo tienes ${fmt(avail)} uds disponibles de ${it.prod?.name || it.prodId}. No puedes registrar ${fmt(it.qty)} uds.`
              return
            }
          }
        }
        const sh = raw.shifts.find(x => x.id === shiftId)
        for (const it of items) {
          const isLiqDmg = kind === 'damage' && it.prod?.category === 'Licores'
          const reason = kind === 'in'
            ? `Bodega · Entregó: ${deliveredBy} · Autorizó: ${authorizedBy}${rawReason ? ` · ${rawReason}` : ''}`
            : kind === 'gift'
              ? `Autorizó: ${authorizedBy} · Retiró: ${pickedUpBy}${rawReason ? ` · ${rawReason}` : ''}`
              : isLiqDmg
                ? `Daño licor → Cuenta por cobrar a ${debtor}${rawReason ? ` · ${rawReason}` : ''}`
                : rawReason || (kind === 'damage' ? 'Daño reportado en barra' : 'Novedad en turno')
          const totalCost = unitCost != null ? unitCost * it.qty : null
          const st = raw.stock[locationId]?.[it.prodId]
          const p = raw.products.find(x => x.id === it.prodId)

          if (isLiqDmg) {
            if (st && p) {
              st.qty = Math.max(0, st.qty - it.qty)
              st.at = nowIso()
              if (sh?.lines[it.prodId]?.final != null) {
                sh.lines[it.prodId].final = Math.max(0, sh.lines[it.prodId].final - it.qty)
              }
              if (sh) {
                sh.cash.receivables ??= []
                sh.cash.receivables.unshift({
                  id: uid('rc'),
                  debtor,
                  note: `Daño licor: ${p.name} × ${it.qty} ud(s)${rawReason ? ` · ${rawReason}` : ''}`,
                  authorizedBy: view.me.name,
                  date: sh.date,
                  time: timeShort(nowIso()),
                  amount: Number(sh.lines[it.prodId]?.price ?? p.price ?? 0) * it.qty,
                  proofImage: proofUrl
                })
              }
              if (st.qty <= p.min) {
                const site = SITES.find(s => s.id === locationId)
                alertInfo = { site: site?.name || locationId, product: p.name, qty: st.qty, min: p.min }
              }
            }
            continue
          }

          raw.moves.unshift({
            id: uid('mv'),
            location: locationId,
            product: it.prodId,
            shift: shiftId,
            kind,
            qty: it.qty,
            unitCost,
            totalCost,
            deliveredBy,
            authorizedBy,
            pickedUpBy,
            proofImage: proofUrl,
            at: nowIso(),
            user: view.me.id,
            reason
          })
          if (kind === 'damage' || kind === 'gift') {
            if (st && p) {
              st.qty = Math.max(0, st.qty - it.qty)
              st.at = nowIso()
              if (sh?.lines[it.prodId]?.final != null) {
                sh.lines[it.prodId].final = Math.max(0, sh.lines[it.prodId].final - it.qty)
              }
              if (st.qty <= p.min) {
                const site = SITES.find(s => s.id === locationId)
                alertInfo = { site: site?.name || locationId, product: p.name, qty: st.qty, min: p.min }
              }
            }
          } else if (kind === 'buy' || kind === 'in') {
            if (st) { st.qty = Math.max(0, st.qty + it.qty); st.at = nowIso() }
            if (sh?.lines[it.prodId]?.final != null) {
              sh.lines[it.prodId].final = Math.max(0, sh.lines[it.prodId].final + it.qty)
            }
            if (kind === 'buy' && sh && totalCost) {
              sh.cash.recompras ??= []
              sh.cash.recompras.push({
                id: uid('rec'),
                product: it.prodId,
                productName: p?.name || it.prodId,
                qty: it.qty,
                unitCost,
                amount: totalCost,
                source,
                reason,
                at: nowIso(),
                by: view.me.name
              })
            }
          }
        }
      })
      if (stockErr) return toast(stockErr, true)
      dlg.close()
      haptic(30)
      const totalUds = items.reduce((a, x) => a + x.qty, 0)
      toast(`${kindLabels[kind] || 'Novedad'} registrada (${items.length} prod. · ${fmt(totalUds)} uds)`)
      if (alertInfo) {
        sendCriticalAlert({
          title: `⚠️ Stock crítico · ${alertInfo.site}`,
          body: `${alertInfo.product} bajó a ${alertInfo.qty} uds (mínimo ${alertInfo.min}).`,
          tag: `vb-crit-${alertInfo.product}`
        })
      }
      rerender()
    }
  }
  mountQm()
}

function openInternalCreditModal(view, site, shift, rerender) {
  const activeProds = view.products.filter(p => p.active)
  const sortedProds = [...activeProds].sort((a, b) => a.name.localeCompare(b.name, 'es'))
  let rows = [{ product: '', qty: '' }]
  const draft = { creditType: 'payroll_deduction', debtor: '', authorizedBy: '', note: '' }

  const mountCr = () => {
    const dlg = modal(`Cuentas por cobrar · ${site.name}`, `
      <form id="credit-form" class="stack">
        <div class="notice info small">
          <strong>Control interno (no descuadra la barra):</strong> descuenta los productos del inventario y crea <strong>Cuentas por Cobrar inmutables</strong> con hora y responsable para que Contabilidad las descuente en nómina o las cobre.
        </div>
        <div class="grid2">
          <div class="full stack" style="gap:8px">
            <div class="between">
              <span class="small" style="font-weight:750">Productos (${rows.length})</span>
              <button type="button" class="btn sm" id="btn-cr-add-row">${icon('plus', 14)} Otro producto</button>
            </div>
            ${rows.map((r, idx) => `
              <div class="row" style="gap:8px;flex-wrap:nowrap;align-items:center">
                <select data-cr-prod="${idx}" style="flex:1;min-width:0" required>
                  <option value="" ${!r.product ? 'selected' : ''} disabled>— Selecciona un producto —</option>
                  ${sortedProds.map(p => {
                    const avail = shift.lines[p.id]?.final ?? view.stock[site.id]?.[p.id]?.qty ?? 0
                    return `<option value="${esc(p.id)}" ${p.id === r.product ? 'selected' : ''}>${esc(p.name)} · Disp: ${fmt(avail)} (${money(p.price)})</option>`
                  }).join('')}
                </select>
                <input type="text" inputmode="numeric" data-cr-qty="${idx}" value="${esc(r.qty)}" placeholder="Cant." style="width:76px;text-align:center" required>
                ${rows.length > 1 ? `<button type="button" class="btn sm ghost" data-cr-del="${idx}" style="color:var(--red);padding:4px 8px">✕</button>` : ''}
              </div>`).join('')}
          </div>
          <label class="field">Tipo de cuenta
            <select name="creditType" id="cr-type" required>
              <option value="payroll_deduction" ${draft.creditType === 'payroll_deduction' ? 'selected' : ''}>Personal / Nómina (Descuento nómina)</option>
              <option value="client_credit" ${draft.creditType === 'client_credit' ? 'selected' : ''}>Cliente / Mesa autorizada</option>
            </select>
          </label>
          <label class="field">Nombre del responsable
            <input name="debtor" id="cr-debtor" value="${esc(draft.debtor)}" placeholder="Ej: David (Contador) / José / Mesa 4" required>
          </label>
          <label class="field">¿Quién autoriza? (opcional)
            <input name="authorizedBy" id="cr-auth" value="${esc(draft.authorizedBy)}" placeholder="Opcional · Ej: Dayana Torres">
          </label>
          <label class="field">Observación (opcional)
            <input name="note" id="cr-note" value="${esc(draft.note)}" placeholder="Opcional · Ej: Consumo en turno">
          </label>
        </div>
        <div class="between panel" id="cr-live-total" style="padding:10px 14px;background:rgba(56,189,248,.08);border-color:rgba(56,189,248,.35)">
          <span class="small">Total a cargar a cartera</span>
          <strong class="money info" id="cr-live-total-val">$0 (0 uds)</strong>
        </div>
        <div class="form-actions row">
          <button type="button" class="btn ghost" data-cancel-credit>Cancelar</button>
          <button type="submit" class="btn primary">${icon('check', 16)} Registrar (${rows.length})</button>
        </div>
      </form>`, true)

    const updateCrLiveTotal = () => {
      let sum = 0
      let uds = 0
      for (const r of rows) {
        const p = activeProds.find(x => x.id === r.product)
        const q = parseStrictQty(r.qty)
        if (p && q.ok && q.value > 0) {
          sum += (shift.lines[p.id]?.price ?? p.price ?? 0) * q.value
          uds += q.value
        }
      }
      const el = dlg.querySelector('#cr-live-total-val')
      if (el) el.textContent = `${money(sum)} (${fmt(uds)} uds)`
    }
    updateCrLiveTotal()

    const syncDraft = () => {
      draft.creditType = dlg.querySelector('#cr-type')?.value || draft.creditType
      draft.debtor = dlg.querySelector('#cr-debtor')?.value || ''
      draft.authorizedBy = dlg.querySelector('#cr-auth')?.value || ''
      draft.note = dlg.querySelector('#cr-note')?.value || ''
    }
    dlg.querySelector('[data-cancel-credit]').onclick = () => dlg.close()
    dlg.querySelectorAll('[data-cr-prod]').forEach(sel => { sel.onchange = e => { rows[+sel.dataset.crProd].product = e.target.value; updateCrLiveTotal() } })
    dlg.querySelectorAll('[data-cr-qty]').forEach(inp => { inp.oninput = e => { rows[+inp.dataset.crQty].qty = e.target.value; updateCrLiveTotal() } })
    dlg.querySelectorAll('[data-cr-del]').forEach(btn => { btn.onclick = () => { syncDraft(); rows.splice(+btn.dataset.crDel, 1); mountCr() } })
    dlg.querySelector('#btn-cr-add-row').onclick = () => {
      syncDraft()
      rows.push({ product: '', qty: '' })
      mountCr()
    }

    dlg.querySelector('#credit-form').onsubmit = e => {
      e.preventDefault()
      syncDraft()
      const merged = new Map()
      for (const r of rows) {
        if (!r.product) return toast('Selecciona el producto en todas las filas.', true)
        const parsed = parseStrictQty(r.qty)
        if (!parsed.ok || parsed.value < 1) return toast('Todas las cantidades deben ser enteros mayores a 0.', true)
        merged.set(r.product, (merged.get(r.product) || 0) + parsed.value)
      }
      const items = [...merged.entries()].map(([prodId, qty]) => ({ prodId, qty, prod: activeProds.find(p => p.id === prodId) }))
      const debtor = draft.debtor.trim()
      const authorizedBy = draft.authorizedBy.trim() || 'En turno'
      const extraNote = draft.note.trim()
      if (!debtor) return toast('Debes indicar a nombre de quién queda la cuenta por cobrar.', true)

      let stockErr = ''
      let totalAmt = 0
      mutate((raw, { uid, nowIso }) => {
        for (const it of items) {
          const avail = getLiveBarQty(raw, site.id, it.prodId)
          if (it.qty > avail) {
            stockErr = `Solo tienes ${fmt(avail)} uds disponibles de ${it.prod?.name || it.prodId}. No puedes registrar ${fmt(it.qty)} uds.`
            return
          }
        }
        const sh = raw.shifts.find(x => x.id === shift.id)
        if (!sh) return
        const ts = nowIso()
        sh.cash.receivables ??= []
        for (const it of items) {
          const p = raw.products.find(x => x.id === it.prodId)
          if (!p) continue
          const linePrice = Number(sh.lines[it.prodId]?.price ?? p.price ?? 0)
          const amt = linePrice * it.qty
          totalAmt += amt
          if (raw.stock[site.id]?.[it.prodId]) {
            raw.stock[site.id][it.prodId].qty = Math.max(0, raw.stock[site.id][it.prodId].qty - it.qty)
            raw.stock[site.id][it.prodId].at = ts
          }
          if (sh.lines[it.prodId]?.final != null) {
            sh.lines[it.prodId].final = Math.max(0, sh.lines[it.prodId].final - it.qty)
            sh.lines[it.prodId].at = ts
          }
          sh.cash.receivables.unshift({
            id: uid('rc'),
            creditType: draft.creditType,
            debtor,
            product: it.prodId,
            productName: p.name,
            qty: it.qty,
            unitPrice: linePrice,
            note: `${draft.creditType === 'payroll_deduction' ? 'Consumo nómina' : 'Crédito cliente'}: ${p.name} × ${it.qty} ud(s)${extraNote ? ` · ${extraNote}` : ''}`,
            authorizedBy,
            registeredBy: view.me.name,
            date: sh.date,
            time: timeShort(ts),
            at: ts,
            amount: amt
          })
        }
      })
      if (stockErr) return toast(stockErr, true)
      dlg.close()
      haptic(30)
      toast(`Cuenta por cobrar registrada a ${debtor} (${items.length} prod. = ${money(totalAmt)})`)
      rerender()
    }
  }
  mountCr()
}

function openVisualEntradaModal(view, site, shift, rerender) {
  const mySiteId = site.id
  const otherSites = view.allBarLocations
    .filter(l => l.id !== mySiteId)
    .map(l => SITES.find(x => x.id === l.id) || { id: l.id, name: l.name, color: '#38bdf8', logo: '' })

  const dlg = modal(`Entrada de mercancía · ${site.name}`, `
    <div class="stack">
      <div class="notice small">¿De dónde ingresa el producto a <strong>${esc(site.name)}</strong>? Elige <strong>Bodega</strong> para ingreso directo o una de las otras 3 discotecas para pedir traslado.</div>
      <div class="dest-logo-grid cols-4">
        <button type="button" class="dest-logo-btn selected" style="--dest-color:#ffd31a" id="btn-in-bodega">
          <div style="font-size:2rem;line-height:46px">🏭</div>
          <span>Bodega / Proveedor</span>
        </button>
        ${otherSites.map(s => `
          <button type="button" class="dest-logo-btn" style="--dest-color:${s.color}" data-in-site="${esc(s.id)}">
            ${s.logo ? `<img src="../assets/logos/${esc(s.logo)}" alt="${esc(s.name)}">` : ''}
            <span>Pedir a ${esc(s.name)}</span>
          </button>`).join('')}
      </div>
    </div>`, true)

  dlg.querySelector('#btn-in-bodega').onclick = () => {
    dlg.close()
    openQuickMoveModal(view, site.id, shift.id, 'in', rerender, true)
  }
  dlg.querySelectorAll('[data-in-site]').forEach(btn => {
    btn.onclick = () => {
      dlg.close()
      openRequestTransferModal(view, rerender)
    }
  })
}

function openSendTransferModal(view, rerender) {
  const mySiteId = view.me.locations[0]
  const mySite = view.sites.find(s => s.id === mySiteId) || { id: mySiteId, name: mySiteId }
  const otherSites = view.allBarLocations
    .filter(l => l.id !== mySiteId)
    .map(l => SITES.find(x => x.id === l.id) || { id: l.id, name: l.name, color: '#38bdf8', logo: '' })

  const myOpen = view.shifts.find(sh => sh.location === mySiteId && sh.status === 'open')
  const sortedProds = [...view.products.filter(p => p.active)].sort((a, b) => a.name.localeCompare(b.name, 'es'))

  let chosenDest = ''
  let rows = [{ product: '', qty: '' }]
  let reasonDraft = ''

  const mountSend = () => {
    const dlg = modal(`Salida de mercancía desde ${mySite.name}`, `
      <form id="visual-tr-form" class="stack">
        <div class="small muted">Origen automático: <strong style="color:${mySite.color || '#fff'}">Barra ${esc(mySite.name)}</strong></div>
        <div class="stack" style="gap:8px">
          <span class="small" style="font-weight:700">¿A qué discoteca vas a enviar?</span>
          <div class="dest-logo-grid">
            ${otherSites.map(s => `
              <button type="button" class="dest-logo-btn ${s.id === chosenDest ? 'selected' : ''}" style="--dest-color:${s.color}" data-dest-site="${esc(s.id)}">
                ${s.logo ? `<img src="../assets/logos/${esc(s.logo)}" alt="${esc(s.name)}">` : ''}
                <span>${esc(s.name)}</span>
              </button>`).join('')}
          </div>
        </div>
        <div class="stack" style="gap:8px">
          <div class="between">
            <span class="small" style="font-weight:750">Productos a enviar (${rows.length})</span>
            <button type="button" class="btn sm" id="btn-tr-add-row">${icon('plus', 14)} Otro producto</button>
          </div>
          ${rows.map((r, idx) => `
            <div class="row" style="gap:8px;flex-wrap:nowrap;align-items:center">
              <select data-tr-prod="${idx}" style="flex:1;min-width:0" required>
                <option value="" ${!r.product ? 'selected' : ''} disabled>— Selecciona un producto —</option>
                ${sortedProds.map(p => {
                  const avail = myOpen?.lines[p.id]?.final ?? view.stock[mySiteId]?.[p.id]?.qty ?? 0
                  return `<option value="${esc(p.id)}" ${p.id === r.product ? 'selected' : ''}>${esc(p.name)} · Disp: ${fmt(avail)} uds (${esc(p.category)})</option>`
                }).join('')}
              </select>
              <input type="text" inputmode="numeric" data-tr-qty="${idx}" value="${esc(r.qty)}" placeholder="Cant." style="width:76px;text-align:center" required>
              ${rows.length > 1 ? `<button type="button" class="btn sm ghost" data-tr-del="${idx}" style="color:var(--red);padding:4px 8px">✕</button>` : ''}
            </div>`).join('')}
        </div>
        <label class="field">Motivo (opcional)<input id="tr-reason-in" value="${esc(reasonDraft)}" placeholder="Opcional · Ej: Apoyo en servicio"></label>
        <div class="form-actions row">
          <button type="button" class="btn ghost" data-cancel-vtr>Cancelar</button>
          <button type="submit" class="btn primary">${icon('check', 16)} Enviar salida (${rows.length})</button>
        </div>
      </form>`, true)

    dlg.querySelector('[data-cancel-vtr]').onclick = () => dlg.close()
    dlg.querySelector('#tr-reason-in').oninput = e => { reasonDraft = e.target.value }
    dlg.querySelectorAll('[data-dest-site]').forEach(btn => {
      btn.onclick = () => {
        chosenDest = btn.dataset.destSite
        dlg.querySelectorAll('[data-dest-site]').forEach(b => b.classList.toggle('selected', b.dataset.destSite === chosenDest))
      }
    })
    dlg.querySelectorAll('[data-tr-prod]').forEach(sel => { sel.onchange = e => { rows[+sel.dataset.trProd].product = e.target.value } })
    dlg.querySelectorAll('[data-tr-qty]').forEach(inp => { inp.oninput = e => { rows[+inp.dataset.trQty].qty = e.target.value } })
    dlg.querySelectorAll('[data-tr-del]').forEach(btn => { btn.onclick = () => { rows.splice(+btn.dataset.trDel, 1); mountSend() } })
    dlg.querySelector('#btn-tr-add-row').onclick = () => {
      rows.push({ product: '', qty: '' })
      mountSend()
    }

    dlg.querySelector('#visual-tr-form').onsubmit = e => {
      e.preventDefault()
      if (!chosenDest) return toast('Selecciona la discoteca de destino.', true)
      const merged = new Map()
      for (const r of rows) {
        if (!r.product) return toast('Selecciona el producto en todas las filas.', true)
        const parsed = parseStrictQty(r.qty)
        if (!parsed.ok || parsed.value < 1) return toast('Ingresa cantidades válidas (enteros mayores a 0).', true)
        merged.set(r.product, (merged.get(r.product) || 0) + parsed.value)
      }
      const items = [...merged.entries()].map(([prodId, qty]) => ({ prodId, qty, prod: view.products.find(x => x.id === prodId) }))
      for (const it of items) {
        const myAvail = myOpen?.lines[it.prodId]?.final ?? view.stock[mySiteId]?.[it.prodId]?.qty ?? 0
        if (it.qty > myAvail) {
          return toast(`Solo tienes ${fmt(myAvail)} uds disponibles de ${it.prod?.name || it.prodId}. No puedes enviar ${fmt(it.qty)} uds.`, true)
        }
      }
      const destObj = otherSites.find(s => s.id === chosenDest)
      const reason = reasonDraft.trim() || 'Traslado entre barras'
      const totalUds = items.reduce((a, x) => a + x.qty, 0)

      let stockErr = ''
      mutate((raw, { uid, nowIso }) => {
        // N02: re-validar stock en vivo de TODOS los productos antes de registrar cualquiera
        for (const it of items) {
          const liveAvail = getLiveBarQty(raw, mySiteId, it.prodId)
          if (it.qty > liveAvail) {
            stockErr = `Stock actualizado: solo tienes ${fmt(liveAvail)} uds disponibles de ${it.prod?.name || it.prodId}. No puedes enviar ${fmt(it.qty)} uds.`
            return
          }
        }
        const originShift = raw.shifts.find(sh => sh.location === mySiteId && sh.status === 'open')
        const ts = nowIso()
        for (const it of items) {
          const trId = uid('tr')
          raw.transfers.unshift({
            id: trId,
            product: it.prodId,
            qty: it.qty,
            from: mySiteId,
            to: chosenDest,
            status: 'transit',
            reason,
            sentBy: view.me.id,
            sentAt: ts,
            receivedBy: null,
            receivedAt: null
          })
          if (originShift) {
            raw.moves.unshift({
              id: uid('mv'),
              location: mySiteId,
              product: it.prodId,
              shift: originShift.id,
              kind: 'transferOut',
              qty: it.qty,
              at: ts,
              user: view.me.id,
              reason: `Traslado enviado a ${chosenDest} (${trId})`
            })
            if (originShift.lines[it.prodId]?.final != null) {
              originShift.lines[it.prodId].final = Math.max(0, originShift.lines[it.prodId].final - it.qty)
            }
          }
          if (raw.stock[mySiteId]?.[it.prodId]) {
            raw.stock[mySiteId][it.prodId].qty = Math.max(0, raw.stock[mySiteId][it.prodId].qty - it.qty)
            raw.stock[mySiteId][it.prodId].at = ts
          }
        }
      })
      if (stockErr) return toast(stockErr, true)
      dlg.close()
      toast(`Salida enviada (${items.length} prod. · ${fmt(totalUds)} uds) hacia ${destObj?.name || chosenDest}.`)
      rerender()
    }
  }
  mountSend()
}

function openRequestTransferModal(view, rerender) {
  const mySiteId = view.me.locations[0]
  const mySite = view.sites.find(s => s.id === mySiteId) || { id: mySiteId, name: mySiteId }
  const alphaProds = [...view.products.filter(p => p.active)].sort((a, b) => a.name.localeCompare(b.name, 'es'))
  formModal(`Pedir producto para ${mySite.name}`, `
    <div class="notice full">El sistema consultará automáticamente el stock de las otras barras y <strong>avisará únicamente a las que sí tengan disponibilidad</strong>.</div>
    <label class="field full">¿Qué producto necesitas?
      <select name="product" required>
        <option value="" selected disabled>— Selecciona un producto —</option>
        ${alphaProds.map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.category)})</option>`).join('')}
      </select>
    </label>
    <label class="field">Cantidad que pides (uds)<input name="qty" type="text" inputmode="numeric" placeholder="Cant." required></label>
    <label class="field">Motivo (opcional)<input name="reason" placeholder="Opcional · Ej: Nos quedamos sin stock"></label>
  `, data => {
    const parsed = parseStrictQty(data.qty)
    if (!parsed.ok || parsed.value < 1) throw new Error('Ingresa una cantidad válida (número entero mayor a 0).')
    let notifiedNames = []
    let blockedMsg = ''
    mutate((raw, { uid, nowIso }) => {
      const eligible = findEligibleBarsForRequest(raw, mySiteId, data.product, parsed.value)
      if (!eligible.length) {
        const prodName = raw.products.find(p => p.id === data.product)?.name || data.product
        blockedMsg = `Ninguna otra barra tiene stock suficiente de ${prodName} (×${parsed.value} uds) en este momento.`
        return
      }
      notifiedNames = eligible.map(id => SITES.find(s => s.id === id)?.name || id)
      raw.transfers.unshift({
        id: uid('tr'),
        product: data.product,
        qty: parsed.value,
        from: null,
        to: mySiteId,
        eligibleFrom: eligible,
        status: 'requested',
        reason: (data.reason || '').trim() || 'Solicitud de apoyo a otras barras',
        requestedBy: view.me.id,
        requestedAt: nowIso(),
        sentBy: null,
        sentAt: null,
        receivedBy: null,
        receivedAt: null
      })
    })
    if (blockedMsg) throw new Error(blockedMsg)
    toast(`Solicitud enviada solo a las barras con stock: ${notifiedNames.join(', ')}`)
    rerender()
  }, 'Consultar stock y pedir')
}

function openTransferActionChooser(view, rerender) {
  const dlg = modal('Traslado de mercancía', `
    <div class="stack">
      <p class="small muted">¿Qué vas a hacer en este traslado?</p>
      <div class="grid2">
        <button type="button" class="btn primary" id="tr-act-send" style="min-height:76px;flex-direction:column;gap:4px">
          <span>Enviar a otra barra →</span>
          <small style="font-weight:600;opacity:.85">Elige la discoteca destino</small>
        </button>
        <button type="button" class="btn ok-btn" id="tr-act-req" style="min-height:76px;flex-direction:column;gap:4px">
          <span>Pedir / Recibir producto</span>
          <small style="font-weight:600;opacity:.85">Avisar a las otras barras</small>
        </button>
      </div>
    </div>`)
  dlg.querySelector('#tr-act-send').onclick = () => { dlg.close(); openSendTransferModal(view, rerender) }
  dlg.querySelector('#tr-act-req').onclick = () => { dlg.close(); openRequestTransferModal(view, rerender) }
}

function fulfillTransferRequest(view, trId, rerender) {
  const mySiteId = view.me.locations[0]
  const mySite = SITES.find(s => s.id === mySiteId)
  const tr = view.transfers.find(x => x.id === trId)
  if (!tr || tr.status !== 'requested') return
  const destSite = SITES.find(s => s.id === tr.to)
  const prod = view.products.find(p => p.id === tr.product)

  const dlg = modal('Confirmar envío a otra barra', `
    <div class="stack">
      <div class="notice warn">
        <strong>¿Confirmas que vas a enviar este producto?</strong><br>
        Enviarás <strong>${esc(prod?.name || tr.product)} × ${fmt(tr.qty)} uds</strong> desde <strong style="color:${mySite?.color || '#fff'}">${esc(mySite?.name || mySiteId)}</strong> hacia <strong style="color:${destSite?.color || '#fff'}">${esc(destSite?.name || tr.to)}</strong>.
      </div>
      <div class="verify-row">
        <div class="row" style="gap:12px">
          ${productVisual(prod, view.categories.indexOf(prod?.category || 'Licores'))}
          <div>
            <strong>${esc(prod?.name || tr.product)} × ${fmt(tr.qty)} uds</strong>
            <div class="small muted">Se descontará de tu inventario al confirmar.</div>
          </div>
        </div>
      </div>
      <div class="form-actions row">
        <button type="button" class="btn ghost" id="btn-fulfill-no">Cancelar</button>
        <button type="button" class="btn primary" id="btn-fulfill-yes">${icon('check', 16)} Sí, enviar ahora</button>
      </div>
    </div>`)
  dlg.querySelector('#btn-fulfill-no').onclick = () => dlg.close()
  dlg.querySelector('#btn-fulfill-yes').onclick = () => {
    let stockErr = ''
    mutate((raw, { uid, nowIso }) => {
      const target = raw.transfers.find(x => x.id === trId)
      if (!target || target.status !== 'requested') return
      const avail = getLiveBarQty(raw, mySiteId, target.product)
      if (avail < target.qty) {
        stockErr = `Solo tienes ${fmt(avail)} uds disponibles; no alcanza para enviar ${fmt(target.qty)} uds.`
        return
      }
      target.from = mySiteId
      target.status = 'transit'
      target.sentBy = view.me.id
      target.sentAt = nowIso()
      const originShift = raw.shifts.find(sh => sh.location === mySiteId && sh.status === 'open')
      if (originShift) {
        raw.moves.unshift({
          id: uid('mv'),
          location: mySiteId,
          product: target.product,
          shift: originShift.id,
          kind: 'transferOut',
          qty: target.qty,
          at: nowIso(),
          user: view.me.id,
          reason: `Traslado enviado a ${target.to} (${target.id})`
        })
        if (originShift.lines[target.product]?.final != null) {
          originShift.lines[target.product].final = Math.max(0, originShift.lines[target.product].final - target.qty)
        }
      }
      if (raw.stock[mySiteId]?.[target.product]) {
        raw.stock[mySiteId][target.product].qty = Math.max(0, raw.stock[mySiteId][target.product].qty - target.qty)
        raw.stock[mySiteId][target.product].at = nowIso()
      }
    })
    dlg.close()
    if (stockErr) return toast(stockErr, true)
    toast(`Enviado a ${destSite?.name || tr.to}. La barra solicitante ya puede confirmar cuando le llegue.`)
    rerender()
  }
}

function confirmReceiveTransfer(view, trId, rerender) {
  const tr = view.transfers.find(x => x.id === trId)
  if (!tr || tr.status !== 'transit') return
  const fromSite = SITES.find(s => s.id === tr.from)
  const toSite = SITES.find(s => s.id === tr.to)
  const prod = view.products.find(p => p.id === tr.product)

  const dlg = modal('Confirmar llegada de traslado', `
    <div class="stack">
      <div class="notice ok">
        <strong>¿Confirmas que ya te llegó este traslado?</strong><br>
        Ingresarán <strong>${esc(prod?.name || tr.product)} × ${fmt(tr.qty)} uds</strong> enviados desde <strong style="color:${fromSite?.color || '#fff'}">${esc(fromSite?.name || tr.from)}</strong> a tu barra (<strong>${esc(toSite?.name || tr.to)}</strong>).
      </div>
      <div class="verify-row">
        <div class="row" style="gap:12px">
          ${productVisual(prod, view.categories.indexOf(prod?.category || 'Cervezas'))}
          <div>
            <strong>${esc(prod?.name || tr.product)} × ${fmt(tr.qty)} uds</strong>
            <div class="small muted">Al confirmar se sumará automáticamente a tu stock.</div>
          </div>
        </div>
      </div>
      <div class="form-actions row">
        <button type="button" class="btn ghost" id="btn-recv-no">Cancelar</button>
        <button type="button" class="btn ok-btn" id="btn-recv-yes">${icon('check', 16)} Sí, confirmar que llegó</button>
      </div>
    </div>`)
  dlg.querySelector('#btn-recv-no').onclick = () => dlg.close()
  dlg.querySelector('#btn-recv-yes').onclick = () => {
    let recvErr = ''
    mutate((raw, { uid, nowIso }) => {
      const target = raw.transfers.find(x => x.id === trId)
      if (!target || target.status !== 'transit') return
      const openSh = raw.shifts.find(sh => sh.location === target.to && sh.status === 'open')
      if (!openSh) {
        recvErr = 'No hay una jornada abierta en esta barra para recibir el traslado.'
        return
      }
      target.status = 'received'
      target.receivedBy = view.me.id
      target.receivedAt = nowIso()
      raw.moves.unshift({
        id: uid('mv'),
        location: target.to,
        product: target.product,
        shift: openSh.id,
        kind: 'transferIn',
        qty: target.qty,
        at: nowIso(),
        user: view.me.id,
        reason: `Traslado recibido de ${target.from} (${target.id})`
      })
      if (openSh.lines[target.product]?.final != null) openSh.lines[target.product].final += target.qty
      // F08: actualizar también raw.stock en destino para mantener valoración contable exacta
      raw.stock[target.to] ??= {}
      raw.stock[target.to][target.product] ??= { qty: 0, at: nowIso() }
      raw.stock[target.to][target.product].qty = Math.max(0, Number(raw.stock[target.to][target.product].qty || 0)) + target.qty
      raw.stock[target.to][target.product].at = nowIso()
    })
    dlg.close()
    if (recvErr) return toast(recvErr, true)
    toast('Traslado confirmado y sumado al inventario de tu barra')
    rerender()
  }
}

function cancelOutgoingTransfer(view, trId, rerender) {
  const tr = view.transfers.find(x => x.id === trId)
  if (!tr || tr.status !== 'transit') return toast('Este traslado ya no está en camino.', true)
  if (!view.me.locations.includes(tr.from)) return toast('Solo la barra que envió puede cancelar este traslado.', true)
  const prod = view.products.find(x => x.id === tr.product)
  const toSite = SITES.find(s => s.id === tr.to)

  const dlg = modal('↩ Regresó / Cancelar envío', `
    <form class="stack" id="form-cancel-tr">
      <div class="notice warn">
        ¿Confirmas que este producto <strong>regresó a tu barra</strong> y nunca fue recibido por <strong>${esc(toSite?.name || tr.to)}</strong>?
      </div>
      <div class="panel" style="padding:12px">
        <div class="verify-item-head">
          ${productVisual(prod, view.categories.indexOf(prod?.category || 'Licores'))}
          <div>
            <strong>${esc(prod?.name || tr.product)} × ${fmt(tr.qty)} uds</strong>
            <div class="small muted">Había salido hacia: <strong style="color:${toSite?.color || '#fff'}">${esc(toSite?.name || tr.to)}</strong></div>
          </div>
        </div>
      </div>
      <label class="field">Motivo de la devolución / cancelación (obligatorio)
        <input name="cancelReason" required placeholder="Ej: No lo necesitaron, volvió a la barra">
      </label>
      <div class="small muted">El traslado <strong>no se borra</strong>: quedará registrado como <em>Cancelado / Devuelto</em> con tu nombre, hora y motivo para trazabilidad de José y David, y las <strong>${fmt(tr.qty)} uds</strong> volverán automáticamente a tu disponible.</div>
      <div class="modal-actions">
        <button type="button" class="btn ghost" id="btn-cancel-tr-no">Volver</button>
        <button type="submit" class="btn primary">↩ Confirmar devolución a mi barra</button>
      </div>
    </form>`)

  dlg.querySelector('#btn-cancel-tr-no').onclick = () => dlg.close()
  dlg.querySelector('#form-cancel-tr').onsubmit = e => {
    e.preventDefault()
    const reason = String(new FormData(e.target).get('cancelReason') || '').trim()
    if (!reason) return toast('Escribe el motivo por el cual regresó el producto.', true)
    let conflict = false
    mutate((raw, { uid, nowIso }) => {
      const target = raw.transfers.find(x => x.id === trId)
      if (!target || target.status !== 'transit') {
        conflict = true
        return
      }
      const ts = nowIso()
      target.status = 'cancelled'
      target.cancelledBy = view.me.id
      target.cancelledAt = ts
      target.cancelReason = reason
      const fromShift = raw.shifts.find(s => s.location === target.from && s.status === 'open') || raw.shifts.find(s => s.location === target.from)
      if (fromShift) {
        if (!fromShift.lines[target.product]) {
          const p = raw.products.find(x => x.id === target.product)
          fromShift.lines[target.product] = { initial: 0, final: null, price: p?.price || 0, cost: p?.cost || 0, method: 'physical' }
        }
        if (fromShift.lines[target.product].final != null) {
          fromShift.lines[target.product].final += target.qty
        }
        raw.moves.unshift({
          id: uid('mv'),
          shift: fromShift.id,
          location: target.from,
          product: target.product,
          kind: 'transferReturn',
          qty: target.qty,
          note: `Devolución / envío cancelado hacia ${toSite?.name || target.to}: ${reason}`,
          user: view.me.id,
          at: ts
        })
      }
      raw.stock[target.from] ??= {}
      raw.stock[target.from][target.product] ??= { qty: 0, at: ts }
      raw.stock[target.from][target.product].qty = Math.max(0, Number(raw.stock[target.from][target.product].qty || 0)) + target.qty
      raw.stock[target.from][target.product].at = ts
    })
    dlg.close()
    if (conflict) {
      toast('La sede destino ya confirmó que llegó. Pídele que te haga una Salida de regreso.', true)
    } else {
      toast(`Envío cancelado. ${fmt(tr.qty)} uds de ${prod?.name || 'producto'} regresaron a tu stock disponible.`)
    }
    rerender()
  }
}

function renderIncomingTransfersBanner(view) {
  if (view.role !== 'bar') return ''
  const mySiteId = view.me.locations[0]
  const incoming = view.transfers.filter(t => t.status === 'transit' && t.to === mySiteId)
  const outgoing = view.transfers.filter(t => t.status === 'transit' && t.from === mySiteId)
  const openRequests = view.transfers.filter(t => t.status === 'requested' && t.to !== mySiteId)
  if (!incoming.length && !outgoing.length && !openRequests.length) return ''

  let html = ''
  if (incoming.length) {
    html += `
      <section class="panel incoming-transfer-card stack">
        <div class="between">
          <div>
            <span class="tag info">Traslado entrante por confirmar</span>
            <h2 style="margin-top:6px">Te enviaron mercancía desde otra sede</h2>
          </div>
          <span class="tag info">${incoming.length} en camino</span>
        </div>
        <div class="stack" style="gap:10px">
          ${incoming.map(t => {
            const p = view.products.find(x => x.id === t.product)
            const fromSite = SITES.find(s => s.id === t.from)
            return `
              <div class="verify-row">
                <div class="verify-item-head">
                  ${productVisual(p, view.categories.indexOf(p?.category || 'Cervezas'))}
                  <div style="min-width:0">
                    <strong>${esc(p?.name || t.product)} × ${fmt(t.qty)} uds</strong>
                    <div class="small muted">Desde: <strong style="color:${fromSite?.color || '#fff'}">${esc(fromSite?.name || t.from)}</strong> · ${esc(t.reason)}</div>
                  </div>
                </div>
                <button type="button" class="btn sm ok-btn" data-accept-incoming="${esc(t.id)}">${icon('check', 14)} Confirmar que llegó</button>
              </div>`
          }).join('')}
        </div>
      </section>`
  }

  if (openRequests.length) {
    html += `
      <section class="panel verify-card stack">
        <div class="between">
          <div>
            <span class="tag warn">Solicitud de otra barra</span>
            <h2 style="margin-top:6px">Otra discoteca está pidiendo producto</h2>
          </div>
          <span class="tag warn">${openRequests.length} solicitud(es)</span>
        </div>
        <div class="stack" style="gap:10px">
          ${openRequests.map(t => {
            const p = view.products.find(x => x.id === t.product)
            const reqSite = SITES.find(s => s.id === t.to)
            return `
              <div class="verify-row">
                <div class="verify-item-head">
                  ${productVisual(p, view.categories.indexOf(p?.category || 'Licores'))}
                  <div style="min-width:0">
                    <strong>${esc(p?.name || t.product)} × ${fmt(t.qty)} uds</strong>
                    <div class="small muted">Pide: <strong style="color:${reqSite?.color || '#fff'}">${esc(reqSite?.name || t.to)}</strong> · ${esc(t.reason)}</div>
                  </div>
                </div>
                <button type="button" class="btn sm primary" data-fulfill-req="${esc(t.id)}">Enviar desde mi barra →</button>
              </div>`
          }).join('')}
        </div>
      </section>`
  }

  if (outgoing.length) {
    html += `
      <section class="panel stack" style="border-color:rgba(245,158,11,.35)">
        <div class="between">
          <div>
            <span class="tag warn">Salidas en camino sin confirmar</span>
            <h2 style="margin-top:6px">Enviaste mercancía a otra sede</h2>
          </div>
          <span class="tag warn">${outgoing.length} en camino</span>
        </div>
        <div class="stack" style="gap:10px">
          ${outgoing.map(t => {
            const p = view.products.find(x => x.id === t.product)
            const toSite = SITES.find(s => s.id === t.to)
            return `
              <div class="verify-row">
                <div class="verify-item-head">
                  ${productVisual(p, view.categories.indexOf(p?.category || 'Licores'))}
                  <div style="min-width:0">
                    <strong>${esc(p?.name || t.product)} × ${fmt(t.qty)} uds</strong>
                    <div class="small muted">Hacia: <strong style="color:${toSite?.color || '#fff'}">${esc(toSite?.name || t.to)}</strong> · ${esc(t.reason)}</div>
                  </div>
                </div>
                <button type="button" class="btn sm ghost" data-cancel-outgoing="${esc(t.id)}">↩ Regresó / Cancelar envío</button>
              </div>`
          }).join('')}
        </div>
      </section>`
  }
  return `<div class="transfers-banner-grid">${html}</div>`
}

function openStartClosingModal(site, shift, onProceed) {
  let step = 1
  const draft = {
    cashCounted: shift.cash?.cashCounted ? String(shift.cash.cashCounted) : '',
    voucher: shift.cash?.voucher ? String(shift.cash.voucher) : '',
    transfersReceived: shift.summary?.transfersTotal ? String(shift.summary.transfersTotal) : '',
    // N04: usar ?? para aceptar 0 como giro válido cuando lo recibido en cuenta ya se gastó
    remitAmount: (() => {
      const v = shift.cash?.remittance?.declared ? shift.cash.remittance.amount : (shift.summary?.transferBalanceDue ?? 0)
      return v ? String(v) : ''
    })(),
    remitRef: shift.cash?.remittance?.reference || ''
  }

  const renderStepsBar = cur => `
    <div class="wizard-steps">
      <div class="wiz-step ${cur === 1 ? 'active' : cur > 1 ? 'done' : ''}">1. Efectivo</div>
      <div class="wiz-step ${cur === 2 ? 'active' : cur > 2 ? 'done' : ''}">2. Transf. + Foto</div>
      <div class="wiz-step ${cur === 3 ? 'active' : cur > 3 ? 'done' : ''}">3. Datáfono + Foto</div>
      <div class="wiz-step ${cur === 4 ? 'active' : ''}">4. Productos</div>
    </div>`

  const mountWiz = () => {
    const bDate = shift.date || businessDateBogota()
    const body = step === 1 ? `
      <form id="wiz-form" class="stack">
        ${renderStepsBar(1)}
        <div class="notice ok">
          <strong>¿Listo para hacer el cierre de ${esc(site.name)} (${dateShort(bDate)})?</strong><br>
          <strong>Paso 1 · Efectivo:</strong> cuenta el efectivo físico de la caja (sin incluir la base) y digita el total aquí. Si fue \$0, puedes dejarlo vacío.
        </div>
        <label class="field">💵 Total Efectivo contado (sin base, COP)
          <input name="cashCounted" type="text" inputmode="numeric" value="${esc(draft.cashCounted)}" placeholder="0" style="font-size:1.15rem;font-weight:800">
        </label>
        <div class="form-actions row">
          <button type="button" class="btn ghost" data-wiz-cancel>Cancelar</button>
          <button type="submit" class="btn primary">Siguiente: Transferencias →</button>
        </div>
      </form>` : step === 2 ? `
      <form id="wiz-form" class="stack">
        ${renderStepsBar(2)}
        <div class="notice info">
          <strong>Paso 2 · Total transferido:</strong> digita el valor total de las transferencias enviadas en esta jornada (si no hubo, déjalo vacío = \$0).
        </div>
        <div class="grid2">
          <label class="field full">📲 Total transferido (COP)
            <input name="transfersReceived" type="text" inputmode="numeric" value="${esc(draft.transfersReceived)}" placeholder="0" style="font-size:1.15rem;font-weight:800">
          </label>
          <label class="field full">📸 Foto del comprobante de transferencia (recomendada · cámara o galería)${shift.cash?.remittance?.proofImage ? ' · ya cargada ✓' : ''}
            <input name="remitProof" type="file" accept="image/*">
          </label>
        </div>
        <div class="form-actions row">
          <button type="button" class="btn ghost" id="wiz-back">← Volver</button>
          <button type="submit" class="btn primary">Siguiente: Datáfono →</button>
        </div>
      </form>` : `
      <form id="wiz-form" class="stack">
        ${renderStepsBar(3)}
        <div class="notice warn">
          <strong>Paso 3 · Total Datáfono + Foto de tirilla:</strong> recuerda hacer el <strong>cierre del datáfono</strong> y subir la foto de la tirilla (puedes tomarla o elegirla de la galería).
        </div>
        <div class="grid2">
          <label class="field full">💳 Total Datáfono (COP)
            <input name="voucher" type="text" inputmode="numeric" value="${esc(draft.voucher)}" placeholder="0" style="font-size:1.15rem;font-weight:800">
          </label>
          <label class="field full">📸 Foto del cierre / tirilla del datáfono (recomendada · cámara o galería)${shift.cash?.voucherProofImage ? ' · ya cargada ✓' : ''}
            <input name="voucherProof" type="file" accept="image/*">
          </label>
        </div>
        <div class="form-actions row">
          <button type="button" class="btn ghost" id="wiz-back">← Volver</button>
          <button type="submit" class="btn primary">Paso 4: Ir a contar productos →</button>
        </div>
      </form>`

    const dlg = modal(`Cierre Guiado · ${site.name}`, body, true)
    const cancelBtn = dlg.querySelector('[data-wiz-cancel]')
    if (cancelBtn) cancelBtn.onclick = () => dlg.close()
    const backBtn = dlg.querySelector('#wiz-back')
    if (backBtn) backBtn.onclick = () => { step = Math.max(1, step - 1); mountWiz() }

    dlg.querySelector('#wiz-form').onsubmit = async e => {
      e.preventDefault()
      const form = e.currentTarget
      const fd = new FormData(form)
      if (step === 1) {
        const pCash = parseStrictQty(fd.get('cashCounted'))
        if (!pCash.ok) return toast('Ingresa un monto válido de efectivo (sin negativos ni letras).', true)
        draft.cashCounted = String(pCash.value)
        mutate(raw => {
          const sh = raw.shifts.find(x => x.id === shift.id)
          if (sh) sh.cash.cashCounted = pCash.value
        })
        step = 2
        mountWiz()
      } else if (step === 2) {
        const pTr = parseStrictQty(fd.get('transfersReceived'))
        if (!pTr.ok) return toast('Ingresa un monto válido (entero positivo o 0, sin negativos ni letras).', true)
        const pRem = pTr
        draft.transfersReceived = String(pTr.value)
        draft.remitAmount = String(pRem.value)
        draft.remitRef = String(fd.get('remitRef') || '').trim()
        const file = form.remitProof?.files?.[0]
        if (pTr.value > 0 && !file && !shift.cash?.remittance?.proofImage) {
          if (!confirm('No adjuntaste foto del comprobante de transferencia. ¿Continuar sin foto por ahora?')) return
        }
        let proofUrl = null
        if (file) {
          const btn = form.querySelector('[type=submit]')
          if (btn) { btn.disabled = true; btn.textContent = 'Subiendo foto…' }
          const remoteUrl = await uploadProofToStorage(file, site.id).catch(() => null)
          proofUrl = remoteUrl || await readFileAsDataURL(file).catch(() => null)
        }
        mutate((raw, { uid, nowIso }) => {
          const sh = raw.shifts.find(x => x.id === shift.id)
          if (!sh) return
          // F01 & F02: conservar cobros recibidos y giro enviado por separado, y permitir corregir a 0
          if (pTr.value === 0) {
            sh.cash.transfers = []
          } else {
            const existingSum = (sh.cash.transfers || []).reduce((a, x) => a + Number(x.amount || 0), 0)
            if (existingSum !== pTr.value) {
              sh.cash.transfers = [{
                id: uid('tr'),
                time: timeShort(nowIso()),
                reference: draft.remitRef || `CIERRE-${site.id.slice(0, 3).toUpperCase()}`,
                amount: pTr.value
              }]
            }
          }
          // N03: cualquier cambio en monto, referencia o foto anula la confirmación bancaria anterior y regresa a pendientes de Dayana
          const prevRem = sh.cash.remittance || {}
          const newRef = draft.remitRef || `REM-${site.id.slice(0, 3).toUpperCase()}`
          const remChanged = prevRem.amount !== pRem.value || (pRem.value > 0 && (prevRem.reference !== newRef || Boolean(proofUrl)))
          if (pRem.value === 0) {
            if (prevRem.confirmed || prevRem.amount > 0) {
              sh.cash.auditLog ??= []
              sh.cash.auditLog.unshift({
                field: 'Remesa a Dayana',
                from: Number(prevRem.amount || 0),
                to: 0,
                reason: 'Anulación/corrección a 0 en Cierre Guiado',
                by: sh.user,
                at: nowIso()
              })
            }
            sh.cash.remittance = {
              declared: false,
              amount: 0,
              reference: '',
              declaredAt: null,
              declaredBy: null,
              proofImage: pTr.value > 0 ? (proofUrl || prevRem.proofImage || null) : null,
              confirmed: false,
              confirmedAt: null,
              confirmedBy: null
            }
          } else {
            if (remChanged && prevRem.confirmed) {
              sh.cash.auditLog ??= []
              sh.cash.auditLog.unshift({
                field: 'Remesa a Dayana (reabierta)',
                from: Number(prevRem.amount || 0),
                to: pRem.value,
                reason: 'Cambio de monto/soporte tras confirmación bancaria',
                by: sh.user,
                at: nowIso()
              })
            }
            sh.cash.remittance = {
              ...prevRem,
              declared: true,
              amount: pRem.value,
              reference: newRef,
              declaredAt: nowIso(),
              declaredBy: sh.user,
              ...(proofUrl ? { proofImage: proofUrl } : {}),
              ...(remChanged ? { confirmed: false, confirmedAt: null, confirmedBy: null } : {})
            }
          }
        })
        step = 3
        mountWiz()
      } else if (step === 3) {
        const pVouch = parseStrictQty(fd.get('voucher'))
        if (!pVouch.ok) return toast('Ingresa un monto válido de datáfono (sin negativos ni letras).', true)
        draft.voucher = String(pVouch.value)
        const file = form.voucherProof?.files?.[0]
        if (pVouch.value > 0 && !file && !shift.cash?.voucherProofImage) {
          if (!confirm('No adjuntaste foto de la tirilla del datáfono. ¿Continuar sin foto por ahora?')) return
        }
        let vProofUrl = null
        if (file) {
          const btn = form.querySelector('[type=submit]')
          if (btn) { btn.disabled = true; btn.textContent = 'Subiendo foto…' }
          const remoteUrl = await uploadProofToStorage(file, site.id).catch(() => null)
          vProofUrl = remoteUrl || await readFileAsDataURL(file).catch(() => null)
        }
        mutate(raw => {
          const sh = raw.shifts.find(x => x.id === shift.id)
          if (sh) {
            sh.cash.voucher = pVouch.value
            if (vProofUrl) sh.cash.voucherProofImage = vProofUrl
            sh.cash.closureRegistered = true
          }
        })
        dlg.close()
        toast('Efectivo, transferencias y datáfono guardados · Ahora cuenta los productos')
        onProceed()
      }
    }
  }
  mountWiz()
}

function openCloseBarSummaryModal(view, shift, rerender) {
  const site = view.sites.find(s => s.id === shift.location)
  const sm = shift.summary
  const catRows = view.categories.map(cat => {
    const rows = sm.sheet.filter(r => r.category === cat)
    const before = rows.reduce((a, r) => a + (r.initial || 0), 0)
    const after = rows.reduce((a, r) => a + (r.final ?? 0), 0)
    const sold = rows.reduce((a, r) => a + (r.sold ?? 0), 0)
    return { cat, before, after, sold }
  })
  const rem = REMIT_LABEL(sm.remittance)
  const negRows = sm.sheet.filter(r => r.issue)
  // N01: detectar vacíos en CUALQUIER producto que tuvo existencia inicial o movimientos (incluso si quedó agotado en 0)
  const emptyRows = sm.sheet.filter(r => (r.initial > 0 || r.total > 0 || r.in > 0 || r.buy > 0 || r.transferIn > 0 || r.transferOut > 0 || r.damage > 0 || r.gift > 0) && r.final == null)
  const pendingIn = (view.transfers || []).filter(t => t.status === 'transit' && t.to === shift.location)
  const totalInvActivity = catRows.reduce((a, r) => a + r.before + r.after + Math.abs(r.sold), 0)
  const missingWizard = !shift.cash?.closureRegistered
  const missingTransferProof = (sm.transfersTotal > 0 || (sm.remittance?.amount || 0) > 0) && !shift.cash?.remittance?.proofImage
  const missingVoucherProof = sm.voucher > 0 && !shift.cash?.voucherProofImage
  const hasBlockers = negRows.length > 0 || emptyRows.length > 0 || pendingIn.length > 0 || totalInvActivity === 0 || missingWizard
  const dlg = modal(`Confirmar cierre de barra · ${site?.name || shift.location}`, `
    <div class="stack">
      ${totalInvActivity === 0 ? `<div class="notice bad"><strong>Sin movimientos para cerrar:</strong> Esta barra no tiene inventario inicial ni movimientos registrados todavía.</div>` : ''}
      ${missingWizard ? `<div class="notice bad"><strong>Completa primero el Cierre Guiado:</strong> Pulsa <strong>Hacer cierre</strong> en <em>Mi Barra</em> para registrar Efectivo, Transferencias, Datáfono y conteo de productos antes de cerrar definitivamente.</div>` : ''}
      ${missingTransferProof ? `<div class="notice warn"><strong>Sin foto de Transferencias:</strong> Registraste ${money(Math.max(sm.transfersTotal, sm.remittance?.amount || 0))} sin adjuntar comprobante (puedes cerrar igual en modo adopción).</div>` : ''}
      ${missingVoucherProof ? `<div class="notice warn"><strong>Sin foto de Datáfono:</strong> Registraste ${money(sm.voucher)} sin foto de tirilla (puedes cerrar igual en modo adopción).</div>` : ''}
      ${emptyRows.length ? `<div class="notice bad"><strong>Productos sin contar (${emptyRows.length}):</strong> ${emptyRows.map(r => esc(r.name)).slice(0, 4).join(', ')}. Anota el conteo final (o 0 si se acabó) en <strong>Hoja de Cierre</strong>.</div>` : ''}
      ${negRows.length ? `<div class="notice bad"><strong>No puedes cerrar todavía:</strong> Hay ${negRows.length} producto(s) con conteo final mayor al disponible (${negRows.map(r => esc(r.name)).slice(0, 3).join(', ')}). Corrige el conteo en <strong>Hoja de Cierre</strong>.</div>` : ''}
      ${pendingIn.length ? `<div class="notice bad"><strong>Traslados sin recibir:</strong> Tienes ${pendingIn.length} traslado(s) en camino hacia tu barra. Confirma que llegaron antes de cerrar para que no salga descuadre.</div>` : ''}
      <div class="notice warn">
        <strong>¿Confirmas que estás cerrando ${esc(site?.name || shift.location)} (${dateShort(shift.date)})?</strong><br>
        Revisa el resumen de <strong>Antes vs. Ahora</strong>. Al cerrar, el inventario final pasará automáticamente como <strong>Inicial</strong> de la siguiente jornada.
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Categoría</th><th class="right">Antes (Inicial)</th><th class="right">Ahora (Final)</th><th class="right">Vendido</th></tr></thead>
          <tbody>
            ${catRows.map(r => `<tr>
              <td><strong>${esc(r.cat)}</strong></td>
              <td class="right">${fmt(r.before)} uds</td>
              <td class="right"><strong class="info">${fmt(r.after)} uds</strong></td>
              <td class="right"><strong class="ok">${fmt(r.sold)} uds</strong></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="grid2">
        <div class="metric"><span>Venta neta estimada</span><strong class="money">${money(sm.netSales)}</strong></div>
        <div class="metric"><span>Transferencia a Dayana</span><strong><span class="tag ${rem.cls}">${rem.txt}</span></strong></div>
      </div>
      <div class="form-actions row">
        <button type="button" class="btn ghost" data-cancel-final-close>← Volver a revisar</button>
        <button type="button" class="btn danger" id="btn-confirm-final-close" ${hasBlockers ? 'disabled' : ''}>Sí, cerrar barra definitivamente</button>
      </div>
    </div>`, true)
  dlg.querySelector('[data-cancel-final-close]').onclick = () => dlg.close()
  dlg.querySelector('#btn-confirm-final-close').onclick = () => {
    mutate(raw => {
      closeShiftAndCarryOver(raw, shift.id)
    })
    dlg.close()
    toast(`Jornada cerrada en ${site?.name || shift.location}. El final pasó automáticamente como Inicial del siguiente turno.`)
    rerender()
  }
}

/* =====================================================================
   1. TABLERO VISUAL POR SEDE (4 columnas en Admin/Owner, 3 columnas en Mi Barra)
   ===================================================================== */
function openAddPayrollModal(view, shift, rerender) {
  formModal('Registrar pago de nómina en turno', `
    <div class="notice info full small">Registra aquí pagos hechos al instante a meseros, DJ, seguridad o personal usando dinero de la barra. Si sale del efectivo de la barra, se suma automáticamente al soportado del cuadre.</div>
    <label class="field">¿A quién se le pagó?
      <input name="beneficiary" placeholder="Ej: María (Mesera) / Carlos (DJ)" required>
    </label>
    <label class="field">Cargo / función (opcional)
      <input name="role" placeholder="Opcional · Ej: Mesera / Seguridad / DJ">
    </label>
    <label class="field">Monto pagado (COP)
      <input name="amount" type="text" inputmode="numeric" placeholder="Ej: 80000" required>
    </label>
    <label class="field">¿De dónde salió el dinero?
      <select name="method" required>
        <option value="Efectivo caja barra">Efectivo de la barra (caja)</option>
        <option value="Transferencia cuenta barra">Transferencia desde cuenta barra</option>
      </select>
    </label>
  `, data => {
    const parsed = parseStrictQty(data.amount)
    if (!parsed.ok || parsed.value < 1000) throw new Error('Ingresa un monto válido (entero positivo, mínimo $1.000).')
    const beneficiary = String(data.beneficiary || '').trim()
    const role = String(data.role || '').trim()
    if (!beneficiary) throw new Error('Indica el nombre de quien recibió el pago.')
    mutate((raw, { uid, nowIso }) => {
      const sh = raw.shifts.find(x => x.id === shift.id)
      if (!sh) return
      sh.cash.payroll ??= []
      sh.cash.payroll.unshift({
        id: uid('pay'),
        beneficiary,
        role: role || 'Personal turno',
        amount: parsed.value,
        method: data.method || 'Efectivo caja barra',
        paidBy: view.me.name,
        date: sh.date,
        time: timeShort(nowIso()),
        at: nowIso()
      })
    })
    toast(`Nómina registrada (${money(parsed.value)} a ${beneficiary}) · cuadre actualizado`)
    rerender()
  }, 'Guardar pago de nómina')
}

function openAddReservationModal(view, shift, rerender) {
  formModal('Registrar Reserva / Abono adelantado', `
    <div class="notice info full small">Usa esto cuando el cliente <strong>ya pagó un abono por adelantado</strong> (ese dinero no está en la barra), pero la barra le entrega productos por ese valor. Se descuenta automáticamente del recaudo esperado para que la barra cuadre exacta.</div>
    <label class="field">Cliente o mesa de la reserva
      <input name="client" placeholder="Ej: Mesa 4 · Juan Pérez" required>
    </label>
    <label class="field">Valor del abono (COP)
      <input name="amount" type="text" inputmode="numeric" placeholder="Ej: 200000" required>
    </label>
    <label class="field">¿Quién confirmó / recibió? (opcional)
      <input name="authorizedBy" placeholder="Opcional · Ej: Dayana Torres">
    </label>
    <label class="field">Detalle / productos (opcional)
      <input name="note" placeholder="Ej: Abono botella Old Parr + cervezas">
    </label>
  `, data => {
    const parsed = parseStrictQty(data.amount)
    if (!parsed.ok || parsed.value < 1000) throw new Error('Ingresa un monto válido (entero positivo, mínimo $1.000).')
    const client = String(data.client || '').trim()
    const authorizedBy = String(data.authorizedBy || '').trim() || 'Administración'
    if (!client) throw new Error('Indica el cliente o mesa de la reserva.')
    mutate((raw, { uid, nowIso }) => {
      const sh = raw.shifts.find(x => x.id === shift.id)
      if (!sh) return
      sh.cash.reservations ??= []
      sh.cash.reservations.unshift({
        id: uid('res'),
        client,
        amount: parsed.value,
        authorizedBy,
        note: String(data.note || '').trim(),
        registeredBy: view.me.name,
        date: sh.date,
        time: timeShort(nowIso()),
        at: nowIso()
      })
    })
    toast(`Reserva registrada (${money(parsed.value)} · ${client}) · cuadre actualizado`)
    rerender()
  }, 'Guardar reserva / abono')
}

function openAddExpenseModal(view, shift, rerender) {
  const dlg = modal('Registrar Gasto interno de barra', `
    <form id="expense-form" class="stack">
      <div class="notice info small">Usa esto cuando saques dinero de la barra para gastos operativos (ej. papel higiénico, hielo, limones, jabón, domicilio). No altera el inventario y se soporta automáticamente en el cuadre.</div>
      <div class="grid2">
        <label class="field">¿Qué se compró / pagó?
          <input name="concept" placeholder="Ej: Papel higiénico / Hielo / Limones" required>
        </label>
        <label class="field">Valor pagado (COP)
          <input name="amount" type="text" inputmode="numeric" placeholder="Ej: 25000" required>
        </label>
        <label class="field">¿De dónde salió el dinero?
          <select name="method" required>
            <option value="Efectivo caja barra">Efectivo de la barra (caja)</option>
            <option value="Transferencia cuenta barra">Transferencia desde cuenta barra</option>
          </select>
        </label>
        <label class="field">¿Quién autorizó? (opcional)
          <input name="authorizedBy" placeholder="Opcional · Ej: Dayana Torres / José">
        </label>
        <label class="field full">📸 Foto de recibo / factura (opcional · cámara o galería)
          <input name="proof" type="file" accept="image/*">
        </label>
      </div>
      <div class="form-actions row">
        <button type="button" class="btn ghost" data-cancel-exp>Cancelar</button>
        <button type="submit" class="btn primary">Guardar gasto</button>
      </div>
    </form>`)
  dlg.querySelector('[data-cancel-exp]').onclick = () => dlg.close()
  dlg.querySelector('#expense-form').onsubmit = async e => {
    e.preventDefault()
    const form = e.currentTarget
    const fd = new FormData(form)
    const parsed = parseStrictQty(fd.get('amount'))
    if (!parsed.ok || parsed.value < 500) return toast('Ingresa un valor válido (entero positivo, mínimo $500).', true)
    const concept = String(fd.get('concept') || '').trim()
    const authorizedBy = String(fd.get('authorizedBy') || '').trim() || 'En turno'
    if (!concept) return toast('Indica qué se compró o pagó.', true)
    const file = form.proof?.files?.[0]
    let proofUrl = null
    if (file) {
      const btn = form.querySelector('[type=submit]')
      if (btn) { btn.disabled = true; btn.textContent = 'Subiendo foto…' }
      const remoteUrl = await uploadProofToStorage(file, shift.location).catch(() => null)
      proofUrl = remoteUrl || await readFileAsDataURL(file).catch(() => null)
    }
    mutate((raw, { uid, nowIso }) => {
      const sh = raw.shifts.find(x => x.id === shift.id)
      if (!sh) return
      sh.cash.expenses ??= []
      sh.cash.expenses.unshift({
        id: uid('exp'),
        concept,
        amount: parsed.value,
        method: String(fd.get('method') || 'Efectivo caja barra'),
        authorizedBy,
        registeredBy: view.me.name,
        proofImage: proofUrl,
        date: sh.date,
        time: timeShort(nowIso()),
        at: nowIso()
      })
    })
    dlg.close()
    toast(`Gasto registrado (${money(parsed.value)} · ${concept}) · cuadre actualizado`)
    rerender()
  }
}

export function renderBoardView(ctx) {
  const { view, uiState } = ctx
  const period = uiState.period || 'open'
  const filterCat = uiState.filterCat || 'all-cat'
  const isAdmin = view.role === 'admin'
  const isBar = view.role === 'bar'

  const renderTile = (site, shift, key) => {
    const prods = view.products.filter(p => p.active && (p.category === key || p.id === key))
    if (!prods.length) return ''
    const rows = prods.map(p => {
      const r = shift?.summary.sheet.find(x => x.product === p.id)
      const val = r?.final ?? view.stock[site.id]?.[p.id]?.qty ?? 0
      // Incluye entradas iniciales + entradas de bodega/recompra/traslado entrante para que Hidratación no salga "0 -> 48"
      const init = (r?.initial ?? 0) + (r?.in ?? 0) + (r?.buy ?? 0) + (r?.transferIn ?? 0)
      return { p, init: init || val, val }
    })
    const initSum = rows.reduce((a, x) => a + x.init, 0)
    const valSum = rows.reduce((a, x) => a + x.val, 0)
    const minSum = rows.reduce((a, x) => a + x.p.min, 0)
    const warnSum = rows.reduce((a, x) => a + x.p.warn, 0)
    const st = stockStatus(valSum, minSum, warnSum)
    const pct = initSum > 0 ? Math.min(100, Math.round((valSum / initSum) * 100)) : (valSum > 0 ? 100 : 0)
    const isSingle = key === prods[0].id
    const catIdx = view.categories.indexOf(prods[0].category)

    const acceptedDateRef = shift?.initialAcceptedAt || shift?.date
    const shortDay = acceptedDateRef ? dateShort(acceptedDateRef).replace(/\s+de\s+\d{4}$/i, '') : ''
    const carriedDayName = shift?.carriedFromDate ? weekdayNameEs(shift.carriedFromDate) : ''
    const startLabel = carriedDayName
      ? `Quedó ${carriedDayName}`
      : `Inicial${shortDay ? ` · ${shortDay}` : ''}`
    return `
      <button type="button" class="stock-tile ${st}" data-open-detail="${esc(site.id)}|${esc(key)}">
        <div class="row" style="align-items:center;gap:12px;flex-wrap:nowrap">
          ${productVisual(isSingle ? prods[0] : null, catIdx, prods[0].category)}
          <div style="flex:1;min-width:0">
            <div class="tile-top">
              <span class="tile-name">${esc(isSingle ? prods[0].name : key)}</span>
              ${isSingle ? `<span class="small muted">${esc(prods[0].size)}</span>` : ''}
            </div>
            <div class="comparison">
              <span><small>${esc(startLabel)}</small><strong>${fmt(initSum)}</strong></span>
              ${icon('arrow-right', 20)}
              <span><small>${period === 'open' && shift?.status === 'open' ? 'Ahora' : 'Cierre'}</small><strong>${fmt(valSum)}</strong></span>
            </div>
          </div>
        </div>
        <span class="track"><span style="width:${pct}%"></span></span>
      </button>`
  }

  // Ordenar productos con stock/inicial >= 1 primero (los de 0 -> 0 al final)
  const sortProdsByActivity = (prods, shift, siteId) => {
    const score = p => {
      const r = shift?.summary?.sheet?.find(x => x.product === p.id)
      const entered = (r?.initial ?? 0) + (r?.in ?? 0) + (r?.buy ?? 0) + (r?.transferIn ?? 0)
      const now = r?.final ?? view.stock[siteId]?.[p.id]?.qty ?? 0
      const active = (entered > 0 || now > 0) ? 1 : 0
      return active * 1000000 + Math.max(entered, now)
    }
    return [...prods].sort((a, b) => score(b) - score(a))
  }

  // Vista integrada de 3 columnas en computador para Jefe de Barra (Mi Barra)
  if (isBar && view.sites.length === 1) {
    const site = view.sites[0]
    const openShift = view.shifts.find(sh => sh.location === site.id && sh.status === 'open')
    const lastClosed = getLatestShift(view.shifts, site.id, 'closed')
    const shift = openShift || lastClosed
    const keys = view.categories
    const tiles = keys.map(k => renderTile(site, shift, k)).join('')
    const todayBiz = businessDateBogota()
    const todayDayName = weekdayNameEs(todayBiz)
    const activeBizDate = openShift?.date || lastClosed?.date || todayBiz
    const activeDayName = weekdayNameEs(activeBizDate)
    const isStaleOpenShift = Boolean(openShift && openShift.date && openShift.date < todayBiz)
    const totalBarStock = (openShift?.summary?.sheet || []).reduce((a, r) => a + (r.initial || 0) + (r.final || 0) + (r.in || 0) + (r.buy || 0) + (r.transferIn || 0), 0)
    const hasBarActivity = totalBarStock > 0
    const carriedBanner = (openShift && openShift.carriedFromDate && !openShift.initialDelivered) ? (() => {
      const sheet = openShift.summary?.sheet || []
      const byCat = view.categories.map(c => `${c}: ${fmt(sheet.filter(r => r.category === c).reduce((a, r) => a + (r.initial || 0), 0))}`).join(' · ')
      const totCar = sheet.reduce((a, r) => a + (r.initial || 0), 0)
      const prevDay = weekdayNameEs(openShift.carriedFromDate)
      return `
        <div class="notice ok stack" style="gap:4px">
          <strong>✓ Turno del ${esc(activeDayName)} abierto · Arrastraste lo que quedó del ${esc(prevDay)}</strong>
          <span class="small">Iniciaste con <strong>${fmt(totCar)} unidades</strong> (${byCat}). Caja y movimientos arrancaron limpios en \$0.</span>
        </div>`
    })() : ''
    const staleShiftBanner = isStaleOpenShift ? `
      <div class="notice warn between" style="gap:12px;flex-wrap:wrap">
        <div>
          <strong>⚠ Tienes pendiente cerrar el turno del ${esc(activeDayName)} (${dateShort(openShift.date)})</strong>
          <div class="small">Hoy ya es <strong>${esc(todayDayName)}</strong>. Cierra primero el turno del ${esc(activeDayName)} para arrancar tu hoja de hoy en limpio.</div>
        </div>
        <button type="button" class="btn sm primary" id="btn-stale-close-go">Cerrar turno del ${esc(activeDayName)} →</button>
      </div>` : ''
    const closedTurnCard = !openShift ? (() => {
      const lastDay = lastClosed ? weekdayNameEs(lastClosed.date) : ''
      const lastUnits = lastClosed
        ? (lastClosed.closedTotalUnits ?? (lastClosed.summary?.sheet || []).reduce((a, r) => a + (r.final || 0), 0))
        : 0
      return `
        <div class="panel stack" style="border-color:rgba(34,197,94,.45);background:linear-gradient(180deg,rgba(34,197,94,.12),rgba(11,16,27,.92));gap:12px">
          <div class="between" style="flex-wrap:wrap;gap:12px">
            <div>
              <span class="tag ok" style="margin-bottom:6px">✅ ${lastClosed ? `Turno del ${esc(lastDay)} cerrado` : 'Barra lista para abrir'}</span>
              <h2 style="margin-top:4px">Empezar nuevo turno (${esc(todayDayName)} · ${dateShort(todayBiz)})</h2>
              <p class="small muted" style="margin-top:4px">
                ${lastClosed
                  ? `Quedaron <strong>${fmt(lastUnits)} unidades</strong> en barra. Al tocar el botón, se abrirá la hoja limpia del <strong>${esc(todayDayName)}</strong> con caja en <strong>$0</strong> y ese saldo marcado como <strong>Quedó ${esc(lastDay)}</strong>.`
                  : `Abre la hoja nueva del <strong>${esc(todayDayName)}</strong> para comenzar a registrar entradas y novedades.`}
              </p>
            </div>
            <button type="button" class="btn ok-btn" id="btn-open-new-shift" style="min-height:48px;font-size:.95rem;padding:0 20px">▶ Empezar nuevo turno (${esc(todayDayName)})</button>
          </div>
        </div>`
    })() : ''

    return `
      <div class="stack">
        ${closedTurnCard}
        ${staleShiftBanner}
        ${carriedBanner}
        ${renderBarAuditAlerts(view)}
        ${renderIncomingTransfersBanner(view)}
        ${renderPendingDeliveriesBanner(view)}

        <article class="venue-wide" style="--brand:${site.color};--back:${site.gradient}">
          <div class="venue-wide-head">
            <div class="venue-wide-brand">
              <img src="../assets/logos/${esc(site.logo)}" alt="${esc(site.name)}">
              <div style="min-width:0">
                <h1 style="margin-top:2px">${esc(site.name)}</h1>
                <div class="row small muted" style="gap:8px;margin-top:4px">
                  ${openShift
                    ? `<span class="status-dot live"><i></i> Turno abierto · ${esc(activeDayName)} (${dateShort(activeBizDate)})</span>`
                    : `<span class="status-dot"><i></i> Barra cerrada · Último turno: ${lastClosed ? `${esc(weekdayNameEs(lastClosed.date))} (${dateShort(lastClosed.date)})` : 'Ninguno'}</span>`}
                  <span>·</span>
                  <span>Responsable: <strong style="color:#fff">${esc(view.me.name)}</strong></span>
                </div>
              </div>
            </div>
          </div>

          ${openShift ? `
            <div class="stack" style="gap:8px">
              <div class="eyebrow">Movimientos y novedades de la noche</div>
              <div class="novelty-bar">
                <button type="button" class="novelty-btn" id="btn-quick-entrada"><span>Entrada</span></button>
                <button type="button" class="novelty-btn" id="btn-quick-salida"><span>Salida</span></button>
                <button type="button" class="novelty-btn" id="btn-quick-credit"><span>Cuentas por cobrar</span></button>
                ${site.id === 'el-centro' ? `<button type="button" class="novelty-btn" data-quick-move="buy"><span>Recompra</span></button>` : ''}
                <button type="button" class="novelty-btn" data-quick-move="gift"><span>Cortesía</span></button>
                <button type="button" class="novelty-btn" data-quick-move="damage"><span>Daño</span></button>
                <button type="button" class="novelty-btn" id="btn-quick-payroll"><span>Pago de nómina</span></button>
                <button type="button" class="novelty-btn" id="btn-quick-reservation"><span>Reserva / Abono</span></button>
                <button type="button" class="novelty-btn" id="btn-quick-expense"><span>Gastos</span></button>
              </div>
            </div>` : ''}

          <div class="tile-grid-3">${tiles || '<div class="empty full">Sin productos para este filtro</div>'}</div>

          ${openShift ? (hasBarActivity ? `
            <div class="closure-card" style="margin-top:6px">
              <div>
                <h3>🔒 Cerrar turno del ${esc(activeDayName)}</h3>
                <p>Registra efectivo, transferencias, datáfono y conteo físico final. Al finalizar se guarda esta hoja y queda lista para empezar el siguiente turno.</p>
              </div>
              <div class="row" style="gap:8px;flex-wrap:wrap">
                <button type="button" class="btn primary" id="btn-start-closing">${icon('clipboard-list', 16)} ${openShift.cash?.closureRegistered ? 'Revisar cierre / Hoja' : `Hacer cierre del ${esc(activeDayName)}`}</button>
                ${openShift.cash?.closureRegistered ? `<button type="button" class="btn danger" id="btn-bar-close-now">✓ Finalizar y cerrar turno</button>` : ''}
              </div>
            </div>` : `
            <div class="notice small">
              <strong>Sin movimientos todavía:</strong> cuando confirmes inventario inicial o registres entradas en esta barra se habilitará automáticamente el cierre del turno.
            </div>`) : ''}
        </article>
      </div>`
  }

  const columns = view.sites.map(site => {
    const openShift = view.shifts.find(sh => sh.location === site.id && sh.status === 'open')
    const closedShift = getLatestShift(view.shifts, site.id, 'closed')
    const shift = period === 'open' ? (openShift || closedShift) : (closedShift || openShift)
    const manager = view.users.find(u => u.id === shift?.user)
    const needsInitial = isAdmin && openShift && !openShift.initialDelivered
    const keys = filterCat === 'all-cat'
      ? view.categories
      : filterCat === 'critical'
        ? sortProdsByActivity(view.products.filter(p => {
            if (!p.active) return false
            const r = shift?.summary.sheet.find(x => x.product === p.id)
            const val = r?.final ?? view.stock[site.id]?.[p.id]?.qty ?? 0
            return val <= p.min
          }), shift, site.id).map(p => p.id)
        : sortProdsByActivity(view.products.filter(p => p.active && p.category === filterCat), shift, site.id).map(p => p.id)

    const tiles = keys.map(k => renderTile(site, shift, k)).join('')
    const initials = (manager?.name || 'S').split(' ').map(x => x[0]).join('').slice(0, 2)

    return `
      <article class="venue" style="--brand:${site.color};--back:${site.gradient}">
        ${isAdmin && !needsInitial ? `<button type="button" class="venue-deliver-btn" data-deliver-site="${esc(site.id)}" title="Aportar inventario adicional a ${esc(site.name)}">+</button>` : ''}
        <div class="venue-head">
          <h2>${esc(site.name)}</h2>
          <img class="venue-logo" src="../assets/logos/${esc(site.logo)}" alt="${esc(site.name)}">
        </div>
        <div class="tile-list">
          ${tiles || '<div class="empty">Sin productos críticos en esta sede</div>'}
        </div>
        ${needsInitial ? `<button type="button" class="venue-init-btn" data-deliver-site="${esc(site.id)}">+ Sumar inventario inicial</button>` : ''}
        ${isAdmin && closedShift ? `<button type="button" class="venue-closure-btn" data-jump-audit="${esc(site.id)}"><span>Cierre ${dateShort(closedShift.date)} · Revisar</span><span>→</span></button>` : ''}
        <div class="duty">
          <span class="duty-avatar">${esc(initials)}</span>
          <span class="responsible">
            <small>Atendido por</small>
            <strong>${esc(manager?.name || 'Sin asignar')}</strong>
          </span>
          <span class="status-dot ${shift?.status === 'open' ? 'live' : ''}">
            <i></i> ${shift?.status === 'open' ? 'En turno' : 'Cerrada'}
          </span>
        </div>
      </article>`
  }).join('')

  return `
    <div class="stack">
      ${renderBarAuditAlerts(view)}
      ${renderPendingDeliveriesBanner(view)}

      <div class="between">
        <div>
          <h1>Inventario por sede</h1>
          <div class="row caption" style="margin-top:4px;gap:8px">
            <span class="pulse"></span>
            <span>Actualizado ${timeShort(view.updatedAt)}</span>
            <span>·</span>
            <span>${view.sites.length} sedes en Cartagena</span>
          </div>
        </div>
        <div class="row">
          <select id="board-filter" aria-label="Filtrar categoría">
            <option value="all-cat" ${filterCat === 'all-cat' ? 'selected' : ''}>Todas las categorías (3)</option>
            <option value="critical" ${filterCat === 'critical' ? 'selected' : ''}>Solo stock crítico</option>
            ${view.categories.map(c => `<option value="${esc(c)}" ${filterCat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
          <select id="board-period" aria-label="Período">
            <option value="open" ${period === 'open' ? 'selected' : ''}>En vivo (Jornada actual)</option>
            <option value="closed" ${period === 'closed' ? 'selected' : ''}>Último cierre confirmado</option>
          </select>
        </div>
      </div>

      <div class="venues" style="--columns:${Math.min(4, view.sites.length)}">${columns}</div>

      <div class="between small muted">
        <div class="row" style="gap:16px">
          <span><strong class="ok">●</strong> Suficiente</span>
          <span><strong class="warn">●</strong> Aviso (revisar pedido)</span>
          <span><strong class="bad">●</strong> Crítico (reponer urgente)</span>
        </div>
        <span>Pulsa cualquier tarjeta para ver el detalle producto por producto</span>
      </div>
    </div>`
}

export function bindBoardEvents(ctx) {
  const { view, uiState, rerender } = ctx
  const f = document.getElementById('board-filter')
  const p = document.getElementById('board-period')
  if (f) f.onchange = e => { uiState.filterCat = e.target.value; rerender() }
  if (p) p.onchange = e => { uiState.period = e.target.value; rerender() }

  // Botón (+) o "+ Sumar inventario inicial" de José en cada sede
  document.querySelectorAll('[data-deliver-site]').forEach(btn => {
    btn.onclick = () => openDeliveryModal(view, btn.dataset.deliverSite, rerender)
  })

  // Saltar desde el panel de 4 sedes de José directo a Revisión de Cierres de esa sede
  document.querySelectorAll('[data-jump-audit]').forEach(btn => {
    btn.onclick = () => {
      uiState.location = btn.dataset.jumpAudit
      uiState.auditSelected = true
      uiState.shiftId = null
      uiState.tab = 'barra'
      history.replaceState(null, '', '#barra')
      rerender()
    }
  })

  // Acciones integradas de Mi Barra (Hacer cierre, Cerrar barra, Novedades rápidas)
  if (view.role === 'bar' && view.sites.length === 1) {
    const site = view.sites[0]
    const openShift = view.shifts.find(sh => sh.location === site.id && sh.status === 'open')

    const openNewShiftBtn = document.getElementById('btn-open-new-shift')
    if (openNewShiftBtn) {
      openNewShiftBtn.onclick = () => {
        mutate(raw => openNewShiftForSite(raw, site.id, view.me.id))
        uiState.period = 'open'
        toast(`✓ Nuevo turno del ${weekdayNameEs(businessDateBogota())} abierto`)
        rerender()
      }
    }

    const staleGoBtn = document.getElementById('btn-stale-close-go')
    if (staleGoBtn && openShift) {
      staleGoBtn.onclick = () => openStartClosingModal(site, openShift, () => {
        uiState.tab = 'hoja'
        history.replaceState(null, '', '#hoja')
        rerender()
      })
    }

    const closeGoBtn = document.getElementById('btn-start-closing')
    if (closeGoBtn && openShift) {
      closeGoBtn.onclick = () => openStartClosingModal(site, openShift, () => {
        uiState.tab = 'hoja'
        history.replaceState(null, '', '#hoja')
        rerender()
      })
    }

    const barCloseBtn = document.getElementById('btn-bar-close-now')
    if (barCloseBtn && openShift) barCloseBtn.onclick = () => openCloseBarSummaryModal(view, openShift, rerender)

    document.querySelectorAll('[data-quick-move]').forEach(btn => {
      btn.onclick = () => {
        if (!openShift) return toast('No hay jornada abierta en esta barra.', true)
        openQuickMoveModal(view, site.id, openShift.id, btn.dataset.quickMove, rerender, true)
      }
    })

    const qEntrada = document.getElementById('btn-quick-entrada')
    if (qEntrada && openShift) qEntrada.onclick = () => openVisualEntradaModal(view, site, openShift, rerender)

    const qSalida = document.getElementById('btn-quick-salida')
    if (qSalida) qSalida.onclick = () => openSendTransferModal(view, rerender)

    const qCredit = document.getElementById('btn-quick-credit')
    if (qCredit && openShift) qCredit.onclick = () => openInternalCreditModal(view, site, openShift, rerender)

    const qPayroll = document.getElementById('btn-quick-payroll')
    if (qPayroll && openShift) qPayroll.onclick = () => openAddPayrollModal(view, openShift, rerender)

    const qRes = document.getElementById('btn-quick-reservation')
    if (qRes && openShift) qRes.onclick = () => openAddReservationModal(view, openShift, rerender)

    const qExp = document.getElementById('btn-quick-expense')
    if (qExp && openShift) qExp.onclick = () => openAddExpenseModal(view, openShift, rerender)

    document.querySelectorAll('[data-fulfill-req]').forEach(btn => {
      btn.onclick = () => fulfillTransferRequest(view, btn.dataset.fulfillReq, rerender)
    })

    document.querySelectorAll('[data-accept-incoming]').forEach(btn => {
      btn.onclick = () => confirmReceiveTransfer(view, btn.dataset.acceptIncoming, rerender)
    })

    document.querySelectorAll('[data-cancel-outgoing]').forEach(btn => {
      btn.onclick = () => cancelOutgoingTransfer(view, btn.dataset.cancelOutgoing, rerender)
    })
  }

  // Botón rápido "✓ Todo coincide (marcar todos)" en entrega inicial de José
  document.querySelectorAll('[data-del-check-all]').forEach(btn => {
    btn.onclick = () => {
      const delId = btn.dataset.delCheckAll
      mutate(raw => {
        const del = raw.deliveries.find(d => d.id === delId)
        if (!del) return
        for (const it of del.items) {
          if (it.check !== 'diff') {
            it.check = 'ok'
            it.qtyReceived = it.qtySent
            it.note = ''
          }
        }
      })
      toast('Todos los productos marcados con ✓ · ya puedes confirmar recepción')
      rerender()
    }
  })

  // Verificación ✓ / ✕ en Mi Barra
  document.querySelectorAll('[data-del-check]').forEach(btn => {
    btn.onclick = () => {
      const [delId, idxStr, status] = btn.dataset.delCheck.split('|')
      const idx = parseInt(idxStr, 10)
      if (status === 'ok') {
        mutate(raw => {
          const del = raw.deliveries.find(d => d.id === delId)
          if (!del) return
          del.items[idx].check = 'ok'
          del.items[idx].qtyReceived = del.items[idx].qtySent
          del.items[idx].note = ''
        })
        rerender()
      } else {
        const del = view.deliveries.find(d => d.id === delId)
        const item = del?.items[idx]
        const prod = view.products.find(x => x.id === item?.product)
        formModal(`Reportar diferencia · ${prod?.name || ''}`, `
          <div class="notice full">José registró <strong>${fmt(item.qtySent)} unidades</strong> enviadas. Indica cuántas llegaron realmente para arrancar con el saldo físico exacto.</div>
          <label class="field">Cantidad real recibida<input name="qtyReceived" type="number" min="0" value="${item.qtyReceived ?? item.qtySent}" required></label>
          <label class="field">Observación para José<input name="note" value="${esc(item.note || '')}" placeholder="Ej: Faltó 1 botella en la caja" required></label>
        `, data => {
          mutate(raw => {
            const target = raw.deliveries.find(d => d.id === delId)
            target.items[idx].check = 'diff'
            target.items[idx].qtyReceived = Math.max(0, parseInt(data.qtyReceived, 10) || 0)
            target.items[idx].note = data.note.trim()
          })
          toast('Diferencia anotada. Se notificará a José al confirmar.')
          rerender()
        }, 'Guardar diferencia')
      }
    }
  })

  document.querySelectorAll('[data-confirm-delivery]').forEach(btn => {
    btn.onclick = () => {
      const del = view.deliveries.find(d => d.id === btn.dataset.confirmDelivery)
      if (del) openConfirmReceiptModal(view, del, rerender)
    }
  })

  // Modal de detalle por producto al tocar tarjeta
  document.querySelectorAll('[data-open-detail]').forEach(btn => {
    btn.onclick = () => {
      const [siteId, key] = btn.dataset.openDetail.split('|')
      const site = view.sites.find(s => s.id === siteId)
      const period = uiState.period || 'open'
      const shift = view.shifts.find(sh => sh.location === siteId && sh.status === period)
        || view.shifts.find(sh => sh.location === siteId)
      const rows = (shift?.summary.sheet || [])
        .filter(r => r.category === key || r.product === key)
        .sort((a, b) => {
          const sa = ((a.initial + a.in + a.buy + a.transferIn > 0 || (a.final ?? 0) > 0) ? 1000000 : 0) + Math.max(a.total || 0, a.final || 0)
          const sb = ((b.initial + b.in + b.buy + b.transferIn > 0 || (b.final ?? 0) > 0) ? 1000000 : 0) + Math.max(b.total || 0, b.final || 0)
          return sb - sa
        })
      modal(`${site.name} · ${rows.length === 1 ? rows[0].name : key}`, `
        <div class="table-wrap">
          <table>
            <thead><tr><th>Producto</th><th class="right">Inicial</th><th class="right">Actual</th><th class="right">Venta</th><th class="right">Valor</th></tr></thead>
            <tbody>
              ${rows.map(r => {
                const st = stockStatus(r.final, r.min, r.warn)
                const cls = st === 'low' ? 'bad' : st === 'mid' ? 'warn' : 'ok'
                return `<tr>
                  <td>
                    <div class="row" style="gap:10px;flex-wrap:nowrap">
                      ${productVisual(r, view.categories.indexOf(r.category))}
                      <div><strong>${esc(r.name)}</strong><div class="small muted">${esc(r.size)}</div></div>
                    </div>
                  </td>
                  <td class="right">${fmt(r.initial)}</td>
                  <td class="right"><strong class="${cls}">${fmt(r.final)}</strong></td>
                  <td class="right">${fmt(r.sold)}</td>
                  <td class="right money">${money(r.amount)}</td>
                </tr>`
              }).join('')}
            </tbody>
          </table>
        </div>`, true)
    }
  })
}

/* =====================================================================
   2. HOJA DE CIERRE (antes Hoja de Barra)
   ===================================================================== */
function renderBarAuditAlerts(view) {
  if (view.role !== 'bar') return ''
  const diffs = []
  for (const sh of view.shifts) {
    const audits = sh.audits || {}
    for (const [prodId, au] of Object.entries(audits)) {
      if (au.check === 'diff') {
        const p = view.products.find(x => x.id === prodId)
        diffs.push({ date: sh.date, prodName: p?.name || prodId, reported: sh.lines[prodId]?.final, actual: au.actualQty, note: au.note })
      }
    }
  }
  if (!diffs.length) return ''
  return `
    <div class="notice bad stack" style="gap:6px">
      <strong>Revisión de José: se encontraron ${diffs.length} diferencia(s) en tu cierre</strong>
      ${diffs.map(d => `<div class="small">• <strong>${esc(d.prodName)}</strong> (${dateShort(d.date)}): reportaste <strong>${fmt(d.reported)}</strong>, José encontró <strong>${fmt(d.actual)}</strong> — "${esc(d.note)}"</div>`).join('')}
    </div>`
}

export function renderSheetView(ctx) {
  const { view, uiState } = ctx
  const isAdmin = view.role === 'admin'
  const isBar = view.role === 'bar'

  // Para José (Admin), mostrar primero las 4 sedes para elegir qué cierre revisar
  if (isAdmin && !uiState.auditSelected) {
    const cards = view.sites.map(site => {
      const closedShift = getLatestShift(view.shifts, site.id, 'closed')
      const openShift = view.shifts.find(sh => sh.location === site.id && sh.status === 'open')
      const target = closedShift || openShift
      const manager = view.users.find(u => u.id === target?.user)
      const audits = Object.values(target?.audits || {})
      const okCount = audits.filter(a => a.check === 'ok').length
      const diffCount = audits.filter(a => a.check === 'diff').length
      const sm = target?.summary
      return `
        <article class="venue" style="--brand:${site.color};--back:${site.gradient}">
          <div class="venue-head">
            <h2>${esc(site.name)}</h2>
            <img class="venue-logo" src="../assets/logos/${esc(site.logo)}" alt="${esc(site.name)}">
          </div>
          <div class="tile-list">
            <div class="fin-tile"><div><small>Último cierre</small><strong>${target ? dateShort(target.date) : 'Sin cierre'}</strong></div><span class="tag ${closedShift ? 'ok' : 'warn'}">${closedShift ? 'Cerrado' : 'En curso'}</span></div>
            <div class="fin-tile"><div><small>Venta neta reportada</small><strong class="money">${money(sm?.netSales)}</strong></div><span class="small muted">${esc(manager?.name || '—')}</span></div>
            <div class="fin-tile"><div><small>Revisión física</small><strong>${okCount} ✓ · <span class="${diffCount ? 'bad' : 'muted'}">${diffCount} ✕</span></strong></div><span class="small muted">de ${view.products.length}</span></div>
          </div>
          <button type="button" class="btn primary" style="--role-color:${site.color};color:#090c14;width:100%" data-pick-audit-site="${esc(site.id)}">Revisar cierre de ${esc(site.name)} →</button>
        </article>`
    }).join('')

    return `
      <div class="stack">
        <div>
          <h1>Revisión de Cierres por Sede</h1>
          <p class="muted small">Selecciona una discoteca para revisar el conteo final reportado por su jefe de barra y marcar <strong>✓</strong> o <strong>✕</strong>.</p>
        </div>
        <div class="venues" style="--columns:4">${cards}</div>
      </div>`
  }

  const barLocs = view.locations.filter(l => l.kind === 'bar')
  if (!uiState.location || !barLocs.some(l => l.id === uiState.location)) {
    uiState.location = barLocs[0]?.id
  }
  const locShifts = view.shifts.filter(sh => sh.location === uiState.location)
  if (!uiState.shiftId || !locShifts.some(sh => sh.id === uiState.shiftId)) {
    uiState.shiftId = (isAdmin
      ? (getLatestShift(view.shifts, uiState.location, 'closed') || locShifts[locShifts.length - 1])
      : (locShifts.find(sh => sh.status === 'open') || locShifts[locShifts.length - 1])
    )?.id
  }
  const shift = locShifts.find(sh => sh.id === uiState.shiftId)
  const s = shift?.summary
  const editable = isBar && shift?.status === 'open'
  const transitHere = isBar ? view.transfers.filter(t => t.status === 'transit' && t.to === uiState.location) : []
  const audits = shift?.audits || {}
  const activeSheetRows = (s?.sheet || [])
    .filter(r => r.initial > 0 || r.in > 0 || r.buy > 0 || r.transferIn > 0 || r.transferOut > 0 || r.damage > 0 || r.gift > 0 || r.total > 0 || (r.final ?? 0) > 0)
    .sort((a, b) => {
      const catOrd = c => c === 'Cervezas' ? 1 : c === 'Licores' ? 2 : 3
      if (catOrd(a.category) !== catOrd(b.category)) return catOrd(a.category) - catOrd(b.category)
      return a.name.localeCompare(b.name, 'es')
    })
  const sheetMode = editable ? (uiState.sheetMode || 'fast') : 'list'
  const fastIdx = Math.max(0, Math.min(activeSheetRows.length - 1, Number(uiState.fastIdx || 0)))
  const fastRow = activeSheetRows[fastIdx] || null

  return `
    <div class="stack">
      ${renderBarAuditAlerts(view)}

      <div class="between">
        <div>
          ${isAdmin ? `<button type="button" class="btn sm ghost" id="btn-audit-back" style="margin-bottom:8px">← Volver a las barras</button>` : ''}
          <h1>${isAdmin ? `Revisión de Cierre · ${esc(view.sites.find(x => x.id === uiState.location)?.name || '')}` : 'Hoja de Cierre'}</h1>
          <p class="muted small">
            ${isAdmin
              ? 'Verifica físicamente lo que reportó el jefe de barra que quedó al cierre. Marca ✓ si coincide o ✕ para registrar la corrección y notificar a la barra.'
              : `Registra aquí el conteo final correspondiente a la jornada del ${shift ? dateShort(shift.date) : 'día'}.`}
          </p>
        </div>
        <div class="row">
          ${barLocs.length > 1 ? `
            <select id="sheet-loc" aria-label="Sede">
              ${barLocs.map(l => `<option value="${esc(l.id)}" ${l.id === uiState.location ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}
            </select>` : ''}
          <select id="sheet-shift" aria-label="Jornada">
            ${locShifts.map(sh => `<option value="${esc(sh.id)}" ${sh.id === shift?.id ? 'selected' : ''}>${dateShort(sh.date)} · ${sh.status === 'open' ? 'En curso' : 'Cerrada'}</option>`).join('')}
          </select>
          ${editable ? `<button type="button" class="btn primary" id="btn-add-move">${icon('plus', 16)} Registrar novedad</button>` : ''}
        </div>
      </div>

      ${transitHere.length ? `<div class="notice warn"><strong>Aviso antes de cerrar:</strong> Tienes ${transitHere.length} traslado(s) en tránsito hacia esta barra sin confirmar recepción. Confírmalos en la pestaña <strong>Traslados</strong> para que el cuadre no salga descuadrado.</div>` : ''}

      ${shift ? (isAdmin ? `
        <div class="notice">
          <strong>Revisión semanal simplificada:</strong> aquí solo ves lo que reportó el jefe de barra que quedó al cierre final. Marca <strong>✓</strong> si coincide físicamente o <strong>✕</strong> para anotar la diferencia. El informe completo (entradas, bajas, ventas y costos) está disponible en la pestaña <strong>Informes</strong>.
        </div>

        <div class="table-wrap compact-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Producto</th>
                <th class="right">Final reportado</th>
                <th class="right">Revisión José (✓ / ✕)</th>
              </tr>
            </thead>
            <tbody>
              ${activeSheetRows.map(r => {
                const au = audits[r.product]
                return `<tr>
                  <td>
                    <div class="verify-item-head">
                      ${productVisual(r, view.categories.indexOf(r.category))}
                      <div>
                        <strong>${esc(r.name)}</strong>
                        <div class="small muted">${esc(r.category)}</div>
                        ${au?.check === 'diff' ? `<div class="small bad">José encontró: <strong>${fmt(au.actualQty)}</strong> (${esc(au.note)})</div>` : ''}
                      </div>
                    </div>
                  </td>
                  <td class="right"><strong style="font-size:1.15rem">${fmt(r.final)}</strong> <span class="small muted">uds</span></td>
                  <td class="right">
                    <div class="row" style="justify-content:flex-end;gap:6px;flex-wrap:nowrap">
                      <button type="button" class="chk-btn yes ${au?.check === 'ok' ? 'active' : ''}" style="width:36px;height:36px" title="Coincide físicamente" data-audit-prod="${esc(r.product)}|ok">✓</button>
                      <button type="button" class="chk-btn no ${au?.check === 'diff' ? 'active' : ''}" style="width:36px;height:36px" title="No coincide · anotar corrección" data-audit-prod="${esc(r.product)}|diff">✕</button>
                    </div>
                  </td>
                </tr>`
              }).join('')}
            </tbody>
          </table>
        </div>
      ` : (activeSheetRows.length === 0 ? `
        <div class="notice warn">
          <strong>Aún no hay inventario ni movimientos para cerrar:</strong> esta barra está en 0. Cuando recibas inventario inicial o registres una entrada podrás llenar la Hoja de Cierre.
        </div>
      ` : (sheetMode === 'fast' && fastRow ? `
        <div class="panel stack" style="max-width:560px;margin:0 auto;gap:16px">
          <div class="between" style="flex-wrap:wrap;gap:8px">
            <span class="tag info">⚡ Conteo rápido · ${fastIdx + 1} de ${activeSheetRows.length}</span>
            <button type="button" class="btn sm ghost" id="btn-sheet-mode">📋 Ver lista completa (${activeSheetRows.length})</button>
          </div>
          <span class="track" style="height:6px"><span style="width:${Math.round(((fastIdx + 1) / activeSheetRows.length) * 100)}%"></span></span>

          <div class="stack" style="align-items:center;text-align:center;gap:10px;padding:8px 0">
            <div style="width:96px;height:96px;display:flex;align-items:center;justify-content:center">
              ${fastRow.image
                ? `<img src="../assets/productos/${esc(String(fastRow.image).replace(/\.png$/i, '.webp'))}" alt="${esc(fastRow.name)}" style="max-width:96px;max-height:96px;object-fit:contain">`
                : productVisual(fastRow, view.categories.indexOf(fastRow.category))}
            </div>
            <div>
              <div class="small muted" style="text-transform:uppercase;letter-spacing:.06em">${esc(fastRow.category)}</div>
              <h2 style="font-size:1.4rem;margin-top:2px">${esc(fastRow.name)}</h2>
              <div class="small muted" style="margin-top:4px">Disponible en sistema: <strong style="color:#fff">${fmt(fastRow.total)} uds</strong></div>
            </div>
            ${fastRow.issue ? `<div class="notice bad small" style="width:100%">Supera el disponible (${fmt(fastRow.total)} uds). Corrige antes de seguir.</div>` : ''}
            <div class="row" style="gap:12px;align-items:center;justify-content:center;margin-top:4px">
              <button type="button" class="btn ghost" data-step-prod="${esc(fastRow.product)}|-1" style="width:56px;height:56px;font-size:1.5rem">−</button>
              <input type="text" inputmode="numeric" id="fast-count-input" class="inline-num ${fastRow.issue ? 'input-invalid' : ''}" data-final-prod="${esc(fastRow.product)}" value="${fastRow.final ?? ''}" placeholder="0" style="width:128px;height:60px;font-size:1.85rem;font-weight:800;text-align:center">
              <button type="button" class="btn ghost" data-step-prod="${esc(fastRow.product)}|1" style="width:56px;height:56px;font-size:1.5rem">+</button>
            </div>
            <div class="small muted">Digita cuántas unidades <strong>quedaron físicamente</strong> en barra (o 0 si se acabó)</div>
          </div>

          <div class="between" style="gap:10px;padding-top:8px;border-top:1px solid var(--line)">
            <button type="button" class="btn ghost" id="btn-fast-prev" ${fastIdx === 0 ? 'disabled' : ''}>← Anterior</button>
            ${fastIdx < activeSheetRows.length - 1
              ? `<button type="button" class="btn primary" id="btn-fast-next" style="min-width:150px">Siguiente →</button>`
              : `<button type="button" class="btn ok-btn" id="btn-sheet-finish">✓ Ver Cuadre y Finalizar →</button>`}
          </div>
          <div class="between" style="gap:8px;flex-wrap:wrap">
            <button type="button" class="btn sm ghost" id="btn-sheet-back-bar">← Volver a Mi Barra</button>
            ${fastIdx < activeSheetRows.length - 1 ? `<button type="button" class="btn sm ghost" id="btn-sheet-finish">Saltar al Cuadre →</button>` : ''}
          </div>
        </div>
      ` : `
        <div class="between" style="margin-bottom:4px;flex-wrap:wrap;gap:8px">
          <input type="search" id="sheet-search" class="search-input" placeholder="🔎 Buscar producto (ej: corona, old parr, agua)..." value="${esc(uiState.sheetQuery || '')}">
          <div class="row" style="gap:8px">
            ${editable ? `<button type="button" class="btn sm primary" id="btn-sheet-mode">⚡ Conteo rápido (1 por 1)</button>` : ''}
            <span class="small muted">Solo productos con movimiento (${activeSheetRows.length})</span>
          </div>
        </div>

        <div class="table-wrap compact-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Producto</th>
                <th class="right">Final (cierre)</th>
              </tr>
            </thead>
            <tbody>
              ${activeSheetRows
                .filter(r => !uiState.sheetQuery || r.name.toLowerCase().includes(uiState.sheetQuery.toLowerCase()) || r.category.toLowerCase().includes(uiState.sheetQuery.toLowerCase()))
                .map(r => {
                const st = stockStatus(r.final, r.min, r.warn)
                const cls = st === 'low' ? 'bad' : st === 'mid' ? 'warn' : 'ok'
                const displayVal = r.final ?? ''
                return `<tr>
                  <td>
                    <div class="verify-item-head">
                      ${productVisual(r, view.categories.indexOf(r.category))}
                      <div>
                        <strong>${esc(r.name)}</strong>
                        <div class="small muted">${esc(r.category)} · Disp: ${fmt(r.total)}</div>
                        ${r.issue ? `<div class="small bad">Supera disponible (${fmt(r.total)} uds)</div>` : ''}
                        ${r.total > 0 && r.final == null ? `<div class="small warn">Pendiente de contar</div>` : ''}
                      </div>
                    </div>
                  </td>
                  <td class="right">
                    ${editable
                      ? `<div class="stepper">
                          <button type="button" class="step-btn" data-step-prod="${esc(r.product)}|-1" aria-label="Restar 1">−</button>
                          <input type="text" inputmode="numeric" class="inline-num ${r.issue ? 'input-invalid' : ''}" data-final-prod="${esc(r.product)}" value="${displayVal}" placeholder="Final">
                          <button type="button" class="step-btn" data-step-prod="${esc(r.product)}|1" aria-label="Sumar 1">+</button>
                        </div>`
                      : `<strong class="${cls}">${fmt(r.final)}</strong>`}
                  </td>
                </tr>`
              }).join('')}
            </tbody>
          </table>
        </div>
        ${editable ? `
          <div class="between" style="max-width:760px;padding-top:8px">
            <button type="button" class="btn ghost" id="btn-sheet-back-bar">← Volver a Mi Barra</button>
            <button type="button" class="btn primary" id="btn-sheet-finish">Ver Cuadre y Finalizar Cierre →</button>
          </div>` : ''}
      `))) : '<div class="empty">No hay jornadas registradas para esta barra.</div>'}
    </div>`
}

export function bindSheetEvents(ctx) {
  const { view, uiState, rerender } = ctx
  document.querySelectorAll('[data-pick-audit-site]').forEach(btn => {
    btn.onclick = () => {
      uiState.location = btn.dataset.pickAuditSite
      uiState.auditSelected = true
      uiState.shiftId = null
      rerender()
    }
  })
  const backBtn = document.getElementById('btn-audit-back')
  if (backBtn) backBtn.onclick = () => { uiState.auditSelected = false; rerender() }

  const sheetBackBar = document.getElementById('btn-sheet-back-bar')
  if (sheetBackBar) sheetBackBar.onclick = () => { uiState.tab = 'mi-barra'; history.replaceState(null, '', '#mi-barra'); rerender() }
  const sheetFinish = document.getElementById('btn-sheet-finish')
  if (sheetFinish) {
    sheetFinish.onclick = () => {
      const curShift = view.shifts.find(sh => sh.id === uiState.shiftId)
      const empties = (curShift?.summary?.sheet || []).filter(r => (r.initial > 0 || r.total > 0 || r.in > 0 || r.buy > 0 || r.transferIn > 0 || r.transferOut > 0 || r.damage > 0 || r.gift > 0) && r.final == null)
      if (empties.length) {
        return toast(`Falta contar: ${empties.map(r => r.name).slice(0, 3).join(', ')}. Escribe el conteo final (o 0 si se acabó).`, true)
      }
      const negs = (curShift?.summary?.sheet || []).filter(r => r.issue)
      if (negs.length) {
        return toast(`Corrige antes de seguir: ${negs.map(r => r.name).slice(0, 3).join(', ')} tiene(n) conteo final mayor al disponible.`, true)
      }
      const pendingIn = (view.transfers || []).filter(t => t.status === 'transit' && t.to === uiState.location)
      if (pendingIn.length) {
        return toast(`Tienes ${pendingIn.length} traslado(s) en camino sin confirmar. Confírmalos primero en Mi Barra.`, true)
      }
      uiState.tab = 'caja'
      history.replaceState(null, '', '#caja')
      rerender()
    }
  }

  const locEl = document.getElementById('sheet-loc')
  const shEl = document.getElementById('sheet-shift')
  if (locEl) locEl.onchange = e => { uiState.location = e.target.value; uiState.shiftId = null; rerender() }
  if (shEl) shEl.onchange = e => { uiState.shiftId = e.target.value; rerender() }

  const searchEl = document.getElementById('sheet-search')
  if (searchEl) {
    searchEl.oninput = e => {
      uiState.sheetQuery = e.target.value
      const pos = searchEl.selectionStart
      rerender()
      const next = document.getElementById('sheet-search')
      if (next) { next.focus(); next.setSelectionRange(pos, pos) }
    }
  }

  const updateFinalQty = (prodId, val) => {
    let alertInfo = null
    mutate((raw, { nowIso }) => {
      const sh = raw.shifts.find(x => x.id === uiState.shiftId)
      if (!sh) return
      sh.lines[prodId].final = val
      sh.lines[prodId].at = nowIso()
      if (val != null && raw.stock[sh.location]?.[prodId]) {
        raw.stock[sh.location][prodId].qty = val
        raw.stock[sh.location][prodId].at = nowIso()
        const p = raw.products.find(x => x.id === prodId)
        if (p && val <= p.min) {
          const site = SITES.find(s => s.id === sh.location)
          alertInfo = { site: site?.name || sh.location, product: p.name, qty: val, min: p.min }
        }
      }
    })
    if (alertInfo) {
      sendCriticalAlert({
        title: `⚠️ Stock crítico · ${alertInfo.site}`,
        body: `${alertInfo.product} quedó en ${alertInfo.qty} uds (mínimo ${alertInfo.min}).`,
        tag: `vb-crit-${prodId}`
      })
    }
  }

  const sheetModeBtn = document.getElementById('btn-sheet-mode')
  if (sheetModeBtn) {
    sheetModeBtn.onclick = () => {
      uiState.sheetMode = (uiState.sheetMode || 'fast') === 'fast' ? 'list' : 'fast'
      rerender()
    }
  }
  const fastPrev = document.getElementById('btn-fast-prev')
  if (fastPrev) {
    fastPrev.onclick = () => {
      uiState.fastIdx = Math.max(0, Number(uiState.fastIdx || 0) - 1)
      rerender()
    }
  }
  const fastNext = document.getElementById('btn-fast-next')
  if (fastNext) {
    fastNext.onclick = () => {
      const inp = document.getElementById('fast-count-input')
      if (inp) {
        const parsed = parseStrictQty(inp.value)
        if (!parsed.ok) return toast('Dato inválido: solo números enteros positivos (0 o mayor).', true)
        updateFinalQty(inp.dataset.finalProd, parsed.empty ? 0 : parsed.value)
      }
      uiState.fastIdx = Number(uiState.fastIdx || 0) + 1
      rerender()
    }
  }
  const fastInp = document.getElementById('fast-count-input')
  if (fastInp) {
    fastInp.onkeydown = e => {
      if (e.key === 'Enter') {
        e.preventDefault()
        const nxt = document.getElementById('btn-fast-next') || document.getElementById('btn-sheet-finish')
        if (nxt) nxt.click()
      }
    }
  }

  document.querySelectorAll('[data-step-prod]').forEach(btn => {
    btn.onclick = () => {
      const [prodId, deltaStr] = btn.dataset.stepProd.split('|')
      const delta = parseInt(deltaStr, 10)
      const shift = view.shifts.find(x => x.id === uiState.shiftId)
      const cur = Number(shift?.lines[prodId]?.final ?? 0)
      const nextFinal = Math.max(0, cur + delta)
      haptic(20)
      updateFinalQty(prodId, nextFinal)
      rerender()
    }
  })

  document.querySelectorAll('[data-final-prod]').forEach(inp => {
    inp.onchange = () => {
      const parsed = parseStrictQty(inp.value)
      if (!parsed.ok) {
        inp.classList.add('input-invalid')
        return toast('Dato inválido: solo se permiten números enteros positivos (0 o mayor). No uses negativos ni letras.', true)
      }
      inp.classList.remove('input-invalid')
      updateFinalQty(inp.dataset.finalProd, parsed.empty ? null : parsed.value)
      toast('Conteo de cierre actualizado')
      rerender()
    }
  })

  // Revisión física de José (✓ / ✕) sobre el cierre reportado por la barra
  document.querySelectorAll('[data-audit-prod]').forEach(btn => {
    btn.onclick = () => {
      const [prodId, status] = btn.dataset.auditProd.split('|')
      const shift = view.shifts.find(x => x.id === uiState.shiftId)
      const prod = view.products.find(p => p.id === prodId)
      if (!shift) return
      if (status === 'ok') {
        mutate((raw, { nowIso }) => {
          const sh = raw.shifts.find(x => x.id === shift.id)
          sh.audits ??= {}
          sh.audits[prodId] = { check: 'ok', actualQty: sh.lines[prodId]?.final ?? 0, note: '', at: nowIso(), by: view.me.id }
        })
        toast(`${prod?.name || 'Producto'} verificado ✓`)
        rerender()
      } else {
        const reported = shift.lines[prodId]?.final ?? 0
        const prev = shift.audits?.[prodId]
        formModal(`Reportar diferencia en cierre · ${prod?.name || ''}`, `
          <div class="notice full">La barra reportó <strong>${fmt(reported)} unidades</strong> al cierre. Indica cuántas encontraste físicamente y qué pasó. Esto le aparecerá al jefe de barra.</div>
          <label class="field">Cantidad real encontrada<input name="actualQty" type="text" inputmode="numeric" value="${prev?.actualQty ?? reported}" required></label>
          <label class="field">¿Qué pasó? (motivo)<input name="note" value="${esc(prev?.note || '')}" placeholder="Ej: Faltan 2 botellas en nevera" required></label>
        `, data => {
          const parsed = parseStrictQty(data.actualQty)
          if (!parsed.ok || parsed.empty) throw new Error('Ingresa un número entero positivo (sin negativos ni letras).')
          mutate((raw, { nowIso }) => {
            const sh = raw.shifts.find(x => x.id === shift.id)
            sh.audits ??= {}
            sh.audits[prodId] = { check: 'diff', actualQty: parsed.value, note: data.note.trim(), at: nowIso(), by: view.me.id }
          })
          toast('Diferencia registrada y notificada al jefe de barra')
          rerender()
        }, 'Guardar corrección')
      }
    }
  })

  document.querySelectorAll('[data-method-prod]').forEach(sel => {
    sel.onchange = () => {
      const prodId = sel.dataset.methodProd
      mutate(raw => {
        const sh = raw.shifts.find(x => x.id === uiState.shiftId)
        if (sh) sh.lines[prodId].method = sel.value
      })
      toast('Método de conteo actualizado')
      rerender()
    }
  })

  const addBtn = document.getElementById('btn-add-move')
  if (addBtn) {
    addBtn.onclick = () => openQuickMoveModal(view, uiState.location, uiState.shiftId, 'damage', rerender, false)
  }
}

/* =====================================================================
   3. TRASLADOS DIRECTOS BARRA -> BARRA (sin bloqueo de aprobación)
   ===================================================================== */
export function renderTransfersView(ctx) {
  const { view } = ctx
  const isAdmin = view.role === 'admin'
  const canSend = view.role === 'bar' // Solo los jefes de barra registran traslados; José solo consulta notificaciones
  const allLocs = [...view.allBarLocations, ...view.locations]
  const locName = id => allLocs.find(l => l.id === id)?.name || id
  const prodName = id => view.products.find(p => p.id === id)?.name || id
  const userName = id => view.users.find(u => u.id === id)?.name || '—'

  return `
    <div class="stack">
      <div class="between">
        <div>
          <h1>Traslados entre barras</h1>
          <p class="muted small">
            ${isAdmin
              ? 'Notificaciones y trazabilidad en vivo de traslados entre sedes (no requieren tu aprobación para no frenar la noche).'
              : 'Registra aquí cuando envíes producto a otra sede o confirma con ✓ cuando recibas un envío.'}
          </p>
        </div>
        ${canSend ? `<button type="button" class="btn primary" id="btn-new-transfer">${icon('send', 16)} Traslado (Enviar / Pedir)</button>` : ''}
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Producto</th>
              <th class="right">Cant.</th>
              <th>Origen → Destino</th>
              <th>Motivo</th>
              <th>Estado</th>
              <th class="right">Acción</th>
            </tr>
          </thead>
          <tbody>
            ${view.transfers.length ? view.transfers.map(t => {
              const st = TRANSFER_LABELS[t.status] || { txt: t.status, cls: '' }
              const isDest = view.me.locations.includes(t.to)
              const isOrigin = view.me.locations.includes(t.from)
              let actionBtn = `<span class="small ok">✓ Recibido ${t.receivedAt ? '· ' + timeShort(t.receivedAt) : ''}</span>`
              if (t.status === 'cancelled') {
                actionBtn = `<span class="small bad">↩ Devuelto ${t.cancelledAt ? '· ' + timeShort(t.cancelledAt) : ''}${t.cancelReason ? ' · ' + esc(t.cancelReason) : ''}</span>`
              } else if (t.status === 'requested') {
                actionBtn = !isAdmin && !isDest
                  ? `<button type="button" class="btn sm primary" data-tr-fulfill="${esc(t.id)}">Enviar desde mi barra →</button>`
                  : '<span class="small info">Esperando barra con stock</span>'
              } else if (t.status === 'transit') {
                actionBtn = isDest
                  ? `<button type="button" class="btn sm ok-btn" data-tr-receive="${esc(t.id)}">${icon('check', 14)} Confirmar que llegó</button>`
                  : (!isAdmin && isOrigin
                    ? `<button type="button" class="btn sm ghost" data-tr-cancel="${esc(t.id)}">↩ Regresó / Cancelar envío</button>`
                    : '<span class="small warn">Esperando confirmación en sede destino</span>')
              }
              return `<tr>
                <td>
                  <div class="row" style="gap:10px;flex-wrap:nowrap">
                    ${productVisual(view.products.find(x => x.id === t.product), 0)}
                    <div><strong>${esc(prodName(t.product))}</strong><div class="small muted">${t.status === 'requested' ? `Pidió: ${esc(userName(t.requestedBy))}` : `Envió: ${esc(userName(t.sentBy))}`}</div></div>
                  </div>
                </td>
                <td class="right"><strong>${fmt(t.qty)}</strong></td>
                <td>${t.from ? esc(locName(t.from)) : '<span class="info">Otras barras</span>'} <span class="muted">→</span> <strong>${esc(locName(t.to))}</strong></td>
                <td class="small muted">${esc(t.reason)}</td>
                <td><span class="tag ${st.cls}">${st.txt}</span></td>
                <td class="right">${actionBtn}</td>
              </tr>`
            }).join('') : '<tr><td colspan="6" class="empty">No hay traslados registrados.</td></tr>'}
          </tbody>
        </table>
      </div>

      ${isAdmin && (view.deliveries || []).length ? `
        <div class="panel stack">
          <h2>Entregas de inventario inicial (enviadas con +)</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Sede</th><th>Hora</th><th>Productos</th><th>Estado en barra</th></tr></thead>
              <tbody>
                ${view.deliveries.map(d => {
                  const st = d.status === 'verified' ? { txt: 'Verificada ✓', cls: 'ok' }
                    : d.status === 'discrepancy' ? { txt: 'Con diferencia ✕', cls: 'bad' }
                    : { txt: 'Pendiente en barra', cls: 'warn' }
                  const summary = d.items.map(it => {
                    const p = view.products.find(x => x.id === it.product)?.name || it.product
                    return it.check === 'diff' ? `${p}: ${it.qtySent}→${it.qtyReceived} (${it.note})` : `${p} ×${it.qtySent}`
                  }).join(' · ')
                  return `<tr>
                    <td><strong>${esc(locName(d.location))}</strong></td>
                    <td class="small muted">${timeShort(d.sentAt)}</td>
                    <td class="small">${esc(summary)}</td>
                    <td><span class="tag ${st.cls}">${st.txt}</span></td>
                  </tr>`
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>` : ''}
    </div>`
}

export function bindTransfersEvents(ctx) {
  const { view, rerender } = ctx
  const newBtn = document.getElementById('btn-new-transfer')
  if (newBtn) {
    newBtn.onclick = () => openTransferActionChooser(view, rerender)
  }

  document.querySelectorAll('[data-tr-fulfill]').forEach(btn => {
    btn.onclick = () => fulfillTransferRequest(view, btn.dataset.trFulfill, rerender)
  })

  document.querySelectorAll('[data-tr-receive]').forEach(btn => {
    btn.onclick = () => confirmReceiveTransfer(view, btn.dataset.trReceive, rerender)
  })

  document.querySelectorAll('[data-tr-cancel]').forEach(btn => {
    btn.onclick = () => cancelOutgoingTransfer(view, btn.dataset.trCancel, rerender)
  })
}

/* =====================================================================
   4. CAJA, CUADRE Y REMESAS (con cápsulas clickeables de detalle)
   ===================================================================== */
function openCashDetailCapsule(view, shift, kind) {
  const site = view.sites.find(s => s.id === shift.location)
  const siteLabel = site?.name || shift.location
  const c = shift.cash || {}

  if (kind === 'voucher') {
    modal(`Detalle de Datáfono · ${siteLabel}`, `
      <div class="stack">
        <div class="detail-capsule">
          <div class="between">
            <strong>Total Datáfono reportado</strong>
            <strong class="money ok">${money(c.voucher || 0)}</strong>
          </div>
          <div class="small muted">Sede: <strong>${esc(siteLabel)}</strong> · Jornada: <strong>${dateShort(shift.date)}</strong></div>
        </div>
        ${c.voucherProofImage ? `
          <div class="stack" style="gap:6px">
            <div class="eyebrow">Foto de la tirilla / cierre de datáfono</div>
            <img class="proof-img" src="${esc(c.voucherProofImage)}" alt="Comprobante de datáfono">
          </div>` : `<div class="notice warn">No se adjuntó foto de la tirilla del datáfono en esta jornada.</div>`}
      </div>`)
  } else if (kind === 'payroll') {
    const list = c.payroll || []
    modal(`Detalle de Nómina · ${siteLabel}`, `
      <div class="stack">
        <div class="small muted">Sede: <strong>${esc(siteLabel)}</strong> · Jornada: <strong>${dateShort(shift.date)}</strong></div>
        ${list.length ? list.map(item => `
          <div class="detail-capsule">
            <div class="between">
              <strong>${esc(item.beneficiary)}</strong>
              <strong class="money warn">${money(item.amount)}</strong>
            </div>
            <div class="small muted">Cargo / función: <strong>${esc(item.role || 'Personal turno')}</strong></div>
            <div class="small muted">Pagado desde: <strong>${esc(siteLabel)}</strong> (${esc(item.method || 'Caja barra')}) · Por: <strong>${esc(item.paidBy || 'Jefe de barra')}</strong></div>
            <div class="small muted">Cuándo: <strong>${dateShort(item.date || shift.date)} · ${esc(item.time || 'En turno')}</strong></div>
          </div>`).join('') : '<div class="empty">No hubo pagos de nómina en esta jornada.</div>'}
      </div>`)
  } else if (kind === 'discounts') {
    const list = c.discounts || []
    modal(`Detalle de Descuentos · ${siteLabel}`, `
      <div class="stack">
        ${list.length ? list.map(item => `
          <div class="detail-capsule">
            <div class="between">
              <strong>${esc(item.reason)}</strong>
              <strong class="money warn">${money(item.amount)}</strong>
            </div>
            <div class="small muted">Autorizado por: <strong>${esc(item.authorizedBy || '—')}</strong></div>
            <div class="small muted">Sede: <strong>${esc(siteLabel)}</strong> · Cuándo: <strong>${dateShort(item.date || shift.date)} · ${esc(item.time || 'En turno')}</strong></div>
          </div>`).join('') : '<div class="empty">No hubo descuentos registrados en esta jornada.</div>'}
      </div>`)
  } else if (kind === 'expenses') {
    const list = c.expenses || []
    modal(`Gastos internos de barra · ${siteLabel}`, `
      <div class="stack">
        <div class="small muted">Compras y gastos operativos pagados desde la barra (papel higiénico, hielo, limones, insumos, etc.).</div>
        ${list.length ? list.map(item => `
          <div class="detail-capsule">
            <div class="between">
              <strong>${esc(item.concept || 'Gasto operativo')}</strong>
              <strong class="money warn">${money(item.amount)}</strong>
            </div>
            <div class="small muted">Pagado desde: <strong>${esc(item.method || 'Efectivo caja barra')}</strong> · Autorizó: <strong>${esc(item.authorizedBy || '—')}</strong></div>
            <div class="small muted">Registró: <strong>${esc(item.registeredBy || 'Jefe de barra')}</strong> · Cuándo: <strong>${dateShort(item.date || shift.date)} · ${esc(item.time || 'En turno')}</strong></div>
            ${item.proofImage ? `<img class="proof-img" style="margin-top:6px;max-height:220px" src="${esc(item.proofImage)}" alt="Recibo de gasto">` : ''}
          </div>`).join('') : '<div class="empty">No hubo gastos internos registrados en esta jornada.</div>'}
      </div>`)
  } else if (kind === 'reservations') {
    const list = c.reservations || []
    modal(`Reservas y Abonos Adelantados · ${siteLabel}`, `
      <div class="stack">
        <div class="small muted">Pagos recibidos por adelantado (fuera de la caja de la barra) que se redimen en productos durante la noche.</div>
        ${list.length ? list.map(item => `
          <div class="detail-capsule">
            <div class="between">
              <strong>${esc(item.client || 'Reserva')}</strong>
              <strong class="money info">${money(item.amount)}</strong>
            </div>
            ${item.note ? `<div class="small muted">${esc(item.note)}</div>` : ''}
            <div class="small muted">Confirmó / recibió abono: <strong>${esc(item.authorizedBy || 'Administración')}</strong>${item.registeredBy ? ` · Registró: <strong>${esc(item.registeredBy)}</strong>` : ''}</div>
            <div class="small muted">Cuándo: <strong>${dateShort(item.date || shift.date)} · ${esc(item.time || 'En turno')}</strong></div>
          </div>`).join('') : '<div class="empty">No hay reservas ni abonos registrados en esta jornada.</div>'}
      </div>`)
  } else if (kind === 'receivables') {
    const list = c.receivables || []
    modal(`Cuentas por cobrar · ${siteLabel}`, `
      <div class="stack">
        ${list.length ? list.map(item => `
          <div class="detail-capsule">
            <div class="between">
              <div class="row" style="gap:8px">
                <strong>${esc(item.debtor)}</strong>
                ${item.creditType === 'payroll_deduction' ? `<span class="tag warn">Descuento Nómina</span>` : item.creditType === 'client_credit' ? `<span class="tag info">Cliente</span>` : ''}
              </div>
              <strong class="money bad">${money(item.amount)}</strong>
            </div>
            <div class="small muted">${esc(item.note || 'Saldo pendiente')}</div>
            <div class="small muted">Autorizó: <strong>${esc(item.authorizedBy || '—')}</strong>${item.registeredBy ? ` · Registró: <strong>${esc(item.registeredBy)}</strong>` : ''} · Cuándo: <strong>${dateShort(item.date || shift.date)} · ${esc(item.time || 'En turno')}</strong></div>
            ${item.proofImage ? `<img class="proof-img" style="margin-top:6px;max-height:220px" src="${esc(item.proofImage)}" alt="Foto soporte cartera">` : ''}
          </div>`).join('') : '<div class="empty">No hay cuentas por cobrar ni consumos internos en esta jornada.</div>'}
      </div>`)
  } else if (kind === 'transfers') {
    const list = c.transfers || []
    modal(`Transferencias de barra · Barra ${siteLabel}`, `
      <div class="stack">
        <div class="small muted">Origen: <strong>Barra ${esc(siteLabel)}</strong> · Jornada: <strong>${dateShort(shift.date)}</strong></div>
        ${list.length ? list.map(item => `
          <div class="detail-capsule">
            <div class="between">
              <span><strong>Barra ${esc(siteLabel)}</strong> · <code>${esc(item.reference)}</code></span>
              <strong class="money ok">${money(item.amount)}</strong>
            </div>
            <div class="small muted">Hora: <strong>${esc(item.time || '—')}</strong> · Destino: <strong>Cuenta Dayana Torres</strong></div>
          </div>`).join('') : '<div class="empty">Sin transferencias registradas en esta barra.</div>'}
        ${shift.cash?.remittance?.proofImage ? `
          <div class="stack" style="gap:6px">
            <div class="eyebrow">Comprobante de remesa adjunto</div>
            <img class="proof-img" src="${esc(shift.cash.remittance.proofImage)}" alt="Comprobante de transferencia">
          </div>` : ''}
      </div>`)
  }
}

export function renderCashView(ctx) {
  const { view, uiState } = ctx
  const barLocs = view.locations.filter(l => l.kind === 'bar')
  if (!uiState.location || !barLocs.some(l => l.id === uiState.location)) {
    uiState.location = barLocs[0]?.id
  }
  const locShifts = view.shifts.filter(sh => sh.location === uiState.location)
  if (!uiState.shiftId || !locShifts.some(sh => sh.id === uiState.shiftId)) {
    uiState.shiftId = (view.role === 'bar'
      ? (locShifts.find(sh => sh.status === 'open') || locShifts[locShifts.length - 1])
      : (getLatestShift(view.shifts, uiState.location, 'closed') || locShifts[locShifts.length - 1])
    )?.id
  }
  const shift = locShifts.find(sh => sh.id === uiState.shiftId)
  const s = shift?.summary
  // Solo el jefe de barra registra arqueo, transferencias y declara remesa; Admin solo consulta
  const isBarView = view.role === 'bar'
  const canEditCash = isBarView && shift?.status === 'open'
  const canConfirmBank = view.role === 'owner'
  const rem = REMIT_LABEL(s?.remittance)

  return `
    <div class="stack">
      <div class="between">
        <div>
          <h1>Caja, cuadre y remesa a Dayana</h1>
          <p class="muted small">Pulsa cualquier renglón con <strong>Ver detalle</strong> para abrir la cápsula con quién, cuándo y desde qué barra.</p>
        </div>
        <div class="row">
          ${barLocs.length > 1 ? `
            <select id="cash-loc" aria-label="Sede">
              ${barLocs.map(l => `<option value="${esc(l.id)}" ${l.id === uiState.location ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}
            </select>` : ''}
          <select id="cash-shift" aria-label="Jornada">
            ${locShifts.map(sh => `<option value="${esc(sh.id)}" ${sh.id === shift?.id ? 'selected' : ''}>${dateShort(sh.date)} · ${sh.status === 'open' ? 'En curso' : 'Cerrada'}</option>`).join('')}
          </select>
        </div>
      </div>

      ${shift ? `
        ${!isBarView ? `
          <div class="cuadre-verdict ${Math.abs(s.diff) < 1000 ? 'ok' : s.diff < 0 ? 'bad' : 'warn'}" id="cuadre-verdict-box">
            <div>
              <div class="eyebrow">${Math.abs(s.diff) < 1000 ? 'Veredicto de cuadre' : s.diff < 0 ? 'Descuadre detectado' : 'Sobrante en caja'}</div>
              <strong style="font-size:1.15rem">${Math.abs(s.diff) < 1000 ? '✓ BARRA CUADRADA' : s.diff < 0 ? `⚠ FALTAN ${money(Math.abs(s.diff))} POR SOPORTAR` : `ℹ SOBRANTE DE ${money(s.diff)}`}</strong>
              <div class="small muted">Venta esperada: ${money(s.expectedCollection)} · Total soportado (Efectivo + Datáfono + Transf. + Nómina): ${money(s.collected)}</div>
            </div>
            <span class="tag ${Math.abs(s.diff) < 1000 ? 'ok' : s.diff < 0 ? 'bad' : 'warn'}">${s.diff >= 0 ? '+' : ''}${money(s.diff)}</span>
          </div>` : ''}

        <div class="grid4">
          <div class="metric"><span>Venta neta</span><strong class="money">${money(s.netSales)}</strong><small>Bruta ${money(s.gross)} − Desc. ${money(s.discounts)}</small></div>
          <div class="metric"><span>Total soportado</span><strong class="money info">${money(s.collected)}</strong><small>Efectivo + Datáfono + Transf. barra</small></div>
          <div class="metric"><span>Diferencia</span><strong class="money ${Math.abs(s.diff) < 1000 ? 'ok' : 'bad'}">${s.diff >= 0 ? '+' : ''}${money(s.diff)}</strong><small>${Math.abs(s.diff) < 1000 ? 'Cuadrado' : 'Requiere revisión'}</small></div>
          <div class="metric highlight"><span>Remesa a Dayana</span><strong class="money warn">${money(s.transferBalanceDue)}</strong><small><span class="tag ${rem.cls}">${rem.txt}</span></small></div>
        </div>

        <div class="${isBarView ? 'stack' : 'grid2'}">
          <div class="panel stack">
            <div class="between" style="flex-wrap:wrap;gap:8px">
              <h2>Desglose de recaudos</h2>
              ${canEditCash ? `
                <div class="row" style="gap:6px;flex-wrap:wrap">
                  <button type="button" class="btn sm" id="btn-add-payroll">${icon('plus', 14)} Pago nómina</button>
                  <button type="button" class="btn sm" id="btn-add-reservation">${icon('plus', 14)} Reserva / Abono</button>
                  <button type="button" class="btn sm" id="btn-add-expense">${icon('plus', 14)} Gasto</button>
                  ${shift.cash.closureRegistered ? `<button type="button" class="btn sm ghost" id="btn-correct-cash">✎ Corregir valor</button>` : ''}
                </div>` : ''}
            </div>
            <div class="table-wrap">
              <table>
                <tbody>
                  <tr class="clickable-row" data-cash-detail="voucher">
                    <td>Datáfono (equipo empresarial)<span class="capsule-pill">Ver detalle</span></td>
                    <td class="right money"><strong>${money(s.voucher)}</strong></td>
                  </tr>
                  <tr class="clickable-row" data-cash-detail="transfers">
                    <td>Transferencias de barras (${(shift.cash.transfers || []).length})<span class="capsule-pill">Ver detalle</span></td>
                    <td class="right money"><strong>${money(s.transfersTotal)}</strong></td>
                  </tr>
                  <tr><td>Efectivo contado (sin base)</td><td class="right money"><strong>${money(s.cashCounted)}</strong></td></tr>
                  <tr class="clickable-row" data-cash-detail="reservations">
                    <td>Reservas / Abonos adelantados (${(shift.cash.reservations || []).length})<span class="capsule-pill">Ver detalle</span></td>
                    <td class="right money info"><strong>${money(s.reservations || 0)}</strong></td>
                  </tr>
                  <tr class="clickable-row" data-cash-detail="discounts">
                    <td>Descuentos autorizados<span class="capsule-pill">Ver detalle</span></td>
                    <td class="right money warn"><strong>${money(s.discounts)}</strong></td>
                  </tr>
                  <tr class="clickable-row" data-cash-detail="payroll">
                    <td>Nómina pagada en turno (${(shift.cash.payroll || []).length})<span class="capsule-pill">Ver detalle</span></td>
                    <td class="right money"><strong>${money(s.payroll)}</strong></td>
                  </tr>
                  <tr class="clickable-row" data-cash-detail="expenses">
                    <td>Gastos internos de barra (${(shift.cash.expenses || []).length})<span class="capsule-pill">Ver detalle</span></td>
                    <td class="right money warn"><strong>${money(s.expenses || 0)}</strong></td>
                  </tr>
                  <tr class="clickable-row" data-cash-detail="receivables">
                    <td>Cuentas por cobrar (cartera)<span class="capsule-pill">Ver detalle</span></td>
                    <td class="right money"><strong>${money(s.receivables)}</strong></td>
                  </tr>
                </tbody>
              </table>
            </div>
            ${shift.cash.note ? `<div class="notice warn"><strong>Observación:</strong> ${esc(shift.cash.note)}</div>` : ''}
          </div>

          ${!isBarView ? `
          <div class="panel stack">
            <h2>Remesa a cuenta de Dayana</h2>
            ${s.remittance.confirmed
              ? `<div class="notice ok"><strong>Recepción confirmada en banco</strong> por ${esc(view.users.find(u => u.id === s.remittance.confirmedBy)?.name || 'Dayana')} · Monto: <strong>${money(s.remittance.amount)}</strong> · Ref: <code>${esc(s.remittance.reference)}</code></div>`
              : s.remittance.declared
                ? `<div class="notice warn"><strong>Por confirmar en banco:</strong> el jefe declaró envío de ${money(s.remittance.amount)} (Ref: <code>${esc(s.remittance.reference)}</code>). Falta verificación de Dayana.</div>`
                : `<div class="notice"><strong>Recordatorio de cierre:</strong> ¿Ya transferiste el saldo de <strong>${money(s.transferBalanceDue)}</strong> a Dayana? Debes adjuntar la imagen del comprobante.</div>`}

            <div class="row">
              ${s.remittance.proofImage ? `<button type="button" class="btn sm" id="btn-view-proof">Ver comprobante</button>` : ''}
              ${canConfirmBank && s.remittance.declared && !s.remittance.confirmed
                ? `<button type="button" class="btn ok-btn" id="btn-confirm-bank">${icon('check', 16)} Confirmar recepción en banco</button>` : ''}
            </div>

            <div class="stack" style="gap:8px">
              <div class="eyebrow">Transferencias registradas en esta barra</div>
              ${(shift.cash.transfers || []).length ? (shift.cash.transfers || []).map(t => `
                <div class="between small" style="padding:8px 10px;border:1px solid var(--line);border-radius:10px">
                  <span><strong>${esc(t.reference)}</strong> · <span class="muted">${esc(t.time)}</span></span>
                  <strong class="money">${money(t.amount)}</strong>
                </div>`).join('') : '<div class="small muted">Sin transferencias registradas aún.</div>'}
            </div>
          </div>` : ''}
        </div>

        <div class="panel stack">
          <div class="between">
            <div>
              <h2>Movimientos y revisión del cuadre</h2>
              <p class="small muted">Consulta de forma resumida (Inicial → Final) o detallada cada novedad que afecta el cuadre de esta barra.</p>
            </div>
            <div class="bar-pills">
              <button type="button" class="bar-pill ${(uiState.cashMovesTab || 'summary') === 'summary' ? 'active' : ''}" data-cash-mv-tab="summary">Resumido (Inicial → Final)</button>
              <button type="button" class="bar-pill ${uiState.cashMovesTab === 'detail' ? 'active' : ''}" data-cash-mv-tab="detail">Detallado (Novedades y auditoría)</button>
            </div>
          </div>
          ${(uiState.cashMovesTab || 'summary') === 'summary' ? (() => {
            const activeRows = s.sheet.filter(r => r.initial > 0 || r.final > 0 || r.total > 0 || r.sold > 0)
            return activeRows.length ? `
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Producto</th><th class="right">Inicial</th><th class="right">Final</th><th class="right">Vendido</th><th class="right">Valor</th></tr></thead>
                  <tbody>
                    ${activeRows.map(r => `<tr>
                      <td><strong>${esc(r.name)}</strong></td>
                      <td class="right">${fmt(r.initial + r.in + r.buy + r.transferIn)}</td>
                      <td class="right">${fmt(r.final)}</td>
                      <td class="right ${r.issue ? 'bad' : 'ok'}"><strong>${fmt(r.sold)}</strong></td>
                      <td class="right money"><strong>${money(r.amount)}</strong></td>
                    </tr>`).join('')}
                  </tbody>
                </table>
              </div>` : '<div class="small muted">Sin productos con movimiento en esta jornada.</div>'
          })() : (() => {
            const shMoves = (view.moves || []).filter(m => m.shift === shift.id)
            const logs = shift.cash.auditLog || []
            const kindTxt = { in: 'Entrada Bodega', buy: 'Recompra', transferIn: 'Entrada Sede', transferReturn: 'Devolución Salida', transferOut: 'Salida Sede', damage: 'Daño', gift: 'Cortesía' }
            return `
              <div class="stack" style="gap:8px">
                ${shMoves.length ? shMoves.map(m => {
                  const p = view.products.find(x => x.id === m.product)
                  return `<div class="between small" style="padding:8px 10px;border:1px solid var(--line);border-radius:10px">
                    <span><span class="tag info">${esc(kindTxt[m.kind] || m.kind)}</span> <strong>${esc(p?.name || m.product)} × ${fmt(m.qty)}</strong> · <span class="muted">${esc(m.reason || '')}</span></span>
                    <span class="muted">${timeShort(m.at)}</span>
                  </div>`
                }).join('') : '<div class="small muted">Sin novedades de inventario (entradas, salidas, daños o cortesías) en esta jornada.</div>'}
                ${logs.length ? `
                  <div class="eyebrow" style="margin-top:6px">Correcciones de caja registradas (con motivo)</div>
                  ${logs.map(l => `
                    <div class="between small" style="padding:8px 10px;border:1px solid rgba(250,204,21,.35);border-radius:10px">
                      <span><strong>${esc(l.field)}</strong>: ${money(l.from)} → <strong class="warn">${money(l.to)}</strong> · Motivo: "${esc(l.reason)}"</span>
                      <span class="muted">${esc(l.by)} · ${timeShort(l.at)}</span>
                    </div>`).join('')}` : ''}
              </div>`
          })()}
        </div>
      ` : '<div class="empty">No hay jornadas para mostrar.</div>'}
    </div>`
}

export function bindCashEvents(ctx) {
  const { view, uiState, rerender } = ctx
  const locEl = document.getElementById('cash-loc')
  const shEl = document.getElementById('cash-shift')
  if (locEl) locEl.onchange = e => { uiState.location = e.target.value; uiState.shiftId = null; rerender() }
  if (shEl) shEl.onchange = e => { uiState.shiftId = e.target.value; rerender() }

  const shift = view.shifts.find(sh => sh.id === uiState.shiftId)
  if (!shift) return

  // Cápsulas clickeables de detalle
  document.querySelectorAll('[data-cash-detail]').forEach(row => {
    row.onclick = () => openCashDetailCapsule(view, shift, row.dataset.cashDetail)
  })

  // Pestañas Resumido / Detallado dentro de Mi Caja y Cierre
  document.querySelectorAll('[data-cash-mv-tab]').forEach(btn => {
    btn.onclick = () => { uiState.cashMovesTab = btn.dataset.cashMvTab; rerender() }
  })

  // Corregir valores bloqueados (exige motivo obligatorio y guarda auditoría)
  const correctBtn = document.getElementById('btn-correct-cash')
  if (correctBtn) {
    correctBtn.onclick = () => {
      formModal('Corregir valor de caja (con motivo)', `
        <div class="notice warn full small">Este cambio quedará registrado en la auditoría de la jornada con tu nombre, hora y motivo.</div>
        <label class="field">Campo a corregir
          <select name="field" required>
            <option value="cashCounted">Efectivo contado (actual: ${money(shift.cash.cashCounted || 0)})</option>
            <option value="voucher">Datáfono (actual: ${money(shift.cash.voucher || 0)})</option>
          </select>
        </label>
        <label class="field">Nuevo valor (COP)
          <input name="newValue" type="text" inputmode="numeric" required placeholder="Ej: 450000">
        </label>
        <label class="field full">Motivo obligatorio del cambio
          <input name="reason" required placeholder="Ej: Error de digitación / faltó sumar una tirilla">
        </label>
      `, data => {
        const parsed = parseStrictQty(data.newValue)
        if (!parsed.ok) throw new Error('Ingresa un número entero positivo válido (sin negativos ni letras).')
        const reason = String(data.reason || '').trim()
        if (reason.length < 4) throw new Error('Debes escribir un motivo claro para autorizar la corrección.')
        mutate((raw, { nowIso }) => {
          const sh = raw.shifts.find(x => x.id === shift.id)
          if (!sh) return
          const prev = Number(sh.cash[data.field] || 0)
          sh.cash[data.field] = parsed.value
          sh.cash.auditLog ??= []
          sh.cash.auditLog.unshift({
            field: data.field === 'voucher' ? 'Datáfono' : 'Efectivo contado',
            from: prev,
            to: parsed.value,
            reason,
            by: view.me.name,
            at: nowIso()
          })
        })
        toast('Corrección guardada y registrada en auditoría')
        rerender()
      }, 'Guardar corrección')
    }
  }

  const directForm = document.getElementById('direct-cash-form')
  if (directForm) {
    directForm.onsubmit = async e => {
      e.preventDefault()
      const fd = new FormData(directForm)
      const pCash = parseStrictQty(fd.get('cashCounted'))
      const pVouch = parseStrictQty(fd.get('voucher'))
      if (!pCash.ok || !pVouch.ok) {
        return toast('Solo se permiten números enteros positivos en Efectivo y Datáfono (sin negativos ni letras).', true)
      }
      const vFile = directForm.voucherProof?.files?.[0]
      if (pVouch.value > 0 && !vFile && !shift.cash?.voucherProofImage) {
        return toast('Debes subir la foto obligatoria de la tirilla del datáfono (cámara o galería).', true)
      }
      let vProofUrl = null
      if (vFile) {
        const btn = directForm.querySelector('[type=submit]')
        if (btn) { btn.disabled = true; btn.textContent = 'Subiendo foto…' }
        const remoteUrl = await uploadProofToStorage(vFile, shift.location).catch(() => null)
        vProofUrl = remoteUrl || await readFileAsDataURL(vFile).catch(() => null)
      }
      mutate(raw => {
        const sh = raw.shifts.find(x => x.id === shift.id)
        sh.cash.cashCounted = pCash.value
        sh.cash.voucher = pVouch.value
        if (vProofUrl) sh.cash.voucherProofImage = vProofUrl
        sh.cash.note = String(fd.get('note') || '').trim()
      })
      toast('Efectivo y datáfono guardados · cuadre actualizado')
      rerender()
    }
  }

  const addPayBtn = document.getElementById('btn-add-payroll')
  if (addPayBtn) addPayBtn.onclick = () => openAddPayrollModal(view, shift, rerender)

  const addResBtn = document.getElementById('btn-add-reservation')
  if (addResBtn) addResBtn.onclick = () => openAddReservationModal(view, shift, rerender)

  const addExpBtn = document.getElementById('btn-add-expense')
  if (addExpBtn) addExpBtn.onclick = () => openAddExpenseModal(view, shift, rerender)

  const addTrBtn = document.getElementById('btn-add-transfer')
  if (addTrBtn) {
    addTrBtn.onclick = () => {
      formModal('Registrar transferencia de barra', `
        <label class="field">Monto (COP)<input name="amount" type="text" inputmode="numeric" required></label>
        <label class="field">Hora<input name="time" value="${timeShort(new Date().toISOString())}" required></label>
        <label class="field full">Referencia / comprobante<input name="reference" placeholder="Ej: NEQUI-8841" required></label>
      `, data => {
        const parsed = parseStrictQty(data.amount)
        if (!parsed.ok || parsed.value < 1000) throw new Error('Ingresa un monto válido (entero positivo, mínimo $1.000).')
        mutate((raw, { uid }) => {
          const sh = raw.shifts.find(x => x.id === shift.id)
          sh.cash.transfers.push({
            id: uid('tr'),
            amount: parsed.value,
            time: data.time.trim(),
            reference: data.reference.trim()
          })
        })
        toast('Transferencia registrada en barra')
        rerender()
      }, 'Agregar')
    }
  }

  const proofBtn = document.getElementById('btn-view-proof')
  if (proofBtn) {
    proofBtn.onclick = () => {
      const site = view.sites.find(s => s.id === shift.location)
      const r = shift.cash.remittance
      openProofModal('Comprobante de transferencia a Dayana', r.proofImage, r.amount, r.reference, site?.name || shift.location)
    }
  }

  const declBtn = document.getElementById('btn-declare-remit')
  if (declBtn) {
    declBtn.onclick = () => {
      const dlg = modal('Declarar remesa enviada a Dayana', `
        <form id="remit-form" class="stack">
          <div class="notice">Adjunta la captura/imagen del comprobante de transferencia que coincida con el monto declarado. Dayana revisará esta imagen antes de confirmar.</div>
          <div class="grid2">
            <label class="field">Monto enviado (COP)<input name="amount" type="text" inputmode="numeric" value="${shift.summary.transferBalanceDue}" required></label>
            <label class="field">Referencia bancaria<input name="reference" placeholder="Ej: REM-NEQUI-001" required></label>
            <label class="field full">Comprobante de transferencia (cámara o galería)
              <input name="proof" type="file" accept="image/*" required>
            </label>
          </div>
          <div class="form-actions row">
            <button type="button" class="btn ghost" data-cancel-remit>Cancelar</button>
            <button type="submit" class="btn primary">Declarar envío y subir comprobante</button>
          </div>
        </form>`)
      dlg.querySelector('[data-cancel-remit]').onclick = () => dlg.close()
      dlg.querySelector('#remit-form').onsubmit = async e => {
        e.preventDefault()
        const form = e.currentTarget
        const parsed = parseStrictQty(form.amount.value)
        if (!parsed.ok || parsed.value <= 0) return toast('Ingresa un monto válido mayor a 0 (sin negativos ni letras).', true)
        const file = form.proof.files?.[0]
        if (!file) return toast('Debes adjuntar la imagen del comprobante de transferencia.', true)
        try {
          const submitBtn = form.querySelector('[type=submit]')
          if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Subiendo comprobante…' }
          const remoteUrl = await uploadProofToStorage(file, shift.location).catch(() => null)
          const proofUrl = remoteUrl || await readFileAsDataURL(file)
          mutate((raw, { nowIso }) => {
            const sh = raw.shifts.find(x => x.id === shift.id)
            sh.cash.remittance = {
              ...sh.cash.remittance,
              declared: true,
              amount: parsed.value,
              reference: form.reference.value.trim(),
              proofImage: proofUrl,
              declaredAt: nowIso(),
              declaredBy: view.me.id
            }
          })
          dlg.close()
          toast(remoteUrl ? 'Remesa y comprobante subidos a Supabase. Pendiente revisión de Dayana.' : 'Remesa y comprobante enviados. Pendiente revisión de Dayana.')
          rerender()
        } catch (err) {
          toast(err.message, true)
        }
      }
    }
  }

  const confBtn = document.getElementById('btn-confirm-bank')
  if (confBtn) {
    confBtn.onclick = () => {
      mutate((raw, { nowIso }) => {
        const sh = raw.shifts.find(x => x.id === shift.id)
        sh.cash.remittance.confirmed = true
        sh.cash.remittance.confirmedAt = nowIso()
        sh.cash.remittance.confirmedBy = view.me.id
      })
      toast('Recepción bancaria confirmada')
      rerender()
    }
  }

  const closeBtn = document.getElementById('btn-close-shift')
  if (closeBtn) {
    closeBtn.onclick = () => openCloseBarSummaryModal(view, shift, rerender)
  }
}

/* =====================================================================
   5. RESUMEN EJECUTIVO DE PROPIETARIA (Dayana)
   ===================================================================== */
export function renderOwnerHomeView(ctx) {
  const { view } = ctx
  const closed = view.shifts.filter(sh => sh.status === 'closed')
  const totalSales = closed.reduce((a, sh) => a + sh.summary.netSales, 0)
  const totalProfit = closed.reduce((a, sh) => a + (sh.summary.grossProfit || 0), 0)
  const pendingRemits = view.shifts.filter(sh => sh.summary.remittance.declared && !sh.summary.remittance.confirmed)
  const pendingTotal = pendingRemits.reduce((a, sh) => a + sh.summary.remittance.amount, 0)

  return `
    <div class="stack">
      <div class="between">
        <div>
          <h1>Resumen Ejecutivo · Grupo Vueltabajero</h1>
          <p class="muted small">Control semanal y en vivo de inventario inicial, ventas, utilidades y remesas a tu cuenta.</p>
        </div>
        <button type="button" class="btn" id="btn-owner-csv">${icon('download', 15)} Exportar CSV</button>
      </div>

      <div class="grid4">
        <div class="metric highlight"><span>Venta neta (cierres)</span><strong class="money">${money(totalSales)}</strong><small>${closed.length} cierres consolidados</small></div>
        <div class="metric"><span>Utilidad bruta est.</span><strong class="money ok">${money(totalProfit)}</strong><small>Margen promedio ${totalSales ? Math.round(totalProfit / totalSales * 100) : 0}%</small></div>
        <div class="metric"><span>Remesas por confirmar</span><strong class="money warn">${money(pendingTotal)}</strong><small>${pendingRemits.length} transferencias esperando tu ✓</small></div>
        <div class="metric"><span>Sedes operando</span><strong class="ok">${view.shifts.filter(sh => sh.status === 'open').length} / 4</strong><small>Jornadas abiertas en vivo</small></div>
      </div>

      <div class="panel stack">
        <div class="between">
          <h2>Remesas pendientes de confirmar en tu banco</h2>
          <span class="tag ${pendingRemits.length ? 'warn' : 'ok'}">${pendingRemits.length ? `${pendingRemits.length} por confirmar` : 'Todo confirmado'}</span>
        </div>
        ${pendingRemits.length ? `
          <div class="table-wrap">
            <table>
              <thead><tr><th>Sede</th><th>Fecha</th><th>Jefe de barra</th><th>Referencia</th><th class="right">Monto</th><th class="right">Acción</th></tr></thead>
              <tbody>
                ${pendingRemits.map(sh => {
                  const site = view.sites.find(s => s.id === sh.location)
                  const u = view.users.find(x => x.id === sh.user)
                  return `<tr>
                    <td><strong style="color:${site?.color}">${esc(site?.name || sh.location)}</strong></td>
                    <td>${dateShort(sh.date)}</td>
                    <td>${esc(u?.name || '—')}</td>
                    <td><code>${esc(sh.summary.remittance.reference)}</code></td>
                    <td class="right money"><strong>${money(sh.summary.remittance.amount)}</strong></td>
                    <td class="right">
                      <div class="row" style="justify-content:flex-end;gap:6px;flex-wrap:nowrap">
                        ${sh.summary.remittance.proofImage ? `<button type="button" class="btn sm" data-owner-proof="${esc(sh.id)}">Ver foto</button>` : ''}
                        <button type="button" class="btn sm ok-btn" data-quick-confirm="${esc(sh.id)}">${icon('check', 14)} Confirmar</button>
                      </div>
                    </td>
                  </tr>`
                }).join('')}
              </tbody>
            </table>
          </div>` : '<div class="notice ok">Todas las remesas declaradas ya fueron confirmadas en banco.</div>'}
      </div>

      ${renderBoardView(ctx)}
    </div>`
}

export function bindOwnerHomeEvents(ctx) {
  const { view, rerender } = ctx
  bindBoardEvents(ctx)
  const csvBtn = document.getElementById('btn-owner-csv')
  if (csvBtn) csvBtn.onclick = () => exportShiftsCSV(view)
  document.querySelectorAll('[data-owner-proof]').forEach(btn => {
    btn.onclick = () => {
      const sh = view.shifts.find(x => x.id === btn.dataset.ownerProof)
      if (!sh) return
      const site = view.sites.find(s => s.id === sh.location)
      const r = sh.summary.remittance
      openProofModal(`Comprobante · Barra ${site?.name || sh.location}`, r.proofImage, r.amount, r.reference, site?.name || sh.location)
    }
  })
  document.querySelectorAll('[data-quick-confirm]').forEach(btn => {
    btn.onclick = () => {
      const shId = btn.dataset.quickConfirm
      mutate((raw, { nowIso }) => {
        const sh = raw.shifts.find(x => x.id === shId)
        if (sh) {
          sh.cash.remittance.confirmed = true
          sh.cash.remittance.confirmedAt = nowIso()
          sh.cash.remittance.confirmedBy = view.me.id
        }
      })
      toast('Remesa confirmada en banco')
      rerender()
    }
  })
}

/* =====================================================================
   6. UTILIDAD, COSTOS Y VALORIZACIÓN (Contador — David)
   ===================================================================== */
export function renderAccountingView(ctx) {
  const { view } = ctx
  const closed = view.shifts.filter(sh => sh.status === 'closed')
  const netTotal = closed.reduce((a, sh) => a + sh.summary.netSales, 0)
  const costTotal = closed.reduce((a, sh) => a + (sh.summary.costSold || 0), 0)
  const profitTotal = netTotal - costTotal
  const diffTotal = closed.reduce((a, sh) => a + sh.summary.diff, 0)

  let inventoryValue = 0
  for (const loc of view.locations) {
    for (const p of view.products) {
      const qty = view.stock[loc.id]?.[p.id]?.qty || 0
      inventoryValue += qty * (p.cost || 0)
    }
  }

  const venueFinCards = view.sites.map(site => {
    const sh = getLatestShift(view.shifts, site.id, 'closed') || getLatestShift(view.shifts, site.id)
    const sm = sh?.summary
    const recomprasTotal = (sm?.recomprasCash || 0) + (sm?.recomprasAcc || 0)
    return `
      <article class="venue" style="--brand:${site.color};--back:${site.gradient}">
        <div class="venue-head">
          <h2>${esc(site.name)}</h2>
          <img class="venue-logo" src="../assets/logos/${esc(site.logo)}" alt="${esc(site.name)}">
        </div>
        <div class="tile-list">
          <button type="button" class="fin-tile" data-acc-capsule="${esc(sh?.id || '')}|transfers">
            <div><small>Transferencias barra</small><strong class="money info">${money(sm?.transfersTotal)}</strong></div>
            <span class="small muted">→</span>
          </button>
          <button type="button" class="fin-tile" data-acc-capsule="${esc(sh?.id || '')}|payroll">
            <div><small>Nómina en turno</small><strong class="money warn">${money(sm?.payroll)}</strong></div>
            <span class="small muted">→</span>
          </button>
          <button type="button" class="fin-tile" data-acc-capsule="${esc(sh?.id || '')}|expenses">
            <div><small>Gastos internos</small><strong class="money warn">${money(sm?.expenses || 0)}</strong></div>
            <span class="small muted">→</span>
          </button>
          <button type="button" class="fin-tile" data-acc-capsule="${esc(sh?.id || '')}|reservations">
            <div><small>Reservas / Abonos</small><strong class="money info">${money(sm?.reservations || 0)}</strong></div>
            <span class="small muted">→</span>
          </button>
          <button type="button" class="fin-tile" data-acc-capsule="${esc(sh?.id || '')}|discounts">
            <div><small>Descuentos</small><strong class="money">${money(sm?.discounts)}</strong></div>
            <span class="small muted">→</span>
          </button>
          <button type="button" class="fin-tile" data-acc-capsule="${esc(sh?.id || '')}|receivables">
            <div><small>Cartera / Recompras</small><strong class="money">${money((sm?.receivables || 0) + recomprasTotal)}</strong></div>
            <span class="small muted">→</span>
          </button>
        </div>
        <div class="duty">
          <span class="responsible">
            <small>Utilidad bruta</small>
            <strong class="ok money">${money(sm?.grossProfit)}</strong>
          </span>
          <span class="tag info">${sm?.marginPct ?? 0}%</span>
        </div>
      </article>`
  }).join('')

  return `
    <div class="stack">
      <div class="between">
        <div>
          <h1>Contabilidad · Resumen por Discoteca</h1>
          <p class="muted small">Pulsa cualquier renglón (Transferencias, Nómina, Descuentos, Cartera) dentro de una sede para ver el detalle completo.</p>
        </div>
      </div>

      <div class="venues" style="--columns:4">${venueFinCards}</div>

      <div class="grid4">
        <div class="metric"><span>Ventas netas</span><strong class="money">${money(netTotal)}</strong><small>Base imponible estimada</small></div>
        <div class="metric"><span>Costo mercancía vendida</span><strong class="money warn">${money(costTotal)}</strong><small>Costo habitual ponderado</small></div>
        <div class="metric highlight"><span>Utilidad bruta</span><strong class="money ok">${money(profitTotal)}</strong><small>Margen ${netTotal ? Math.round(profitTotal / netTotal * 100) : 0}%</small></div>
        <div class="metric"><span>Inventario valorizado</span><strong class="money info">${money(inventoryValue)}</strong><small>Depósito + 4 bodegas + 4 barras</small></div>
      </div>

      <div class="panel stack">
        <h2>Rentabilidad por sede (últimos cierres)</h2>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Sede</th><th>Fecha</th><th class="right">Venta Neta</th><th class="right">Costo</th><th class="right">Utilidad Bruta</th><th class="right">Margen</th><th class="right">Diferencia Caja</th></tr></thead>
            <tbody>
              ${closed.map(sh => {
                const site = view.sites.find(s => s.id === sh.location)
                const sm = sh.summary
                return `<tr>
                  <td><strong style="color:${site?.color}">${esc(site?.name || sh.location)}</strong></td>
                  <td>${dateShort(sh.date)}</td>
                  <td class="right money">${money(sm.netSales)}</td>
                  <td class="right money muted">${money(sm.costSold)}</td>
                  <td class="right money ok"><strong>${money(sm.grossProfit)}</strong></td>
                  <td class="right"><span class="tag info">${sm.marginPct ?? 0}%</span></td>
                  <td class="right money ${Math.abs(sm.diff) < 1000 ? 'ok' : 'bad'}">${sm.diff >= 0 ? '+' : ''}${money(sm.diff)}</td>
                </tr>`
              }).join('')}
            </tbody>
          </table>
        </div>
        ${Math.abs(diffTotal) > 0 ? `<div class="notice warn">Diferencia acumulada en cierres: <strong>${money(diffTotal)}</strong>. Revisar soportes antes de contabilizar ajuste.</div>` : ''}
      </div>
    </div>`
}

export function renderCatalogView(ctx) {
  const { view, uiState } = ctx
  const catFilter = uiState.catalogCat || 'Todas'
  const q = (uiState.catalogQuery || '').trim().toLowerCase()
  const list = view.products.filter(p =>
    (catFilter === 'Todas' || p.category === catFilter) &&
    (!q || p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q) || (p.subcat || '').toLowerCase().includes(q))
  )
  return `
    <div class="stack">
      <div class="between">
        <div>
          <h1>Catálogo con costos y margen unitario</h1>
          <p class="muted small">${list.length} productos mostrados (de ${view.products.length} activos).</p>
        </div>
        <div class="row">
          <input type="search" id="catalog-search" class="search-input" placeholder="🔎 Buscar en catálogo..." value="${esc(uiState.catalogQuery || '')}">
          <div class="bar-pills">
            ${['Todas', ...view.categories].map(c => `<button type="button" class="bar-pill ${catFilter === c ? 'active' : ''}" data-cat-filter="${esc(c)}">${esc(c)}</button>`).join('')}
          </div>
        </div>
      </div>

      <div class="panel stack">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Código</th><th>Producto</th><th>Categoría</th><th class="right">Precio Venta</th><th class="right">Costo Unit.</th><th class="right">Margen Unit.</th><th class="right">Margen %</th></tr></thead>
            <tbody>
              ${list.map(p => {
                const margin = p.price - (p.cost || 0)
                const pct = p.price ? Math.round((margin / p.price) * 100) : 0
                return `<tr>
                  <td><code>${esc(p.code)}</code></td>
                  <td>
                    <div class="row" style="gap:10px;flex-wrap:nowrap">
                      ${productVisual(p, view.categories.indexOf(p.category))}
                      <div><strong>${esc(p.name)}</strong> <span class="small muted">${esc(p.size)}</span></div>
                    </div>
                  </td>
                  <td>${esc(p.category)}</td>
                  <td class="right money">${money(p.price)}</td>
                  <td class="right money muted">${money(p.cost)}</td>
                  <td class="right money ok">${money(margin)}</td>
                  <td class="right"><span class="tag ok">${pct}%</span></td>
                </tr>`
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>`
}

export function bindCatalogEvents(ctx) {
  const { uiState, rerender } = ctx
  document.querySelectorAll('[data-cat-filter]').forEach(btn => {
    btn.onclick = () => { uiState.catalogCat = btn.dataset.catFilter; rerender() }
  })
  const search = document.getElementById('catalog-search')
  if (search) {
    search.oninput = e => {
      uiState.catalogQuery = e.target.value
      const pos = search.selectionStart
      rerender()
      const next = document.getElementById('catalog-search')
      if (next) { next.focus(); next.setSelectionRange(pos, pos) }
    }
  }
}

export function bindAccountingEvents(ctx) {
  const { view } = ctx
  const btn = document.getElementById('btn-acc-csv')
  if (btn) btn.onclick = () => exportShiftsCSV(view)
  document.querySelectorAll('[data-acc-capsule]').forEach(el => {
    el.onclick = () => {
      const [shId, kind] = el.dataset.accCapsule.split('|')
      const sh = view.shifts.find(x => x.id === shId)
      if (sh) openCashDetailCapsule(view, sh, kind)
    }
  })
}

/* =====================================================================
   7. INFORMES CONSOLIDADOS (Admin, Propietaria, Contador)
   ===================================================================== */
export function renderReportsView(ctx) {
  const { view } = ctx
  return `
    <div class="stack">
      <div class="between">
        <div>
          <h1>Informes y trazabilidad</h1>
          <p class="muted small">Historial consolidado de jornadas, remesas a Dayana y movimientos recientes.</p>
        </div>
        <div class="row">
          <button type="button" class="btn" id="btn-rep-print">Imprimir</button>
          <button type="button" class="btn primary" id="btn-rep-csv">${icon('download', 15)} Exportar CSV</button>
        </div>
      </div>

      <div class="panel stack">
        <h2>Todas las jornadas</h2>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Fecha</th><th>Sede</th><th>Responsable</th><th>Estado</th><th class="right">Venta Neta</th><th class="right">Datáfono</th><th class="right">Transf.</th><th class="right">Diferencia</th><th>Remesa a Dayana</th><th class="right">Informe completo</th></tr></thead>
            <tbody>
              ${view.shifts.map(sh => {
                const site = view.sites.find(s => s.id === sh.location)
                const u = view.users.find(x => x.id === sh.user)
                const sm = sh.summary
                const rem = REMIT_LABEL(sm.remittance)
                return `<tr>
                  <td>${dateShort(sh.date)}</td>
                  <td><strong style="color:${site?.color}">${esc(site?.name || sh.location)}</strong></td>
                  <td>${esc(u?.name || '—')}</td>
                  <td><span class="tag ${sh.status === 'open' ? 'ok' : ''}">${sh.status === 'open' ? 'En curso' : 'Cerrada'}</span></td>
                  <td class="right money"><strong>${money(sm.netSales)}</strong></td>
                  <td class="right money">${money(sm.voucher)}</td>
                  <td class="right money">${money(sm.transfersTotal)}</td>
                  <td class="right money ${Math.abs(sm.diff) < 1000 ? 'ok' : 'bad'}">${money(sm.diff)}</td>
                  <td><span class="tag ${rem.cls}">${rem.txt}</span></td>
                  <td class="right"><button type="button" class="btn sm" data-full-report="${esc(sh.id)}">Ver cierre completo</button></td>
                </tr>`
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel stack">
        <h2>Últimos movimientos de inventario</h2>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Hora</th><th>Sede</th><th>Producto</th><th>Tipo</th><th class="right">Cant.</th><th>Usuario</th><th>Motivo</th></tr></thead>
            <tbody>
              ${view.moves.slice(0, 15).map(m => {
                const p = view.products.find(x => x.id === m.product)
                const u = view.users.find(x => x.id === m.user)
                const loc = view.locations.find(x => x.id === m.location)
                return `<tr>
                  <td class="small muted">${timeShort(m.at)}</td>
                  <td>${esc(loc?.name || m.location)}</td>
                  <td><strong>${esc(p?.name || m.product)}</strong></td>
                  <td><span class="tag">${esc(m.kind)}</span></td>
                  <td class="right"><strong>${fmt(m.qty)}</strong></td>
                  <td>${esc(u?.name || '—')}</td>
                  <td class="small muted">${esc(m.reason)}</td>
                </tr>`
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>`
}

export function bindReportsEvents(ctx) {
  const { view } = ctx
  const csv = document.getElementById('btn-rep-csv')
  const pr = document.getElementById('btn-rep-print')
  if (csv) csv.onclick = () => exportShiftsCSV(view)
  if (pr) pr.onclick = () => window.print()
  document.querySelectorAll('[data-full-report]').forEach(btn => {
    btn.onclick = () => {
      const sh = view.shifts.find(x => x.id === btn.dataset.fullReport)
      if (!sh) return
      const site = view.sites.find(s => s.id === sh.location)
      const sm = sh.summary
      modal(`Informe completo de cierre · ${site?.name || sh.location} (${dateShort(sh.date)})`, `
        <div class="table-wrap" style="max-height:65vh;overflow:auto">
          <table>
            <thead>
              <tr><th>Producto</th><th class="right">Inicial</th><th class="right">Entradas</th><th class="right">Bajas</th><th class="right">Disp.</th><th class="right">Final</th><th class="right">Venta</th><th class="right">Precio</th><th class="right">Total</th>${view.includeCost ? '<th class="right">Costo</th>' : ''}</tr>
            </thead>
            <tbody>
              ${sm.sheet.map(r => `<tr>
                <td><strong>${esc(r.name)}</strong></td>
                <td class="right">${fmt(r.initial)}</td>
                <td class="right">${fmt(r.in + r.buy + r.transferIn)}</td>
                <td class="right">${fmt(r.transferOut + r.damage + r.gift)}</td>
                <td class="right">${fmt(r.total)}</td>
                <td class="right"><strong>${fmt(r.final)}</strong></td>
                <td class="right">${fmt(r.sold)}</td>
                <td class="right money muted">${money(r.price)}</td>
                <td class="right money"><strong>${money(r.amount)}</strong></td>
                ${view.includeCost ? `<td class="right money muted">${money(r.costTotal)}</td>` : ''}
              </tr>`).join('')}
            </tbody>
          </table>
        </div>`, true)
    }
  })
}

/* =====================================================================
   8. CONFIGURACIÓN (Solo Administrador — José)
   ===================================================================== */
export function renderSettingsView(ctx) {
  const { view } = ctx
  const isAdmin = view.role === 'admin'
  const alertsOn = view.settings?.alertsEnabled !== false
  const perm = notificationsStatus()
  const installed = isStandalone()
  const roleLabelMap = {
    admin: 'Administrador',
    owner: 'Propietaria',
    accountant: 'Contador',
    bar: `Jefe de Barra · ${view.sites[0]?.name || ''}`
  }

  return `
    <div class="stack">
      <div class="between">
        <div>
          <h1>Configuración</h1>
          <p class="muted small">${isAdmin ? 'Sesión, instalación de app, notificaciones globales, pruebas en vivo y precios del catálogo.' : 'Tu sesión, instalación de la app en este celular y configuración de notificaciones.'}</p>
        </div>
        ${isAdmin ? `<button type="button" class="btn primary" id="btn-add-prod">${icon('plus', 16)} Nuevo producto</button>` : ''}
      </div>

      <div class="panel between">
        <div class="row" style="gap:12px">
          <span class="avatar">${esc((view.me.name || 'U')[0].toUpperCase())}</span>
          <div>
            <strong>${esc(view.me.name)}</strong>
            <div class="small muted">Sesión activa · ${esc(roleLabelMap[view.role] || view.role)}</div>
          </div>
        </div>
        <button type="button" class="btn danger sm" id="btn-cfg-logout">${icon('log-out', 15)} Cerrar sesión</button>
      </div>

      <div class="grid2">
        <div class="panel stack" style="gap:10px">
          <div class="between">
            <strong>App en este celular (PWA)</strong>
            <span class="tag ${installed ? 'ok' : 'info'}">${installed ? 'Instalada ✓' : 'Web'}</span>
          </div>
          <p class="small muted">${installed ? 'Ya estás usando la aplicación instalada en tu pantalla de inicio.' : 'Instala la app en tu celular para abrir en pantalla completa y trabajar incluso si baja el Wi-Fi.'}</p>
          ${!installed ? `<div><button type="button" class="btn primary sm" id="btn-cfg-install">📲 Instalar App en este celular</button></div>` : ''}
        </div>

        <div class="panel stack" style="gap:10px">
          <div class="between">
            <strong>Notificaciones en este dispositivo</strong>
            <span class="tag ${perm === 'granted' ? 'ok' : perm === 'denied' ? 'bad' : 'warn'}">${perm === 'granted' ? 'Permitido' : perm === 'denied' ? 'Bloqueado' : 'Sin activar'}</span>
          </div>
          <p class="small muted">Activa las alertas para recibir avisos con sonido y vibración de traslados, entregas o stock crítico.</p>
          <div>
            <button type="button" class="btn sm ${perm === 'granted' ? 'ok-btn' : 'primary'}" id="btn-cfg-perm">${perm === 'granted' ? '🔔 Probar en este equipo' : '🔔 Activar en este equipo'}</button>
          </div>
        </div>
      </div>

      ${isAdmin ? `
        <div class="panel stack">
          <div class="between">
            <div>
              <h2>Control Global de Notificaciones y Pruebas en Vivo</h2>
              <p class="small muted">Activa o desactiva las alertas para todos los usuarios y envía ejemplos reales a todos los celulares conectados.</p>
            </div>
            <label class="check">
              <input type="checkbox" id="toggle-global-alerts" ${alertsOn ? 'checked' : ''}>
              <strong>${alertsOn ? 'Alertas activadas para todos' : 'Alertas desactivadas'}</strong>
            </label>
          </div>

          <div class="detail-capsule">
            <strong>Enviar notificación de ejemplo a TODOS los celulares</strong>
            <select id="demo-alert-preset" style="margin-top:4px">
              <option value="transfer">Ejemplo: Traslado (El Patiecito → Las Delicias · 12 Corona)</option>
              <option value="critical">Ejemplo: Stock crítico (Las Delicias · Corona bajó a 3 uds)</option>
              <option value="delivery">Ejemplo: Nueva entrega de José (El Centro · Verificar ✓/✕)</option>
            </select>
            <button type="button" class="btn primary sm" id="btn-broadcast-all" style="margin-top:6px" ${alertsOn ? '' : 'disabled'}>
              🔔 Enviar notificación a TODOS ahora
            </button>
          </div>
        </div>

        <div class="panel stack">
          <h2>Catálogo (${view.products.length} referencias)</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Código</th><th>Producto</th><th>Categoría</th><th class="right">Precio venta</th><th class="right">Costo interno</th><th class="right">Editar</th></tr></thead>
              <tbody>
                ${view.products.map(p => `<tr>
                  <td><code>${esc(p.code)}</code></td>
                  <td>
                    <div class="verify-item-head">
                      ${productVisual(p, view.categories.indexOf(p.category))}
                      <div><strong>${esc(p.name)}</strong> <span class="small muted">${esc(p.size)}</span></div>
                    </div>
                  </td>
                  <td>${esc(p.category)}</td>
                  <td class="right money">${money(p.price)}</td>
                  <td class="right money muted">${money(p.cost)}</td>
                  <td class="right"><button type="button" class="btn sm" data-edit-prod="${esc(p.id)}">Editar</button></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="panel stack">
          <h2>Cuentas y perfiles activos (${view.users.length})</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Sede asignada</th><th>Estado</th></tr></thead>
              <tbody>
                ${view.users.map(u => `<tr>
                  <td><strong>${esc(u.name)}</strong></td>
                  <td><code>${esc(u.login)}</code></td>
                  <td><span class="tag info">${esc(u.role)}</span></td>
                  <td class="small muted">${u.locations.length ? u.locations.join(', ') : 'Todas las sedes'}</td>
                  <td><span class="tag ${u.active ? 'ok' : 'bad'}">${u.active ? 'Activo' : 'Inactivo'}</span></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>` : ''}
    </div>`
}

export function bindSettingsEvents(ctx) {
  const { view, rerender } = ctx

  const cfgLogout = document.getElementById('btn-cfg-logout')
  if (cfgLogout) cfgLogout.onclick = () => logout('../index.html')

  const cfgInstall = document.getElementById('btn-cfg-install')
  if (cfgInstall) cfgInstall.onclick = () => triggerInstallPWA()

  const toggleAlerts = document.getElementById('toggle-global-alerts')
  if (toggleAlerts) {
    toggleAlerts.onchange = e => {
      const enabled = e.target.checked
      mutate(raw => {
        raw.settings ??= { alertsEnabled: true, broadcastAlert: null }
        raw.settings.alertsEnabled = enabled
      })
      toast(enabled ? 'Alertas activadas para todos los usuarios' : 'Alertas desactivadas globalmente')
      rerender()
    }
  }

  const permBtn = document.getElementById('btn-cfg-perm')
  if (permBtn) {
    permBtn.onclick = async () => {
      if (notificationsStatus() === 'granted') {
        await sendCriticalAlert({
          title: '🔔 Prueba local · Vueltabajero',
          body: 'Las notificaciones con sonido y vibración funcionan correctamente en este dispositivo.',
          tag: 'vb-local-test'
        })
        toast('Notificación de prueba enviada en este equipo')
      } else {
        await requestAlertsPermission()
        rerender()
      }
    }
  }

  const broadcastBtn = document.getElementById('btn-broadcast-all')
  if (broadcastBtn) {
    broadcastBtn.onclick = async () => {
      const preset = document.getElementById('demo-alert-preset')?.value || 'transfer'
      const presets = {
        transfer: {
          title: '📦 Traslado entrante · Las Delicias',
          body: 'El Patiecito Retro te envió Corona 355 ml × 12 uds. Entra a Mi Barra para confirmar.'
        },
        critical: {
          title: '⚠️ Stock crítico · Las Delicias',
          body: 'Corona 355 ml bajó a 3 unidades (mínimo 10). Revisar reposición.'
        },
        delivery: {
          title: '📋 Nueva entrega de José · El Centro',
          body: 'José envió el inventario inicial de la semana. Entra a Mi Barra para verificar ✓ / ✕.'
        }
      }
      const chosen = presets[preset] || presets.transfer
      mutate((raw, { uid, nowIso }) => {
        raw.settings ??= { alertsEnabled: true, broadcastAlert: null }
        raw.settings.broadcastAlert = {
          id: uid('bc'),
          title: chosen.title,
          body: chosen.body,
          sentAt: nowIso()
        }
      })
      await sendCriticalAlert({ title: chosen.title, body: chosen.body, tag: 'vb-bc-local' })
      toast('Notificación enviada a TODOS los celulares conectados (llega en ~3 seg)')
    }
  }

  const addBtn = document.getElementById('btn-add-prod')
  if (addBtn) {
    addBtn.onclick = () => {
      formModal('Agregar producto al catálogo', `
        <label class="field full">Nombre<input name="name" required placeholder="Ej: Heineken"></label>
        <label class="field">Presentación<input name="size" required placeholder="Botella 330 ml"></label>
        <label class="field">Categoría
          <select name="category">
            ${view.categories.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
          </select>
        </label>
        <label class="field">Precio venta (COP)<input name="price" type="text" inputmode="numeric" required></label>
        <label class="field">Costo interno (COP)<input name="cost" type="text" inputmode="numeric" required></label>
      `, data => {
        const pPrice = parseStrictQty(data.price)
        const pCost = parseStrictQty(data.cost)
        if (!pPrice.ok || !pCost.ok) throw new Error('Precio y costo deben ser números enteros positivos (sin negativos ni letras).')
        mutate((raw, { uid }) => {
          const id = uid('vb')
          const prod = {
            id,
            code: `VB-${String(raw.products.length + 1).padStart(3, '0')}`,
            name: data.name.trim(),
            size: data.size.trim(),
            subcat: data.size.trim(),
            category: data.category,
            price: pPrice.value,
            cost: pCost.value,
            min: 4,
            warn: 12,
            box: 12,
            image: null,
            active: true
          }
          raw.products.push(prod)
          for (const loc of raw.locations) raw.stock[loc.id][id] = { qty: 0, at: new Date().toISOString() }
        })
        toast('Producto agregado al catálogo')
        rerender()
      }, 'Crear producto')
    }
  }

  document.querySelectorAll('[data-edit-prod]').forEach(btn => {
    btn.onclick = () => {
      const p = view.products.find(x => x.id === btn.dataset.editProd)
      if (!p) return
      formModal(`Editar · ${p.name}`, `
        <label class="field">Precio venta (COP)<input name="price" type="text" inputmode="numeric" value="${p.price}" required></label>
        <label class="field">Costo interno (COP)<input name="cost" type="text" inputmode="numeric" value="${p.cost || 0}" required></label>
      `, data => {
        const pPrice = parseStrictQty(data.price)
        const pCost = parseStrictQty(data.cost)
        if (!pPrice.ok || !pCost.ok) throw new Error('Precio y costo deben ser números enteros positivos (sin negativos ni letras).')
        mutate(raw => {
          const target = raw.products.find(x => x.id === p.id)
          target.price = pPrice.value
          target.cost = pCost.value
        })
        toast('Precio y costo actualizados')
        rerender()
      })
    }
  })
}

/* =====================================================================
   7. RESUMEN DE MOVIMIENTOS (EXCLUSIVO PERFIL BARRA — SOLO SU SEDE)
   ===================================================================== */
export function renderBarMovementsView(ctx) {
  const { view, uiState } = ctx
  const site = view.sites[0]
  if (!site) return '<div class="empty">Sin sede asignada.</div>'

  const myShifts = view.shifts.filter(sh => sh.location === site.id)
  if (!uiState.movShiftId || !myShifts.some(sh => sh.id === uiState.movShiftId)) {
    const open = myShifts.find(sh => sh.status === 'open')
    uiState.movShiftId = (open || myShifts[0])?.id || null
  }
  const shift = myShifts.find(sh => sh.id === uiState.movShiftId)
  const filter = uiState.movFilter || 'all'
  const query = (uiState.movQuery || '').trim().toLowerCase()
  const userName = id => view.users.find(u => u.id === id)?.name || '—'

  const KIND_META = {
    in:             { group: 'in',     label: 'Entrada',            cls: 'ok',   sign: '+' },
    transferIn:     { group: 'in',     label: 'Entrada / Traslado', cls: 'ok',   sign: '+' },
    transferReturn: { group: 'in',     label: '↩ Devolución',       cls: 'ok',   sign: '+' },
    buy:            { group: 'buy',    label: 'Recompra',           cls: 'info', sign: '+' },
    transferOut:    { group: 'out',    label: 'Salida',             cls: 'warn', sign: '−' },
    gift:           { group: 'gift',   label: 'Cortesía',           cls: 'info', sign: '−' },
    damage:         { group: 'damage', label: 'Daño',               cls: 'bad',  sign: '−' }
  }

  const invItems = shift
    ? (view.moves || [])
        .filter(m => m.shift === shift.id && m.location === site.id)
        .map(m => {
          const meta = KIND_META[m.kind] || { group: 'other', label: m.kind, cls: '', sign: '' }
          const prod = view.products.find(p => p.id === m.product)
          return {
            id: m.id,
            at: m.at || '',
            group: meta.group,
            label: meta.label,
            cls: meta.cls,
            sign: meta.sign,
            prod,
            prodName: prod?.name || m.product,
            qty: Number(m.qty || 0),
            amount: null,
            detail: m.note || m.reason || '—',
            by: userName(m.user),
            proofImage: m.proofImage || null
          }
        })
    : []

  const creditItems = shift
    ? (shift.cash?.receivables || []).map(r => {
        const prod = r.product ? view.products.find(p => p.id === r.product) : null
        const typeLabel = r.creditType === 'nomina' ? 'Descuento nómina'
          : r.creditType === 'cliente' ? 'Cliente autorizado'
          : r.creditType === 'dano_licor' ? 'Daño licor (cobro)'
          : 'Cuenta por cobrar'
        return {
          id: r.id,
          at: r.at || '',
          group: 'credit',
          label: 'Cuentas por cobrar',
          cls: 'warn',
          sign: '',
          prod,
          prodName: prod?.name || r.concept || 'Consumo registrado',
          qty: Number(r.qty || 0),
          amount: Number(r.amount || 0),
          detail: `${r.person || 'Sin nombre'} · ${typeLabel}${r.concept ? ` · ${r.concept}` : ''}`,
          by: userName(r.by),
          proofImage: null
        }
      })
    : []

  const allItems = [...invItems, ...creditItems].sort((a, b) => (b.at || '').localeCompare(a.at || ''))

  const countGroup = g => g === 'all' ? allItems.length : allItems.filter(x => x.group === g).length
  const udsGroup = g => invItems.filter(x => x.group === g).reduce((a, b) => a + b.qty, 0)
  const creditSum = creditItems.reduce((a, b) => a + (b.amount || 0), 0)
  const showBuy = site.id === 'el-centro' || countGroup('buy') > 0

  const filtered = allItems.filter(it => {
    if (filter !== 'all' && it.group !== filter) return false
    if (!query) return true
    const hay = `${it.prodName} ${it.label} ${it.detail} ${it.by}`.toLowerCase()
    return hay.includes(query)
  })

  const pills = [
    { id: 'all',    label: `Todos (${countGroup('all')})` },
    { id: 'in',     label: `Entradas (${countGroup('in')} · ${fmt(udsGroup('in'))} uds)` },
    { id: 'out',    label: `Salidas (${countGroup('out')} · ${fmt(udsGroup('out'))} uds)` },
    { id: 'gift',   label: `Cortesías (${countGroup('gift')} · ${fmt(udsGroup('gift'))} uds)` },
    { id: 'damage', label: `Daños (${countGroup('damage')} · ${fmt(udsGroup('damage'))} uds)` },
    { id: 'credit', label: `Cuentas por cobrar (${countGroup('credit')}${creditSum ? ' · ' + money(creditSum) : ''})` },
    ...(showBuy ? [{ id: 'buy', label: `Recompras (${countGroup('buy')} · ${fmt(udsGroup('buy'))} uds)` }] : [])
  ]

  return `
    <div class="stack">
      <div class="between">
        <div>
          <h1>Resumen de movimientos</h1>
          <p class="muted small">Historial completo de entradas, salidas, cortesías, daños y consumos registrados en <strong>${esc(site.name)}</strong>.</p>
        </div>
        ${myShifts.length > 1 ? `
          <select id="mov-shift-pick" style="max-width:280px">
            ${myShifts.map(sh => `<option value="${esc(sh.id)}" ${sh.id === shift?.id ? 'selected' : ''}>${dateShort(sh.date)} · ${sh.status === 'open' ? 'Jornada actual' : 'Cerrada'}</option>`).join('')}
          </select>` : ''}
      </div>

      <div class="kpis">
        <div class="kpi"><span class="k-label">Entradas</span><strong class="k-val ok">+${fmt(udsGroup('in'))} uds</strong><span class="k-sub">${countGroup('in')} movimiento(s)</span></div>
        <div class="kpi"><span class="k-label">Salidas</span><strong class="k-val warn">−${fmt(udsGroup('out'))} uds</strong><span class="k-sub">${countGroup('out')} envío(s)</span></div>
        <div class="kpi"><span class="k-label">Cortesías</span><strong class="k-val info">−${fmt(udsGroup('gift'))} uds</strong><span class="k-sub">${countGroup('gift')} registro(s)</span></div>
        <div class="kpi"><span class="k-label">Daños</span><strong class="k-val bad">−${fmt(udsGroup('damage'))} uds</strong><span class="k-sub">${countGroup('damage')} reporte(s)</span></div>
        <div class="kpi"><span class="k-label">Cuentas por cobrar</span><strong class="k-val">${money(creditSum)}</strong><span class="k-sub">${countGroup('credit')} registro(s)</span></div>
      </div>

      <div class="panel stack" style="gap:12px">
        <div class="row" style="gap:8px;flex-wrap:wrap">
          ${pills.map(p => `<button type="button" class="btn sm ${filter === p.id ? 'primary' : 'ghost'}" data-mov-filter="${p.id}">${esc(p.label)}</button>`).join('')}
        </div>
        <input type="search" id="mov-search" value="${esc(uiState.movQuery || '')}" placeholder="Buscar por producto, persona o motivo…" style="max-width:420px">

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Hora</th>
                <th>Tipo</th>
                <th>Producto / Movimiento</th>
                <th class="right">Cantidad / Valor</th>
                <th>Detalle / Responsable</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.length ? filtered.map(it => `
                <tr>
                  <td class="small muted" style="white-space:nowrap">${it.at ? timeShort(it.at) : '—'}</td>
                  <td><span class="tag ${it.cls}">${esc(it.label)}</span></td>
                  <td>
                    <div class="row" style="gap:8px;flex-wrap:nowrap">
                      ${it.prod ? productVisual(it.prod, view.categories.indexOf(it.prod.category)) : ''}
                      <div>
                        <strong>${esc(it.prodName)}</strong>
                        <div class="small muted">Registró: ${esc(it.by)}</div>
                      </div>
                    </div>
                  </td>
                  <td class="right" style="white-space:nowrap">
                    ${it.amount != null
                      ? `<strong class="money warn">${money(it.amount)}</strong>${it.qty ? `<div class="small muted">${fmt(it.qty)} uds</div>` : ''}`
                      : `<strong class="${it.cls}">${it.sign}${fmt(it.qty)} uds</strong>`}
                  </td>
                  <td class="small">
                    <div>${esc(it.detail)}</div>
                    ${it.proofImage ? `<button type="button" class="btn sm ghost" style="margin-top:4px" data-mov-photo="${esc(it.id)}">📷 Ver foto</button>` : ''}
                  </td>
                </tr>`).join('')
              : `<tr><td colspan="5" class="empty">No hay movimientos registrados${filter !== 'all' || query ? ' con este filtro' : ' en esta jornada'}.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    </div>`
}

export function bindBarMovementsEvents(ctx) {
  const { view, uiState, rerender } = ctx
  const shPick = document.getElementById('mov-shift-pick')
  if (shPick) shPick.onchange = () => { uiState.movShiftId = shPick.value; rerender() }

  document.querySelectorAll('[data-mov-filter]').forEach(btn => {
    btn.onclick = () => { uiState.movFilter = btn.dataset.movFilter; rerender() }
  })

  const search = document.getElementById('mov-search')
  if (search) {
    search.oninput = () => {
      uiState.movQuery = search.value
      const pos = search.selectionStart
      rerender()
      const next = document.getElementById('mov-search')
      if (next) { next.focus(); try { next.setSelectionRange(pos, pos) } catch {} }
    }
  }

  document.querySelectorAll('[data-mov-photo]').forEach(btn => {
    btn.onclick = () => {
      const m = (view.moves || []).find(x => x.id === btn.dataset.movPhoto)
      if (!m?.proofImage) return
      const prod = view.products.find(p => p.id === m.product)
      modal(`Foto de soporte · ${prod?.name || 'Movimiento'}`, `
        <div class="stack">
          <div class="small muted">${m.at ? timeShort(m.at) : ''} · ${esc(m.note || '')}</div>
          <img class="proof-img" src="${esc(m.proofImage)}" alt="Foto de soporte">
        </div>`)
    }
  })
}
