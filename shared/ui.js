import { logout } from './auth.js'
import { initPWA, isStandalone, triggerInstallPWA, notificationsStatus, requestAlertsPermission, sendCriticalAlert } from './notifications.js'

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]))

const nf = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0, useGrouping: 'always' })
export const fmt = v => (v == null || Number.isNaN(Number(v))) ? '—' : nf.format(Number(v))
export const money = v => (v == null || Number.isNaN(Number(v))) ? '—' : '$' + fmt(v)

export const dateShort = iso => {
  if (!iso) return '—'
  const d = iso.length === 10 ? iso + 'T12:00:00Z' : iso
  return new Date(d).toLocaleDateString('es-CO', {
    timeZone: 'America/Bogota', day: 'numeric', month: 'short', year: 'numeric'
  })
}

export const timeShort = iso => {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('es-CO', {
    timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: true
  })
}

export const icon = (name, size = 17, base = '..') =>
  `<svg width="${size}" height="${size}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><use href="${base}/assets/icons.svg#${esc(name)}"></use></svg>`

let toastTimer
export function toast(msg, isError = false) {
  let box = document.getElementById('toast')
  if (!box) {
    box = document.createElement('div')
    box.id = 'toast'
    box.setAttribute('role', 'status')
    box.setAttribute('aria-live', 'polite')
  }
  // Si hay un <dialog> abierto (Top Layer), montar el toast dentro del dialog para que SIEMPRE salga al frente
  const openDlg = document.querySelector('dialog[open]')
  const host = openDlg || document.body
  if (box.parentElement !== host) host.appendChild(box)

  clearTimeout(toastTimer)
  box.className = isError ? 'error' : ''
  box.textContent = msg
  box.hidden = false
  toastTimer = setTimeout(() => { box.hidden = true }, isError ? 5500 : 3000)
}

function getDialog() {
  let dlg = document.getElementById('dialog')
  if (!dlg) {
    dlg = document.createElement('dialog')
    dlg.id = 'dialog'
    document.body.appendChild(dlg)
  }
  return dlg
}

export function closeModal() {
  const dlg = getDialog()
  dlg._dirty = false
  if (dlg.open) dlg.close()
  dlg.innerHTML = ''
}

function tryCloseModalGuarded() {
  const dlg = getDialog()
  if (dlg._dirty && !confirm('¿Salir sin guardar? Perderás los datos que escribiste en este formulario.')) return
  closeModal()
}

export function modal(title, bodyHtml, wide = false) {
  const dlg = getDialog()
  dlg._dirty = false
  dlg.className = wide ? 'wide' : ''
  dlg.innerHTML = `
    <div class="modal-head between">
      <h2>${esc(title)}</h2>
      <button class="icon-btn" type="button" data-close-modal aria-label="Cerrar">${icon('x', 20)}</button>
    </div>
    <div class="modal-body">${bodyHtml}</div>`
  dlg.querySelector('[data-close-modal]').onclick = tryCloseModalGuarded
  if (!dlg._guardBound) {
    dlg._guardBound = true
    dlg.addEventListener('input', () => { dlg._dirty = true })
    dlg.addEventListener('change', () => { dlg._dirty = true })
    dlg.addEventListener('cancel', e => {
      if (dlg._dirty && !confirm('¿Salir sin guardar? Perderás los datos que escribiste en este formulario.')) {
        e.preventDefault()
      } else {
        dlg._dirty = false
      }
    })
    dlg.addEventListener('click', e => {
      if (e.target === dlg) tryCloseModalGuarded()
    })
  }
  if (!dlg.open) dlg.showModal()
  return dlg
}

export function formModal(title, fieldsHtml, onSave, submitText = 'Guardar', wide = false) {
  const dlg = modal(title, `
    <form id="modal-form">
      <div class="grid2">${fieldsHtml}</div>
      <div class="form-actions row">
        <button type="button" class="btn ghost" data-cancel>Cancelar</button>
        <button type="submit" class="btn primary">${esc(submitText)}</button>
      </div>
    </form>`, wide)
  dlg.querySelector('[data-cancel]').onclick = tryCloseModalGuarded
  let submitting = false
  dlg.querySelector('#modal-form').onsubmit = async e => {
    e.preventDefault()
    if (submitting) return
    const submitBtn = e.currentTarget.querySelector('button[type="submit"]')
    submitting = true
    if (submitBtn) submitBtn.disabled = true
    const data = Object.fromEntries(new FormData(e.currentTarget))
    try {
      const res = await onSave(data, e.currentTarget)
      if (res !== false) closeModal()
    } catch (err) {
      toast(err.message || 'Revisa los datos ingresados.', true)
    } finally {
      submitting = false
      if (submitBtn && dlg.open) submitBtn.disabled = false
    }
  }
}

