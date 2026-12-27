/* =====================================================================
   Control Rápido de Botellas — EXCLUSIVO MI HERMANO Y YO (Solo Local)
   - Guardado 100% en localStorage (NO modifica la BD ni el cuadre oficial)
   - Permite ir sumando +1 apenas se vende cada botella de licor y ver al
     instante cuántas deben quedar en barra.
   ===================================================================== */
import { esc, fmt, money, toast, modal } from './ui.js'
import { haptic } from './notifications.js'

const STORAGE_KEY = 'vb_vallenato_botellas_v1'

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') {
        return {
          sold: parsed.sold || {},       // { [prodId]: number }
          extraIds: parsed.extraIds || [], // licores añadidos manualmente
          log: parsed.log || [],         // últimas ventas [{ prodId, name, delta, at }]
          hideTotals: Boolean(parsed.hideTotals),
          updatedAt: parsed.updatedAt || null
        }
      }
    }
  } catch {}
  return { sold: {}, extraIds: [], log: [], hideTotals: false, updatedAt: null }
}

function saveState(st) {
  st.updatedAt = new Date().toISOString()
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(st)) } catch {}
}

function getLiquorRows(view, st) {
  const site = view.sites[0]
  const openShift = view.shifts.find(sh => sh.location === site?.id && sh.status === 'open')
  const sheet = openShift?.summary?.sheet || []
  const allLiquors = view.products.filter(p => p.active && p.category === 'Licores')

  const rows = allLiquors.map(p => {
    const shRow = sheet.find(r => r.product === p.id)
    const avail = shRow ? Math.max(0, Number(shRow.total || 0)) : Math.max(0, Number(view.stock?.[site?.id]?.[p.id]?.qty || 0))
    const sold = Math.max(0, Number(st.sold[p.id] || 0))
    const left = Math.max(0, avail - sold)
    return { p, avail, sold, left }
  })

  // Mostrar automáticamente todos los licores que tengan stock > 0, ventas > 0, o fueron añadidos manualmente
  return rows
    .filter(r => r.avail > 0 || r.sold > 0 || st.extraIds.includes(r.p.id))
    .sort((a, b) => {
      if (b.avail !== a.avail) return b.avail - a.avail
      return a.p.name.localeCompare(b.p.name, 'es')
    })
}

export function renderVallenatoBotellasView(ctx) {
  const { view } = ctx
  const st = loadState()
  const rows = getLiquorRows(view, st)
  const totalSold = rows.reduce((a, r) => a + r.sold, 0)
  const totalLeft = rows.reduce((a, r) => a + r.left, 0)
  const totalMoney = rows.reduce((a, r) => a + r.sold * (r.p.price || 0), 0)

  return `
    <section class="panel stack" id="vb-vallenato-botellas" style="border-color:rgba(255,138,31,.38);background:linear-gradient(180deg,rgba(255,138,31,.07),rgba(11,16,27,.92))">
      <div class="between" style="flex-wrap:wrap;gap:10px">
        <div>
          <span class="tag warn" style="margin-bottom:4px">Solo local · Mi Hermano y Yo</span>
          <h2 style="margin-top:4px">🍾 Botellas vendidas al instante</h2>
          <p class="small muted">Pulsa <strong>+1</strong> apenas salga una botella de licor para saber en todo momento cuántas te quedan en barra.</p>
        </div>
        <div class="row" style="gap:6px;flex-wrap:wrap">
          <button type="button" class="btn sm ghost" id="vb-bot-toggle-hide">${st.hideTotals ? '👁 Mostrar totales' : '🙈 Ocultar totales'}</button>
          <button type="button" class="btn sm ghost" id="vb-bot-add">+ Otro licor</button>
          <button type="button" class="btn sm ghost" id="vb-bot-reset" style="color:var(--red)">↺ Reiniciar</button>
        </div>
      </div>

      ${!st.hideTotals ? `
        <div class="grid3">
          <div class="metric"><span>Botellas anotadas</span><strong class="money warn">${fmt(totalSold)}</strong><small>Vendidas en este conteo</small></div>
          <div class="metric"><span>Deben quedar en barra</span><strong class="money ok">${fmt(totalLeft)}</strong><small>Según stock actual</small></div>
          <div class="metric"><span>Valor estimado</span><strong class="money info">${money(totalMoney)}</strong><small>Solo referencia local</small></div>
        </div>` : ''}

      ${rows.length ? `
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px">
          ${rows.map(r => {
            const img = r.p.image ? String(r.p.image).replace(/\.png$/i, '.webp') : null
            const leftCls = r.left === 0 ? 'bad' : r.left <= 1 ? 'warn' : 'ok'
            return `
              <div class="panel" style="padding:12px;display:flex;flex-direction:column;gap:10px;border-color:${r.sold > 0 ? 'rgba(255,138,31,.45)' : 'var(--line)'}">
                <div class="row" style="gap:10px;flex-wrap:nowrap;align-items:center">
                  ${img ? `<img class="prod-thumb" src="../assets/productos/${esc(img)}" alt="${esc(r.p.name)}" loading="lazy">` : ''}
                  <div style="min-width:0;flex:1">
                    <strong style="display:block;font-size:.92rem;line-height:1.2">${esc(r.p.name)}</strong>
                    <div class="small muted" style="margin-top:3px">
                      Disp: <strong>${fmt(r.avail)}</strong> · Vendidas: <strong style="color:#ff8a1f">${fmt(r.sold)}</strong>
                    </div>
                  </div>
                  <div style="text-align:right">
                    <div class="small muted" style="font-size:.66rem;text-transform:uppercase">Quedan</div>
                    <strong class="${leftCls}" style="font-size:1.3rem;line-height:1">${fmt(r.left)}</strong>
                  </div>
                </div>
                <div class="row" style="gap:8px;flex-wrap:nowrap">
                  <button type="button" class="btn sm ghost" data-vbot-step="${esc(r.p.id)}|-1" style="min-width:44px;min-height:40px;font-size:1.05rem" ${r.sold <= 0 ? 'disabled' : ''}>−</button>
                  <button type="button" class="btn primary" data-vbot-step="${esc(r.p.id)}|1" style="flex:1;min-height:40px;font-size:.9rem">+1 Botella vendida</button>
                </div>
              </div>`
          }).join('')}
        </div>` : `
        <div class="empty">Aún no hay botellas de licor con inventario en Mi Hermano y Yo. Cuando confirmes el inventario inicial o agregues un licor aparecerán aquí automáticamente.</div>`}
    </section>`
}

