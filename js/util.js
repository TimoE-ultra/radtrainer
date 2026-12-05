// Kleine Hilfsfunktionen, die überall gebraucht werden.

export class Emitter {
  constructor() { this._l = {}; }
  on(ev, fn) { (this._l[ev] ??= []).push(fn); return () => this.off(ev, fn); }
  off(ev, fn) { this._l[ev] = (this._l[ev] || []).filter((f) => f !== fn); }
  emit(ev, data) { for (const f of [...(this._l[ev] || [])]) { try { f(data); } catch (e) { console.error(e); } } }
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const pad = (n) => String(n).padStart(2, '0');

/** Sekunden -> h:mm:ss bzw. m:ss */
export function fmtTime(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Sekunden -> "45 min" / "1 h 30 min" */
export function fmtDur(sec) {
  const m = Math.round((sec || 0) / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/** Dauer-Eingabe "1:30", "1,5" oder "90s" -> Sekunden */
export function parseDur(str) {
  str = String(str).trim().replace(',', '.');
  if (/^\d+:\d{1,2}$/.test(str)) { const [m, s] = str.split(':').map(Number); return m * 60 + s; }
  if (/s$/i.test(str)) return Math.round(parseFloat(str));
  const v = parseFloat(str);
  return Number.isFinite(v) ? Math.round(v * 60) : NaN;
}
/** Sekunden -> Eingabeformat für Minuten */
export function durInput(sec) {
  return sec % 60 === 0 ? String(sec / 60) : `${Math.floor(sec / 60)}:${pad(sec % 60)}`;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let toastTimer;
export function toast(msg, ms = 3000) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

/** Datei speichern – auf iOS über das Teilen-Menü (z. B. "In Dateien sichern" / OneDrive). */
export async function saveFile(filename, text, mime = 'application/octet-stream') {
  const blob = new Blob([text], { type: mime });
  if (isIOS() && navigator.canShare) {
    const file = new File([blob], filename, { type: mime });
    if (navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: filename }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** Datei auswählen und als Text lesen */
export function pickFile(accept) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.onchange = async () => {
      const f = inp.files?.[0];
      resolve(f ? { name: f.name, text: await f.text() } : null);
    };
    inp.click();
  });
}

/** Einfacher Dialog. actions: [{label, value, primary, danger}] -> Promise<value|null> */
export function modal({ title = '', body = '', actions = [{ label: 'OK', value: true, primary: true }], onOpen } = {}) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-bg';
    wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
      ${title ? `<h2>${esc(title)}</h2>` : ''}
      <div class="modal-body">${body}</div>
      <div class="modal-actions">${actions.map((a, i) => `<button data-i="${i}" class="btn ${a.primary ? 'primary' : ''} ${a.danger ? 'danger' : ''}">${esc(a.label)}</button>`).join('')}</div>
    </div>`;
    const close = (v) => { wrap.remove(); resolve(v); };
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap) return close(null);
      const b = e.target.closest('button[data-i]');
      if (b) {
        const a = actions[+b.dataset.i];
        close(typeof a.value === 'function' ? a.value(wrap) : a.value);
      }
    });
    document.body.append(wrap);
    onOpen?.(wrap);
    wrap.querySelector('input')?.focus();
  });
}

export async function promptNumber(title, value, { unit = '', min = 0, max = 9999, hint = '' } = {}) {
  const v = await modal({
    title,
    body: `${hint ? `<p class="muted">${esc(hint)}</p>` : ''}<label class="field"><input type="number" inputmode="numeric" id="pn" value="${esc(value)}" min="${min}" max="${max}"> <span>${esc(unit)}</span></label>`,
    actions: [{ label: 'Abbrechen', value: null }, { label: 'Speichern', primary: true, value: (w) => w.querySelector('#pn').value }],
  });
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

export const confirmDlg = (title, text, okLabel = 'OK', danger = false) =>
  modal({ title, body: `<p>${esc(text)}</p>`, actions: [{ label: 'Abbrechen', value: false }, { label: okLabel, value: true, primary: !danger, danger }] });