export function renderTopbar({ roleLabel, tabs, activeTab, roleColor, extraRight = '' }) {
  document.documentElement.style.setProperty('--role-color', roleColor)
  const primaryTabs = tabs.slice(0, 2)
  const menuTabs = tabs.slice(2)
  const activeInMenu = menuTabs.find(t => t.id === activeTab)
  const menuBadges = menuTabs.reduce((a, t) => a + (Number(t.badge) || 0), 0)
  return `
    <header class="topbar-wrap">
      <div class="shell topbar">
        <div class="row" style="gap:14px">
          <a class="brand" href="../index.html" title="Inicio">
            <span class="brand-mark">${icon('boxes', 26)}</span>
            <span class="wordmark"><small>Grupo</small>Vueltabajero</span>
          </a>
          <span class="role-pill">${esc(roleLabel)}</span>
        </div>
        <nav class="main-nav" aria-label="Secciones del perfil">
          ${primaryTabs.map(t => `
            <button type="button" class="nav-item ${t.id === activeTab ? 'selected' : ''}" data-tab="${esc(t.id)}">
              ${icon(t.icon, 16)}
              <span>${esc(t.label)}</span>
              ${t.badge ? `<span class="counter">${t.badge}</span>` : ''}
            </button>`).join('')}
          ${menuTabs.length ? `
            <div class="nav-menu-wrap">
              <button type="button" class="nav-item ${activeInMenu ? 'selected' : ''}" id="btn-nav-menu" aria-expanded="false">
                <span>☰ Menú${activeInMenu ? ` · ${esc(activeInMenu.label)}` : ''}</span>
                ${menuBadges ? `<span class="counter">${menuBadges}</span>` : ''}
              </button>
              <div class="nav-menu-panel" id="nav-menu-panel" hidden>
                ${menuTabs.map(t => `
                  <button type="button" class="nav-menu-item ${t.id === activeTab ? 'selected' : ''}" data-tab="${esc(t.id)}">
                    <span class="row" style="gap:8px;flex-wrap:nowrap">${icon(t.icon, 16)}<span>${esc(t.label)}</span></span>
                    ${t.badge ? `<span class="counter">${t.badge}</span>` : ''}
                  </button>`).join('')}
              </div>
            </div>` : ''}
        </nav>
        ${extraRight ? `<div class="row" style="gap:6px;flex-wrap:nowrap">${extraRight}</div>` : ''}
      </div>
    </header>`
}