export function bindVallenatoBotellasEvents(ctx) {
  const { view, rerender } = ctx
  const root = document.getElementById('vb-vallenato-botellas')
  if (!root) return

  root.querySelectorAll('[data-vbot-step]').forEach(btn => {
    btn.onclick = () => {
      const [prodId, deltaStr] = btn.dataset.vbotStep.split('|')
      const delta = parseInt(deltaStr, 10)
      const st = loadState()
      const cur = Math.max(0, Number(st.sold[prodId] || 0))
      const next = Math.max(0, cur + delta)
      st.sold[prodId] = next
      const prod = view.products.find(p => p.id === prodId)
      st.log.unshift({ prodId, name: prod?.name || prodId, delta, at: new Date().toISOString() })
      if (st.log.length > 60) st.log.length = 60
      saveState(st)
      haptic(20)
      rerender()
    }
  })

  const hideBtn = document.getElementById('vb-bot-toggle-hide')
  if (hideBtn) {
    hideBtn.onclick = () => {
      const st = loadState()
      st.hideTotals = !st.hideTotals
      saveState(st)
      rerender()
    }
  }

  const addBtn = document.getElementById('vb-bot-add')
  if (addBtn) {
    addBtn.onclick = () => {
      const st = loadState()
      const shownIds = new Set(getLiquorRows(view, st).map(r => r.p.id))
      const available = view.products
        .filter(p => p.active && p.category === 'Licores' && !shownIds.has(p.id))
        .sort((a, b) => a.name.localeCompare(b.name, 'es'))
      if (!available.length) return toast('Todos los licores del catálogo ya están visibles.')
      const dlg = modal('Agregar licor a la lista rápida', `
        <form id="vbot-add-form" class="stack">
          <label class="field">Selecciona el licor
            <select name="prodId" required>
              <option value="" selected disabled>— Selecciona un licor —</option>
              ${available.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}
            </select>
          </label>
          <div class="form-actions row">
            <button type="button" class="btn ghost" id="vbot-add-cancel">Cancelar</button>
            <button type="submit" class="btn primary">Agregar</button>
          </div>
        </form>`)
      dlg.querySelector('#vbot-add-cancel').onclick = () => dlg.close()
      dlg.querySelector('#vbot-add-form').onsubmit = e => {
        e.preventDefault()
        const prodId = new FormData(e.currentTarget).get('prodId')
        if (!prodId) return
        const curSt = loadState()
        if (!curSt.extraIds.includes(prodId)) curSt.extraIds.push(prodId)
        saveState(curSt)
        dlg.close()
        toast('Licor agregado al control rápido')
        rerender()
      }
    }
  }

  const resetBtn = document.getElementById('vb-bot-reset')
  if (resetBtn) {
    resetBtn.onclick = () => {
      if (!confirm('¿Reiniciar a 0 el conteo rápido local de botellas vendidas? (No afecta tu inventario real en Supabase).')) return
      saveState({ sold: {}, extraIds: [], log: [], hideTotals: false })
      toast('Conteo rápido de botellas reiniciado a 0')
      rerender()
    }
  }
}
