// Mini-Fenster ("Bild im Bild"), das über anderen Programmen schwebt.
// 1) Document Picture-in-Picture (Chrome/Edge am PC): echtes kleines Fenster mit Bedienknöpfen.
// 2) Fallback Video-PiP (Android Chrome, Safari): Werte werden als Video-Bild gezeichnet.
import { live } from './devices.js';
import { fmtTime } from './util.js';

let pipWin = null;
let videoEl = null;

export const miniSupported = () => 'documentPictureInPicture' in window || (document.pictureInPictureEnabled ?? false) || !!HTMLVideoElement.prototype.webkitSetPresentationMode;

function data(player) {
  const tw = player.targetWatts();
  const gw = player.guideWatts();
  return {
    power: live.power3s ?? '--',
    target: tw ?? (gw != null ? `~${gw}` : `${player.grade}%`),
    hr: live.hr ?? '--',
    cad: live.cadence != null ? Math.round(live.cadence) : '--',
    elapsed: fmtTime(player.samples.length),
    step: player.isFree ? '' : fmtTime(player.stepRemaining),
    state: player.state === 'paused' ? 'PAUSE' : player.autoPaused ? 'Treten zum Starten' : '',
    mode: player.ergActive ? 'ERG' : `${player.grade}%`,
  };
}

const CSS = `
  *{box-sizing:border-box;margin:0}
  body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0b1220;color:#e5e7eb;height:100vh;display:flex;flex-direction:column;padding:8px;gap:6px;user-select:none}
  .row{display:flex;gap:6px;flex:1}
  .t{flex:1;background:#111a2e;border-radius:8px;display:flex;flex-direction:column;align-items:center;justify-content:center;min-width:0}
  .t b{font-size:clamp(18px,9vw,44px);line-height:1;font-variant-numeric:tabular-nums}
  .t small{font-size:11px;color:#94a3b8}
  .pw b{color:#facc15}.hr b{color:#f87171}
  .bar{display:flex;gap:6px;align-items:center;font-size:13px;color:#cbd5e1}
  .bar span{flex:1;font-variant-numeric:tabular-nums}
  button{background:#1e293b;color:#e5e7eb;border:0;border-radius:6px;padding:4px 10px;font-size:15px;cursor:pointer}
  button:hover{background:#334155}
  .st{color:#fbbf24;font-weight:600}
`;

export async function openMini(player) {
  if ('documentPictureInPicture' in window) return openDocPip(player);
  return openVideoPip(player);
}

async function openDocPip(player) {
  if (pipWin && !pipWin.closed) { pipWin.focus?.(); return; }
  pipWin = await window.documentPictureInPicture.requestWindow({ width: 360, height: 200 });
  const d = pipWin.document;
  d.title = 'Radtrainer';
  const st = d.createElement('style'); st.textContent = CSS; d.head.append(st);
  d.body.innerHTML = `
    <div class="row">
      <div class="t pw"><b id="p">--</b><small>Watt · Ziel <span id="tg">--</span></small></div>
      <div class="t hr"><b id="h">--</b><small>Puls</small></div>
    </div>
    <div class="row">
      <div class="t"><b id="c">--</b><small>rpm</small></div>
      <div class="t"><b id="s">--</b><small>Intervall</small></div>
      <div class="t"><b id="e">--</b><small>Gesamt</small></div>
    </div>
    <div class="bar"><span class="st" id="state"></span>
      <button id="dn" title="leichter">−</button><button id="up" title="schwerer">+</button><button id="pp">⏯</button></div>`;
  const $ = (id) => d.getElementById(id);
  $('dn').onclick = () => player.adjust(-1);
  $('up').onclick = () => player.adjust(1);
  $('pp').onclick = () => player.toggle();
  const upd = () => {
    const x = data(player);
    $('p').textContent = x.power; $('tg').textContent = x.target; $('h').textContent = x.hr; $('c').textContent = x.cad;
    $('s').textContent = x.step || '–'; $('e').textContent = x.elapsed; $('state').textContent = x.state || x.mode;
  };
  const off = player.on('tick', upd);
  const offF = player.on('finished', () => pipWin?.close());
  upd();
  pipWin.addEventListener('pagehide', () => { off(); offF(); pipWin = null; });
}

async function openVideoPip(player) {
  if (videoEl) { closeMini(); }
  const c = document.createElement('canvas');
  c.width = 480; c.height = 270;
  const g = c.getContext('2d');
  const draw = () => {
    const x = data(player);
    g.fillStyle = '#0b1220'; g.fillRect(0, 0, 480, 270);
    const tile = (tx, ty, w, hh, val, label, color) => {
      g.fillStyle = '#111a2e'; g.fillRect(tx, ty, w, hh);
      g.fillStyle = color; g.font = `bold ${hh * 0.5}px system-ui,sans-serif`; g.textAlign = 'center';
      g.fillText(String(val), tx + w / 2, ty + hh * 0.6);
      g.fillStyle = '#94a3b8'; g.font = '18px system-ui,sans-serif'; g.fillText(label, tx + w / 2, ty + hh * 0.88);
    };
    tile(8, 8, 228, 130, x.power, `Watt · Ziel ${x.target}`, '#facc15');
    tile(244, 8, 228, 130, x.hr, 'Puls', '#f87171');
    tile(8, 146, 150, 116, x.cad, 'rpm', '#e5e7eb');
    tile(165, 146, 150, 116, x.step || '–', 'Intervall', '#e5e7eb');
    tile(322, 146, 150, 116, x.elapsed, x.state || 'Gesamt', '#e5e7eb');
  };
  draw();
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.autoplay = true;
  v.style.cssText = 'position:fixed;right:0;bottom:0;width:2px;height:2px;opacity:0.01;pointer-events:none';
  v.srcObject = c.captureStream(4);
  document.body.append(v);
  videoEl = v;
  let last = 0;
  const off = player.on('tick', () => { const n = Date.now(); if (n - last > 450) { last = n; draw(); } });
  const cleanup = () => { off(); v.remove(); if (videoEl === v) videoEl = null; };
  v.addEventListener('leavepictureinpicture', cleanup);
  v.addEventListener('webkitpresentationmodechanged', () => { if (v.webkitPresentationMode === 'inline') cleanup(); });
  await v.play();
  if (v.requestPictureInPicture) await v.requestPictureInPicture();
  else if (v.webkitSetPresentationMode) v.webkitSetPresentationMode('picture-in-picture');
  else { cleanup(); throw new Error('Bild-im-Bild wird von diesem Browser nicht unterstützt.'); }
}

export function closeMini() {
  try { pipWin?.close(); } catch { /* egal */ }
  if (videoEl && document.pictureInPictureElement === videoEl) document.exitPictureInPicture().catch(() => {});
}