export function bindTopbarTools(rerender) {
  initPWA()
  // Indicador visual de conexión (avisa si se cae el Wi-Fi / datos en la barra)
  let offBar = document.getElementById('vb-offline-bar')
  if (!offBar) {
    offBar = document.createElement('div')
    offBar.id = 'vb-offline-bar'
    offBar.className = 'offline-banner'
    offBar.textContent = '⚠ Sin conexión a internet · Tus registros se guardan en este celular y se sincronizarán al volver la señal.'
    document.body.prepend(offBar)
  }
  const syncNetUI = () => { offBar.hidden = navigator.onLine }
  syncNetUI()
  if (!window.__vbNetListeners) {
    window.__vbNetListeners = true
    window.addEventListener('offline', () => {
      const b = document.getElementById('vb-offline-bar')
      if (b) b.hidden = false
    })
    window.addEventListener('online', () => {
      const b = document.getElementById('vb-offline-bar')
      if (b) b.hidden = true
      toast('✓ Conexión restablecida · sincronizando…')
    })
  }
  const menuBtn = document.getElementById('btn-nav-menu')
  const menuPanel = document.getElementById('nav-menu-panel')
  if (menuBtn && menuPanel) {
    menuBtn.onclick = e => {
      e.stopPropagation()
      const open = menuPanel.hidden
      if (open && window.innerWidth <= 780) {
        const rect = menuBtn.getBoundingClientRect()
        menuPanel.style.top = `${Math.round(rect.bottom + 8)}px`
      } else {
        menuPanel.style.top = ''
      }
      menuPanel.hidden = !open
      menuBtn.setAttribute('aria-expanded', String(open))
    }
    if (!window.__vbMenuOutsideBound) {
      window.__vbMenuOutsideBound = true
      document.addEventListener('click', e => {
        const p = document.getElementById('nav-menu-panel')
        const b = document.getElementById('btn-nav-menu')
        if (p && !p.hidden && !p.contains(e.target) && (!b || !b.contains(e.target))) {
          p.hidden = true
          if (b) b.setAttribute('aria-expanded', 'false')
        }
      })
    }
  }
  const instBtn = document.querySelector('[data-install-pwa]')
  if (instBtn) instBtn.onclick = () => triggerInstallPWA()

  const alertBtn = document.querySelector('[data-alerts-btn]')
  if (alertBtn) {
    alertBtn.onclick = async () => {
      const st = notificationsStatus()
      if (st === 'granted') {
        await sendCriticalAlert({
          title: '⚠️ Prueba de Stock Crítico · Vueltabajero',
          body: 'Así sonará y vibrará tu celular cuando una sede baje del mínimo.',
          tag: 'vb-test-alert'
        })
        toast('Alerta de prueba enviada (sonido + vibración)')
      } else if (st === 'denied') {
        modal('Cómo activar las alertas en tu celular', `
          <div class="stack">
            <div class="notice warn">Tu celular bloqueó el permiso de notificaciones anteriormente. Actívalo en 10 segundos así:</div>
            <div class="detail-capsule">
              <strong>En Android (App instalada):</strong>
              <span class="small muted">1. Mantén presionado el ícono de <strong>Vueltabajero</strong> en tu pantalla de inicio.<br>2. Toca <strong>Información de la app</strong> (ⓘ) → <strong>Notificaciones</strong> → Activar.</span>
            </div>
            <div class="detail-capsule">
              <strong>En Chrome (navegador):</strong>
              <span class="small muted">1. Toca el ícono de ajustes (<strong>⚯</strong>) a la izquierda de la dirección web arriba.<br>2. Toca <strong>Permisos</strong> → <strong>Notificaciones</strong> → <strong>Permitir</strong> y recarga.</span>
            </div>
            <div class="detail-capsule">
              <strong>En iPhone:</strong>
              <span class="small muted">Abre desde el ícono instalado en pantalla de inicio → Ajustes del iPhone → <strong>Vueltabajero</strong> → <strong>Notificaciones</strong> → Permitir.</span>
            </div>
          </div>`)
      } else {
        await requestAlertsPermission()
        rerender?.()
      }
    }
  }

  const outBtn = document.querySelector('[data-logout-btn]')
  if (outBtn) outBtn.onclick = () => logout('../index.html')
}

export function bottleSvg(idx) {
  const paths = [
    'M12 5h8v10c0 6 5 8 5 15v17q0 3-3 3H10q-3 0-3-3V30c0-7 5-9 5-15Z',
    'M12 6h8v9c0 4 7 5 7 10v22q0 3-3 3H8q-3 0-3-3V25c0-5 7-6 7-10Z',
    'M13 6h6l1 13q0 2 3 5 3 4 3 10v13q0 3-3 3H9q-3 0-3-3V34q0-6 3-10 3-3 3-5Z'
  ]
  const colors = ['#ffd31a', '#22c55e', '#d2dde9', '#38bdf8', '#bd9bf8']
  const d = paths[idx] || 'M12 6h8v6l6 9v26q0 3-3 3H9q-3 0-3-3V21l6-9Z'
  const c = colors[idx % colors.length]
  return `<svg width="24" height="40" viewBox="0 0 32 54" fill="none" style="color:${c};flex:none"><path d="${d}" stroke="currentColor" fill="currentColor" fill-opacity=".14" stroke-width="2.2"/><rect x="10.5" y="2" width="11" height="7" rx="1.6" fill="currentColor"/><rect x="9.5" y="27" width="13" height="14" rx="3" fill="currentColor" opacity=".88"/></svg>`
}
