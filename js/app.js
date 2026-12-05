// Oberfläche / Navigation
import { $, $$, esc, fmtTime, fmtDur, parseDur, durInput, toast, modal, promptNumber, confirmDlg, saveFile, pickFile, isIOS } from './util.js';
import { bleSupported } from './ble.js';
import { bus, live, trainer, hrm, simTrainer, simHr, plays, activeTrainer, activeHr, connectDemo, disconnectDemo, connectPlay, autoReconnect, canAutoReconnect } from './devices.js';
import { BUTTONS, buttonLabel } from './zwiftplay.js';
import { BUILTIN, CATEGORIES, flatten, estimate, totalDuration, zoneOf, parseZwo, toZwo } from './workouts.js';
import { settings, saveSettings, store, customWorkouts, saveCustomWorkout, deleteCustomWorkout, listRides, getRide, deleteRide, exportAll, mergeData } from './storage.js';
import { current, startSession, playerBus, unlockAudio } from './player.js';
import { profileSvg, updateProfile, rideSvg } from './chart.js';
import { openMini, miniSupported } from './pip.js';
import { rideToTcx } from './export.js';
import { login, logout, isLoggedIn, handleRedirect, syncNow, scheduleSync, syncState, syncBus } from './sync.js';

const view = $('#view');
const allWorkouts = () => [...BUILTIN, ...customWorkouts()];
const findWorkout = (id) => allWorkouts().find((w) => w.id === id);
const wkg = () => (settings.weight ? (settings.ftp / settings.weight).toFixed(2) : '–');

// ---------------- Router ----------------
let cleanup = null;
const routes = [
  [/^#\/?$/, homeView],
  [/^#\/workouts$/, workoutsView],
  [/^#\/w\/(.+)$/, workoutDetailView],
  [/^#\/edit\/(.+)$/, editorView],
  [/^#\/ride$/, rideView],
  [/^#\/history$/, historyView],
  [/^#\/ride\/(.+)$/, rideDetailView],
  [/^#\/settings$/, settingsView],
];
function router() {
  try { cleanup?.(); } catch (e) { console.error(e); }
  cleanup = null;
  const h = location.hash || '#/';
  document.body.classList.toggle('riding', h === '#/ride');
  for (const [re, fn] of routes) {
    const m = h.match(re);
    if (m) { const r = fn(...m.slice(1).map(decodeURIComponent)); cleanup = typeof r === 'function' ? r : null; break; }
  }
  $$('.tabbar a').forEach((a) => a.classList.toggle('active', h === a.getAttribute('href') || (a.dataset.prefix && h.startsWith(a.dataset.prefix))));
  window.scrollTo(0, 0);
  updateBanner();
}
window.addEventListener('hashchange', router);

// ---------------- Kopfzeile: Gerätestatus ----------------
const STATUS_TXT = { connected: 'verbunden', connecting: 'verbinde …', reconnecting: 'verbinde neu …', disconnected: 'getrennt' };
function updateChips() {
  const t = activeTrainer(), h = activeHr();
  const ct = $('#chip-tr'), ch = $('#chip-hr');
  ct.className = `chip ${t.status}`;
  ch.className = `chip ${h.status}`;
  ct.querySelector('span').textContent = t.status === 'connected' ? `${live.power3s ?? 0} W` : 'Trainer';
  ch.querySelector('span').textContent = h.status === 'connected' ? `${live.hr ?? '--'} bpm` : 'Puls';
}
bus.on('status', () => { updateChips(); if (!location.hash || location.hash === '#/') homeView.refreshDevices?.(); });
let chipT = 0;
bus.on('live', () => { const n = Date.now(); if (n - chipT > 500) { chipT = n; updateChips(); } });

async function connectDevice(kind) {
  if (!bleSupported()) { showBleHelp(); return; }
  try {
    if (kind === 'play') { const p = await connectPlay(); toast(`${p.label} verbunden – eine Taste drücken, um die Seite zu erkennen`); return; }
    const dev = kind === 'trainer' ? trainer : hrm;
    (kind === 'trainer' ? simTrainer : simHr).disconnect();
    await dev.connect();
    toast(`${dev.name || 'Gerät'} verbunden`);
  } catch (e) {
    if (e.name === 'NotFoundError') return; // Auswahl abgebrochen
    toast('Verbindung fehlgeschlagen: ' + e.message, 5000);
  }
}
const devBySlot = (slot) => (slot === 'trainer' ? activeTrainer() : slot === 'hr' ? activeHr() : plays.find((p) => p.slot === slot));
function chipClick(kind) {
  const dev = kind === 'trainer' ? activeTrainer() : activeHr();
  if (dev.status === 'disconnected') connectDevice(kind); else location.hash = '#/';
}
$('#chip-tr').onclick = () => chipClick('trainer');
$('#chip-hr').onclick = () => chipClick('hr');

function showBleHelp() {
  modal({
    title: 'Bluetooth nicht verfügbar',
    body: `<p>Dieser Browser unterstützt kein <b>Web Bluetooth</b>.</p>
      <ul>
        <li><b>Windows / Android:</b> Google Chrome oder Microsoft Edge verwenden.</li>
        <li><b>iPhone / iPad:</b> Safari kann kein Bluetooth. Kostenlose App <b>„Bluefy – Web BLE Browser“</b> aus dem App Store installieren und diese Seite darin öffnen.</li>
      </ul>
      <p>Zum Ausprobieren ohne Geräte gibt es den <b>Demo-Modus</b> auf der Startseite.</p>`,
  });
}

// ---------------- Zwift Play: Tastenbelegung ----------------
const ACTIONS = [['none', '– keine –'], ['up', 'Schwerer (+)'], ['down', 'Leichter (−)'], ['pause', 'Pause / Weiter'], ['skip', 'Nächstes Intervall'], ['back', 'Intervall zurück'], ['erg', 'ERG an/aus']];
const DEFAULT_MAP = {
  'R.shift': 'up', 'R.paddle': 'up', 'R.y': 'up', 'R.b': 'down', 'R.a': 'skip', 'R.z': 'erg', 'R.on': 'none',
  'L.shift': 'down', 'L.paddle': 'down', 'L.y': 'up', 'L.b': 'down', 'L.a': 'skip', 'L.z': 'back', 'L.on': 'none',
};
const actionFor = (id) => settings.buttonMap?.[id] ?? DEFAULT_MAP[id] ?? 'none';
bus.on('button', ({ id, device }) => {
  const a = actionFor(id);
  if (a === 'none') return;
  const p = current;
  if (!p || p.state === 'finished') { toast(`${buttonLabel(id)} – kein Training aktiv`); return; }
  ({ up: () => p.adjust(1), down: () => p.adjust(-1), pause: () => p.toggle(), skip: () => p.skip(1), back: () => p.skip(-1), erg: () => p.toggleErg() })[a]?.();
  if (settings.playVibrate) device.vibrate();
});
bus.on('warning', (msg) => toast(msg, 8000));

// Banner "Training läuft"
function updateBanner() {
  const b = $('#ridebanner');
  b.hidden = !(current && current.state !== 'finished' && location.hash !== '#/ride');
}
playerBus.on('new', updateBanner);

// ---------------- Start ----------------
function homeView() {
  const render = async () => {
    const rides = await listRides();
    const last = rides[0];
    const week = rides.filter((r) => r.startedAt > Date.now() - 7 * 864e5);
    const weekTss = week.reduce((a, r) => a + (r.tss || 0), 0);
    const weekTime = week.reduce((a, r) => a + (r.duration || 0), 0);
    view.innerHTML = `
      ${bleSupported() ? '' : `<div class="card warn"><b>Kein Bluetooth in diesem Browser.</b> ${isIOS() ? 'Auf iPhone/iPad bitte die App „Bluefy“ verwenden.' : 'Bitte Chrome oder Edge verwenden.'} <a href="#" id="blehelp">Mehr</a></div>`}
      <section class="card hero">
        <div>
          <div class="label">Deine FTP</div>
          <div class="ftp"><b>${settings.ftp}</b> W <span class="muted">· ${wkg()} W/kg</span></div>
        </div>
        <div class="btnrow">
          <button class="btn" id="ftp-edit">FTP eintragen</button>
          <button class="btn primary" id="ftp-test">FTP-Test</button>
        </div>
      </section>

      <section class="card">
        <h2>Geräte</h2>
        <div id="devices"></div>
      </section>

      <section class="grid2">
        <a class="bigbtn primary" href="#/workouts"><span>📋</span>Training wählen</a>
        <button class="bigbtn" id="freeride"><span>🚴</span>Freies Fahren</button>
      </section>

      <section class="card">
        <h2>Diese Woche</h2>
        <div class="stats">
          <div><b>${week.length}</b><small>Einheiten</small></div>
          <div><b>${fmtDur(weekTime)}</b><small>Zeit</small></div>
          <div><b>${weekTss}</b><small>TSS</small></div>
        </div>
        ${last ? `<a class="row-link" href="#/ride/${esc(last.id)}">Letzte Fahrt: <b>${esc(last.name)}</b> · ${new Date(last.startedAt).toLocaleDateString('de-DE')} · ${fmtDur(last.duration)} · ${last.avgPower} W</a>` : '<p class="muted">Noch keine Fahrten – los geht\'s!</p>'}
      </section>`;
    $('#blehelp')?.addEventListener('click', (e) => { e.preventDefault(); showBleHelp(); });
    $('#ftp-edit').onclick = editFtp;
    $('#ftp-test').onclick = chooseFtpTest;
    $('#freeride').onclick = () => beginRide(null);
    homeView.refreshDevices();
  };
  homeView.refreshDevices = () => {
    const el = $('#devices');
    if (!el) return;
    const row = (slot, label, dev, connectKind = slot) => `
      <div class="device ${dev.status}">
        <span class="dot"></span>
        <div class="grow"><b>${label}</b><small>${dev.status === 'disconnected' ? 'nicht verbunden' : `${esc(dev.name)} · ${STATUS_TXT[dev.status]}${dev.battery != null ? ` · Akku ${dev.battery} %` : ''}`}</small></div>
        ${dev.status === 'disconnected' ? `<button class="btn primary" data-connect="${connectKind}">Koppeln</button>` : `<button class="btn" data-disconnect="${slot}">Trennen</button>`}
      </div>`;
    const demo = simTrainer.status !== 'disconnected' || simHr.status !== 'disconnected';
    const playRows = plays.filter((p, i) => p.status !== 'disconnected' || i === 0 || plays[i - 1].status !== 'disconnected')
      .map((p) => row(p.slot, p.status === 'disconnected' ? 'Zwift Play Controller' : p.label, p, 'play')).join('');
    el.innerHTML = row('trainer', 'Rollentrainer (Zwift Hub One)', activeTrainer()) + row('hr', 'Brustgurt (HRM-Pro)', activeHr()) + playRows +
      `<div class="demo-row"><label class="switch"><input type="checkbox" id="demo" ${demo ? 'checked' : ''}><span></span> Demo-Modus (ohne Geräte ausprobieren)</label></div>
       <p class="hint">Koppeln: Gerät aufwecken, auf „Koppeln“ tippen und im Auswahlfenster das Gerät wählen. Zwift Hub: kurz treten · HRM-Pro: Gurt anfeuchten und anlegen · Zwift Play: beide Teile einzeln koppeln (Taste kurz drücken, bis die LED blinkt).
       ${canAutoReconnect() ? 'Gekoppelte Geräte verbinden sich beim nächsten Start automatisch.' : 'Hinweis: Dieser Browser merkt sich Geräte nicht – nach jedem Start einmal auf „Koppeln“ tippen.'}</p>`;
    $$('[data-connect]', el).forEach((b) => (b.onclick = () => connectDevice(b.dataset.connect)));
    $$('[data-disconnect]', el).forEach((b) => (b.onclick = () => devBySlot(b.dataset.disconnect).disconnect()));
    $('#demo', el).onchange = async (e) => { if (e.target.checked) await connectDemo(); else disconnectDemo(); };
  };
  render();
  const off = store.on('settings', render);
  return () => { off(); homeView.refreshDevices = null; };
}

async function editFtp() {
  const v = await promptNumber('FTP eintragen', settings.ftp, { unit: 'Watt', min: 50, max: 600, hint: 'Functional Threshold Power: die Leistung, die du etwa eine Stunde halten kannst. Alle Trainings passen sich daran an.' });
  if (v) { saveSettings({ ftp: Math.round(v) }); toast(`FTP auf ${Math.round(v)} W gesetzt`); scheduleSync(); }
}

async function chooseFtpTest() {
  const v = await modal({
    title: 'FTP-Test wählen',
    body: `<p><b>Rampentest</b> (empfohlen, ca. 20–25 min): Die Leistung steigt jede Minute, bis du nicht mehr kannst. Kurz und einfach.</p>
      <p><b>20-Minuten-Test</b> (ca. 65 min): Klassisch, genauer für gleichmäßige Fahrer, aber anstrengender und erfordert gutes Pacing.</p>
      <p class="muted">Ausgeruht testen. Der Test schlägt am Ende eine neue FTP vor.</p>`,
    actions: [{ label: 'Abbrechen', value: null }, { label: '20 Minuten', value: 'ftp-20' }, { label: 'Rampentest', value: 'ftp-ramp', primary: true }],
  });
  if (v) location.hash = `#/w/${v}`;
}

// ---------------- Trainingsliste ----------------
const DUR_FILTERS = [
  ['all', 'Alle', () => true], ['s', 'bis 45 min', (d) => d <= 2700], ['m', '~1 h', (d) => d > 2700 && d <= 4800],
  ['l', '1,5–2 h', (d) => d > 4800 && d <= 7800], ['xl', 'über 2 h', (d) => d > 7800],
];
let wFilter = { dur: 'all', cat: 'all' };
function workoutsView() {
  const render = () => {
    const list = allWorkouts().map((w) => ({ w, e: estimate(w, settings.ftp) }));
    const cats = CATEGORIES.filter((c) => list.some((x) => (x.w.builtin ? x.w.category : 'Eigene') === c || x.w.category === c));
    const df = DUR_FILTERS.find((f) => f[0] === wFilter.dur)[2];
    const shown = list.filter(({ w, e }) => df(e.dur) && (wFilter.cat === 'all' || w.category === wFilter.cat || (wFilter.cat === 'Eigene' && !w.builtin)));
    view.innerHTML = `
      <div class="pagehead"><h1>Trainings</h1>
        <div class="btnrow"><button class="btn" id="imp">Importieren</button><a class="btn primary" href="#/edit/new">+ Neu</a></div></div>
      <div class="chips-row">${DUR_FILTERS.map(([k, l]) => `<button class="fchip ${wFilter.dur === k ? 'on' : ''}" data-dur="${k}">${l}</button>`).join('')}</div>
      <div class="chips-row">${['all', ...cats].map((c) => `<button class="fchip ${wFilter.cat === c ? 'on' : ''}" data-cat="${esc(c)}">${c === 'all' ? 'Alle Arten' : esc(c)}</button>`).join('')}</div>
      <div class="wlist">${shown.map(({ w, e }) => `
        <a class="wcard" href="#/w/${esc(w.id)}">
          ${profileSvg(flatten(w.segments), { h: 60, cls: 'mini' })}
          <div class="wmeta"><b>${esc(w.name)}</b>${w.builtin ? '' : '<span class="badge">Eigene</span>'}
            <small>${w.test ? (w.test === 'ramp' ? '≈ 20–25 min' : fmtDur(e.dur)) + ' · Test' : `${fmtDur(e.dur)} · TSS ${e.tss} · IF ${e.if.toFixed(2)}`} · ${esc(w.category || '')}</small></div>
        </a>`).join('') || '<p class="muted">Keine Trainings für diesen Filter.</p>'}</div>`;
    $$('[data-dur]').forEach((b) => (b.onclick = () => { wFilter.dur = b.dataset.dur; render(); }));
    $$('[data-cat]').forEach((b) => (b.onclick = () => { wFilter.cat = b.dataset.cat; render(); }));
    $('#imp').onclick = importWorkout;
  };
  render();
  return store.on('workouts', render);
}

async function importWorkout() {
  const f = await pickFile('.zwo,.json,.xml');
  if (!f) return;
  try {
    let w;
    if (/\.json$/i.test(f.name)) { w = JSON.parse(f.text); if (!Array.isArray(w.segments)) throw new Error('Kein Training im JSON gefunden.'); delete w.id; }
    else w = parseZwo(f.text);
    const saved = saveCustomWorkout(w);
    scheduleSync();
    toast(`„${saved.name}“ importiert`);
    location.hash = `#/w/${saved.id}`;
  } catch (e) { toast('Import fehlgeschlagen: ' + e.message, 5000); }
}

// ---------------- Trainingsdetails ----------------
function workoutDetailView(id) {
  const w = findWorkout(id);
  if (!w) { view.innerHTML = '<p>Training nicht gefunden.</p>'; return; }
  const steps = flatten(w.segments);
  const e = estimate(w, settings.ftp);
  const segRows = w.segments.map((sg) => {
    const W = (p) => `${Math.round(p * 100)} % · ${Math.round(p * settings.ftp)} W`;
    const z = (p) => `<i class="zdot" style="background:${zoneOf(p).color}"></i>`;
    if (sg.type === 'steady') return `<li>${z(sg.power)}<span>${fmtTime(sg.dur)}</span><span>${W(sg.power)}</span><em>${esc(sg.cue || '')}</em></li>`;
    if (sg.type === 'ramp') return `<li>${z((sg.from + sg.to) / 2)}<span>${fmtTime(sg.dur)}</span><span>${Math.round(sg.from * 100)} → ${Math.round(sg.to * 100)} % (${Math.round(sg.from * settings.ftp)} → ${Math.round(sg.to * settings.ftp)} W)</span><em>${esc(sg.cue || '')}</em></li>`;
    if (sg.type === 'interval') return `<li>${z(sg.on.power)}<span>${sg.reps} × ${fmtTime(sg.on.dur)} / ${fmtTime(sg.off.dur)}</span><span>${W(sg.on.power)} / ${Math.round(sg.off.power * settings.ftp)} W</span><em>${esc(sg.cue || '')}</em></li>`;
    return `<li>${z(sg.power)}<span>${fmtTime(sg.dur)}</span><span>frei (Richtwert ${Math.round(sg.power * settings.ftp)} W)</span><em>${esc(sg.cue || '')}</em></li>`;
  }).join('');
  // Rampentest hat 30 Stufen – nicht alle anzeigen
  const segList = w.test === 'ramp' ? `<li><span>5:00</span><span>Einrollen ${Math.round(0.4 * settings.ftp)} W</span></li><li><span>je 1:00</span><span>ab ${Math.round(0.5 * settings.ftp)} W, +${Math.round(0.06 * settings.ftp)} W pro Minute bis zur Erschöpfung</span></li>` : segRows;
  view.innerHTML = `
    <div class="pagehead"><a href="#/workouts" class="back">‹ Trainings</a></div>
    <h1>${esc(w.name)}</h1>
    <p class="muted">${esc(w.category || '')}${w.builtin ? '' : ' · eigenes Training'}</p>
    <div class="card">${profileSvg(steps, { h: 160 })}</div>
    <div class="stats">
      <div><b>${w.test === 'ramp' ? '≈ 20–25 min' : fmtDur(e.dur)}</b><small>Dauer</small></div>
      <div><b>${w.test ? '–' : e.tss}</b><small>TSS</small></div>
      <div><b>${w.test ? '–' : e.if.toFixed(2)}</b><small>IF</small></div>
      <div><b>${w.test ? '–' : e.avgW + ' W'}</b><small>Ø Leistung</small></div>
    </div>
    ${w.description ? `<p>${esc(w.description)}</p>` : ''}
    <div class="btnrow wrap">
      <button class="btn primary big" id="go">▶ Training starten</button>
      ${w.builtin ? (w.test ? '' : '<a class="btn" href="#/edit/copy/' + esc(w.id) + '">Kopieren & anpassen</a>') : `<a class="btn" href="#/edit/${esc(w.id)}">Bearbeiten</a><button class="btn danger" id="del">Löschen</button>`}
      ${w.test ? '' : '<button class="btn" id="zwo">Als .zwo exportieren</button>'}
    </div>
    <h2>Ablauf <small class="muted">bei FTP ${settings.ftp} W</small></h2>
    <ul class="seglist">${segList}</ul>`;
  $('#go').onclick = () => beginRide(w);
  $('#del')?.addEventListener('click', async () => {
    if (await confirmDlg('Training löschen?', `„${w.name}“ wird gelöscht.`, 'Löschen', true)) { deleteCustomWorkout(w.id); scheduleSync(); location.hash = '#/workouts'; }
  });
  $('#zwo')?.addEventListener('click', () => saveFile(`${w.name.replace(/[^\w\- ]+/g, '_')}.zwo`, toZwo(w), 'application/xml'));
}

// ---------------- Editor ----------------
function editorView(arg) {
  let base;
  if (arg === 'new') base = { name: '', category: 'Eigene', description: '', segments: [{ type: 'ramp', dur: 600, from: 0.45, to: 0.7 }, { type: 'steady', dur: 1200, power: 0.75 }, { type: 'ramp', dur: 300, from: 0.6, to: 0.4 }] };
  else if (arg.startsWith('copy/')) { const src = findWorkout(arg.slice(5)); base = src && { ...structuredClone(src), id: null, builtin: false, name: src.name + ' (Kopie)' }; }
  else base = findWorkout(arg);
  if (!base) { view.innerHTML = '<p>Training nicht gefunden.</p>'; return; }
  const w = structuredClone(base);
  const pct = (p) => Math.round(p * 100);

  const segHtml = (sg, i) => {
    const num = (k, v, label, cls = '') => `<label class="mini-field ${cls}"><small>${label}</small><input data-i="${i}" data-k="${k}" value="${esc(v)}" inputmode="decimal"></label>`;
    let fields = '';
    if (sg.type === 'steady') fields = num('dur', durInput(sg.dur), 'Dauer (min)') + num('power', pct(sg.power), 'Leistung %');
    if (sg.type === 'ramp') fields = num('dur', durInput(sg.dur), 'Dauer (min)') + num('from', pct(sg.from), 'von %') + num('to', pct(sg.to), 'bis %');
    if (sg.type === 'interval') fields = num('reps', sg.reps, 'Wdh.') + num('on.dur', durInput(sg.on.dur), 'Belastung (min)') + num('on.power', pct(sg.on.power), '%') + num('off.dur', durInput(sg.off.dur), 'Pause (min)') + num('off.power', pct(sg.off.power), '%');
    if (sg.type === 'free') fields = num('dur', durInput(sg.dur), 'Dauer (min)') + num('power', pct(sg.power), 'Richtwert %');
    const names = { steady: 'Konstant', ramp: 'Rampe', interval: 'Intervalle', free: 'Frei (ohne ERG)' };
    return `<div class="seg" style="border-left-color:${zoneOf(sg.type === 'interval' ? sg.on.power : sg.type === 'ramp' ? (sg.from + sg.to) / 2 : sg.power).color}">
      <div class="seg-head"><b>${names[sg.type]}</b>
        <span class="seg-tools"><button data-act="up" data-i="${i}" title="nach oben">↑</button><button data-act="down" data-i="${i}" title="nach unten">↓</button><button data-act="dup" data-i="${i}" title="duplizieren">⧉</button><button data-act="del" data-i="${i}" title="löschen">✕</button></span></div>
      <div class="seg-fields">${fields}<label class="mini-field cue"><small>Hinweis (optional)</small><input data-i="${i}" data-k="cue" value="${esc(sg.cue || '')}"></label></div>
    </div>`;
  };

  const renderPreview = () => {
    const e = estimate(w, settings.ftp);
    $('#preview').innerHTML = profileSvg(flatten(w.segments), { h: 120 });
    $('#pstats').textContent = `${fmtDur(e.dur)} · TSS ${e.tss} · IF ${e.if.toFixed(2)} · Ø ${e.avgW} W`;
  };
  const renderSegs = () => { $('#segs').innerHTML = w.segments.map(segHtml).join(''); renderPreview(); };

  view.innerHTML = `
    <div class="pagehead"><a href="javascript:history.back()" class="back">‹ Zurück</a><button class="btn primary" id="save">Speichern</button></div>
    <h1>${base.id ? 'Training bearbeiten' : 'Neues Training'}</h1>
    <label class="field col"><small>Name</small><input id="w-name" value="${esc(w.name)}" placeholder="z. B. Sweet Spot 4×8"></label>
    <div class="grid2">
      <label class="field col"><small>Art</small><select id="w-cat">${CATEGORIES.filter((c) => c !== 'FTP-Test').map((c) => `<option ${c === w.category ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <div></div>
    </div>
    <label class="field col"><small>Beschreibung</small><textarea id="w-desc" rows="2">${esc(w.description || '')}</textarea></label>
    <div class="card sticky-preview"><div id="preview"></div><small class="muted" id="pstats"></small></div>
    <div id="segs"></div>
    <div class="btnrow wrap addrow">
      <button class="btn" data-add="steady">+ Konstant</button><button class="btn" data-add="ramp">+ Rampe</button>
      <button class="btn" data-add="interval">+ Intervalle</button><button class="btn" data-add="free">+ Frei</button>
    </div>
    <p class="hint">Dauer in Minuten (z. B. „5“, „0,5“ oder „1:30“). Leistung in % deiner FTP (100 % = ${settings.ftp} W). Zonen: &lt;55 % Regeneration · 56–75 % Grundlage · 76–90 % Tempo · 91–105 % Schwelle · 106–120 % VO2max · &gt;120 % anaerob.</p>`;
  renderSegs();

  $('#w-name').oninput = (e) => (w.name = e.target.value);
  $('#w-cat').onchange = (e) => (w.category = e.target.value);
  $('#w-desc').oninput = (e) => (w.description = e.target.value);

  $('#segs').addEventListener('change', (e) => {
    const inp = e.target.closest('input[data-k]');
    if (!inp) return;
    const sg = w.segments[+inp.dataset.i];
    const k = inp.dataset.k;
    const [a, b] = k.split('.');
    const tgt = b ? sg[a] : sg;
    const key = b || a;
    if (key === 'cue') { sg.cue = inp.value.trim(); return; }
    let v;
    if (key === 'dur') v = parseDur(inp.value);
    else if (key === 'reps') v = Math.round(Number(inp.value));
    else v = Number(String(inp.value).replace(',', '.')) / 100;
    const ok = Number.isFinite(v) && v > 0 && (key !== 'dur' || v <= 6 * 3600) && (key === 'reps' ? v <= 50 : true) && (['power', 'from', 'to'].includes(key) ? v <= 3 : true);
    if (!ok) { toast('Ungültiger Wert'); inp.value = key === 'dur' ? durInput(tgt.dur) : key === 'reps' ? tgt.reps : pct(tgt[key]); return; }
    tgt[key] = v;
    renderSegs();
  });
  $('#segs').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const i = +btn.dataset.i;
    const S = w.segments;
    if (btn.dataset.act === 'del') S.splice(i, 1);
    if (btn.dataset.act === 'dup') S.splice(i + 1, 0, structuredClone(S[i]));
    if (btn.dataset.act === 'up' && i > 0) [S[i - 1], S[i]] = [S[i], S[i - 1]];
    if (btn.dataset.act === 'down' && i < S.length - 1) [S[i + 1], S[i]] = [S[i], S[i + 1]];
    renderSegs();
  });
  $$('[data-add]').forEach((b) => (b.onclick = () => {
    const t = b.dataset.add;
    w.segments.push(t === 'steady' ? { type: 'steady', dur: 600, power: 0.75 } : t === 'ramp' ? { type: 'ramp', dur: 600, from: 0.5, to: 0.75 } :
      t === 'interval' ? { type: 'interval', reps: 4, on: { dur: 240, power: 1.05 }, off: { dur: 180, power: 0.5 } } : { type: 'free', dur: 600, power: 0.7 });
    renderSegs();
  }));
  $('#save').onclick = () => {
    w.name = w.name.trim();
    if (!w.name) { toast('Bitte einen Namen eingeben'); $('#w-name').focus(); return; }
    if (!w.segments.length) { toast('Mindestens einen Block hinzufügen'); return; }
    const saved = saveCustomWorkout(w);
    scheduleSync();
    toast('Gespeichert');
    location.replace(`#/w/${saved.id}`);
  };
}

// ---------------- Training fahren ----------------
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock.request('screen');
    if (!on) { await wakeLock?.release(); wakeLock = null; }
  } catch { /* nicht unterstützt */ }
}
// Wake Lock geht beim Wechsel in den Hintergrund verloren -> bei Rückkehr neu anfordern
document.addEventListener('visibilitychange', () => { if (current && current.state !== 'finished' && document.visibilityState === 'visible') keepAwake(true); });

async function beginRide(workout) {
  unlockAudio();
  if (current && current.state !== 'finished') {
    if (!(await confirmDlg('Laufendes Training beenden?', 'Es läuft bereits ein Training. Ohne Speichern abbrechen und neu starten?', 'Neu starten', true))) return;
  }
  if (activeTrainer().status !== 'connected') {
    const v = await modal({
      title: 'Kein Rollentrainer verbunden',
      body: '<p>Ohne Rollentrainer gibt es keine Leistungsmessung und keine automatische Widerstandsregelung.</p>',
      actions: [{ label: 'Abbrechen', value: null }, { label: 'Demo-Modus', value: 'demo' }, { label: 'Trainer verbinden', value: 'connect', primary: true }],
    });
    if (!v) return;
    if (v === 'demo') await connectDemo();
    if (v === 'connect') { await connectDevice('trainer'); if (activeTrainer().status !== 'connected') return; }
  }
  startSession({ workout, ftp: settings.ftp });
  keepAwake(true);
  location.hash = '#/ride';
}

function rideView() {
  const p = current;
  if (!p) { location.replace('#/'); return; }
  const steps = p.steps;
  view.innerHTML = `
    <div class="ride">
      <div class="ride-title"><b>${esc(p.workout?.name || 'Freies Fahren')}</b><span id="r-state" class="state"></span></div>
      <div class="tiles">
        <div class="tile power"><label>Leistung</label><div><b id="r-p">--</b><small>W</small></div><div class="sub">Ziel <b id="r-t">--</b></div></div>
        <div class="tile hr"><label>Puls</label><div><b id="r-hr">--</b><small>bpm</small></div><div class="sub" id="r-hrz"></div></div>
        <div class="tile"><label>Kadenz</label><div><b id="r-c">--</b><small>rpm</small></div></div>
        <div class="tile"><label>${p.isFree ? 'Ø Leistung' : 'Intervall'}</label><div><b id="r-i">--</b></div><div class="sub" id="r-in"></div></div>
        <div class="tile"><label>Zeit</label><div><b id="r-e">--</b></div><div class="sub" id="r-rem"></div></div>
      </div>
      <div class="cue" id="r-cue"></div>
      ${steps.length ? `<div class="chartwrap">${profileSvg(steps, { h: 140, live: true })}</div>` : ''}
      <div class="next" id="r-next"></div>
      <div class="controls">
        <button class="ctl" id="c-dn">−</button>
        <div class="ctl-label" id="c-lbl"></div>
        <button class="ctl" id="c-up">+</button>
      </div>
      <div class="controls2">
        <button class="btn" id="c-pause">⏸ Pause</button>
        ${p.isFree ? '' : '<button class="btn" id="c-skip">⏭ Weiter</button>'}
        <button class="btn" id="c-erg">ERG</button>
        ${miniSupported() ? '<button class="btn" id="c-mini">⧉ Mini-Fenster</button>' : ''}
        <button class="btn danger" id="c-end">${p.isTest === 'ramp' ? 'Test beenden' : 'Beenden'}</button>
      </div>
    </div>`;
  const svg = $('.chartwrap svg');
  const el = Object.fromEntries(['r-p', 'r-t', 'r-hr', 'r-hrz', 'r-c', 'r-i', 'r-in', 'r-e', 'r-rem', 'r-cue', 'r-next', 'r-state', 'c-lbl', 'c-pause', 'c-erg'].map((id) => [id, $('#' + id)]));
  let lastChart = 0;
  const upd = () => {
    const tw = p.targetWatts(), gw = p.guideWatts();
    el['r-p'].textContent = live.power3s ?? '--';
    el['r-t'].textContent = tw != null ? `${tw} W` : gw != null ? `frei (~${gw} W)` : `frei · ${p.grade} %`;
    const tile = el['r-p'].closest('.tile');
    const dev = tw && live.power3s != null ? (live.power3s - tw) / tw : 0;
    tile.classList.toggle('low', dev < -0.1); tile.classList.toggle('high', dev > 0.1);
    el['r-hr'].textContent = live.hr ?? '--';
    el['r-hrz'].textContent = live.hr && settings.maxHr ? `${Math.round((live.hr / settings.maxHr) * 100)} % HFmax` : '';
    el['r-c'].textContent = live.cadence != null ? Math.round(live.cadence) : '--';
    if (p.isFree) {
      const s = p.samples; el['r-i'].textContent = s.length ? Math.round(s.reduce((a, x) => a + x[0], 0) / s.length) + ' W' : '--';
    } else {
      el['r-i'].textContent = fmtTime(p.stepRemaining);
      el['r-in'].textContent = p.step?.rep ? `Wdh. ${p.step.rep}` : `Abschnitt ${p.idx + 1}/${steps.length}`;
    }
    el['r-e'].textContent = fmtTime(p.samples.length);
    el['r-rem'].textContent = p.total ? (p.isTest === 'ramp' ? '' : `noch ${fmtTime(p.total - p.elapsed)}`) : '';
    el['r-cue'].textContent = p.step?.cue || '';
    const n = p.nextStep;
    el['r-next'].innerHTML = n && !p.isFree ? `Als Nächstes: <b>${n.free ? 'frei' : Math.round(((n.from + n.to) / 2) * p.ftp * p.bias) + ' W'}</b> für ${fmtTime(n.dur)}${n.cue ? ' · ' + esc(n.cue) : ''}` : '';
    el['r-state'].textContent = p.state === 'paused' ? 'PAUSE' : p.autoPaused ? 'Zum Starten treten …' : '';
    el['c-pause'].textContent = p.state === 'paused' ? '▶ Weiter' : '⏸ Pause';
    el['c-erg'].textContent = p.erg ? 'ERG: an' : 'ERG: aus';
    el['c-erg'].classList.toggle('on', p.erg);
    el['c-lbl'].innerHTML = p.isFree && p.erg ? `Ziel <b>${p.freeWatts} W</b>` : !p.ergActive ? `Steigung <b>${p.grade} %</b>` : `Intensität <b>${Math.round(p.bias * 100)} %</b>`;
    const now = Date.now();
    if (svg && now - lastChart > 1000) { lastChart = now; updateProfile(svg, { elapsed: p.elapsed, samples: p.samples, ftp: p.ftp }); }
  };
  const offs = [p.on('tick', upd), p.on('state', upd), p.on('finished', (ride) => afterRide(p, ride))];
  $('#c-dn').onclick = () => p.adjust(-1);
  $('#c-up').onclick = () => p.adjust(1);
  $('#c-pause').onclick = () => p.toggle();
  $('#c-skip')?.addEventListener('click', () => p.skip(1));
  $('#c-erg').onclick = () => p.toggleErg();
  $('#c-mini')?.addEventListener('click', () => openMini(p).catch((e) => toast('Mini-Fenster: ' + e.message, 5000)));
  $('#c-end').onclick = async () => {
    if (p.isTest === 'ramp') { p.finish(); return; }
    const wasRunning = p.state === 'running';
    p.pause();
    const v = await modal({ title: 'Training beenden?', body: `<p>Bisher ${fmtTime(p.samples.length)} gefahren.</p>`, actions: [{ label: 'Weiterfahren', value: null }, { label: 'Verwerfen', value: 'discard', danger: true }, { label: 'Speichern & beenden', value: 'save', primary: true }] });
    if (v === 'save') p.finish();
    else if (v === 'discard') { p.abort(); keepAwake(false); location.hash = '#/'; }
    else if (wasRunning) p.start();
  };
  upd();
  return () => offs.forEach((f) => f());
}

async function afterRide(p, ride) {
  keepAwake(false);
  if (!p.saved) {
    toast('Fahrt war kürzer als 1 Minute und wurde nicht gespeichert.', 4000);
    location.hash = '#/';
    return;
  }
  scheduleSync();
  location.hash = `#/ride/${ride.id}`;
}

// ---------------- Verlauf ----------------
function historyView() {
  const render = async () => {
    const rides = await listRides();
    view.innerHTML = `
      <div class="pagehead"><h1>Verlauf</h1></div>
      ${rides.length ? `<div class="hlist">${rides.map((r) => `
        <a class="hcard" href="#/ride/${esc(r.id)}">
          <div><b>${esc(r.name)}</b><small>${new Date(r.startedAt).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</small></div>
          <div class="hstats"><span>${fmtDur(r.duration)}</span><span>${r.avgPower} W</span><span>TSS ${r.tss}</span>${r.avgHr ? `<span>♥ ${r.avgHr}</span>` : ''}${r.test ? '<span class="badge">FTP-Test</span>' : ''}</div>
        </a>`).join('')}</div>` : '<p class="muted">Noch keine Fahrten gespeichert.</p>'}`;
  };
  render();
  return store.on('rides', render);
}

async function rideDetailView(id) {
  const r = await getRide(id);
  if (!r) { view.innerHTML = '<p>Fahrt nicht gefunden.</p>'; return; }
  const testBox = r.test ? `
    <div class="card testresult">
      <div class="label">Ergebnis FTP-Test</div>
      <div class="ftp"><b>${r.test.value}</b> W <span class="muted">(bisher ${settings.ftp} W)</span></div>
      <small class="muted">${esc(r.test.basis)}</small>
      ${r.test.value !== settings.ftp ? `<button class="btn primary" id="accept">Als neue FTP übernehmen</button>` : '<p>✓ Ist deine aktuelle FTP.</p>'}
    </div>` : '';
  view.innerHTML = `
    <div class="pagehead"><a href="#/history" class="back">‹ Verlauf</a></div>
    <h1>${esc(r.name)}</h1>
    <p class="muted">${new Date(r.startedAt).toLocaleString('de-DE', { dateStyle: 'full', timeStyle: 'short' })}</p>
    ${testBox}
    <div class="stats">
      <div><b>${fmtTime(r.duration)}</b><small>Dauer</small></div>
      <div><b>${r.avgPower} W</b><small>Ø Leistung</small></div>
      <div><b>${r.np} W</b><small>NP</small></div>
      <div><b>${r.tss}</b><small>TSS</small></div>
      <div><b>${r.if?.toFixed?.(2) ?? r.if}</b><small>IF</small></div>
      <div><b>${r.kj}</b><small>kJ ≈ kcal</small></div>
      <div><b>${r.avgHr ?? '–'}</b><small>Ø Puls</small></div>
      <div><b>${r.maxHr ?? '–'}</b><small>max. Puls</small></div>
      <div><b>${r.maxPower} W</b><small>max. Leistung</small></div>
      <div><b>${r.avgCad ?? '–'}</b><small>Ø Kadenz</small></div>
    </div>
    <div class="card">${rideSvg(r)}</div>
    <div class="btnrow wrap">
      ${r.samples ? '<button class="btn primary" id="tcx">Als TCX exportieren (Strava, Garmin …)</button>' : ''}
      <button class="btn danger" id="del">Löschen</button>
    </div>`;
  $('#accept')?.addEventListener('click', () => { saveSettings({ ftp: r.test.value }); scheduleSync(); toast(`Neue FTP: ${r.test.value} W`); rideDetailView(id); });
  $('#tcx')?.addEventListener('click', () => saveFile(`${new Date(r.startedAt).toISOString().slice(0, 10)}_${r.name.replace(/[^\w\- ]+/g, '_')}.tcx`, rideToTcx(r), 'application/vnd.garmin.tcx+xml'));
  $('#del').onclick = async () => { if (await confirmDlg('Fahrt löschen?', 'Die Fahrt wird endgültig gelöscht.', 'Löschen', true)) { await deleteRide(r.id); scheduleSync(); location.hash = '#/history'; } };
}

// ---------------- Einstellungen ----------------
function settingsView() {
  const render = () => {
    const logged = isLoggedIn();
    view.innerHTML = `
      <div class="pagehead"><h1>Einstellungen</h1></div>
      <section class="card">
        <h2>Profil</h2>
        <div class="form-grid">
          <label class="field col"><small>FTP (Watt)</small><input type="number" id="s-ftp" value="${settings.ftp}" min="50" max="600"></label>
          <label class="field col"><small>Gewicht (kg)</small><input type="number" id="s-weight" value="${settings.weight}" min="30" max="200" step="0.1"></label>
          <label class="field col"><small>max. Herzfrequenz</small><input type="number" id="s-maxhr" value="${settings.maxHr}" min="120" max="230"></label>
        </div>
      </section>
      <section class="card">
        <h2>Training</h2>
        <label class="switch"><input type="checkbox" id="s-ap" ${settings.autoPause ? 'checked' : ''}><span></span> Auto-Pause, wenn nicht getreten wird</label>
        <label class="switch"><input type="checkbox" id="s-beep" ${settings.beep ? 'checked' : ''}><span></span> Signaltöne vor Intervallwechsel</label>
        <label class="switch"><input type="checkbox" id="s-erg" ${settings.ergDefault ? 'checked' : ''}><span></span> ERG-Modus standardmäßig an</label>
      </section>
      <section class="card">
        <h2>Zwift Play Tasten</h2>
        <p class="muted">Lege fest, was die Tasten während des Trainings tun. „Schwerer/Leichter“ ändert im ERG-Modus die Intensität (±5 %), bei freiem Fahren die Zielleistung (±10 W) bzw. ohne ERG die Steigung (±0,5 %).</p>
        <p>Zuletzt gedrückt: <b id="s-lastbtn">–</b></p>
        <div class="btnmap">${BUTTONS.map(([id, label]) => `<label class="field" data-btn="${id}"><span class="grow">${esc(label)}</span><select data-map="${id}">${ACTIONS.map(([v, l]) => `<option value="${v}" ${actionFor(id) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`).join('')}</div>
        <label class="switch"><input type="checkbox" id="s-vib" ${settings.playVibrate ? 'checked' : ''}><span></span> Vibration als Bestätigung</label>
        <button class="btn" id="s-mapreset">Standardbelegung</button>
      </section>
      <section class="card">
        <h2>OneDrive-Synchronisierung</h2>
        <p class="muted">Eigene Trainings, Fahrten (Zusammenfassungen) und FTP werden in deinem OneDrive unter <i>Apps/Radtrainer</i> abgelegt und auf allen Geräten abgeglichen.</p>
        <label class="field col"><small>Client-ID der App-Registrierung (siehe Anleitung im README)</small><input id="s-cid" value="${esc(settings.msClientId)}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"></label>
        <p class="muted">Redirect-URI für die Registrierung: <code>${esc(location.origin + location.pathname)}</code></p>
        <div class="btnrow wrap">
          ${logged ? '<button class="btn primary" id="s-sync">Jetzt synchronisieren</button><button class="btn" id="s-logout">Abmelden</button>' : '<button class="btn primary" id="s-login">Bei OneDrive anmelden</button>'}
        </div>
        <p class="muted" id="s-syncstate">${syncState.busy ? 'Synchronisiere …' : syncState.error ? '⚠ ' + esc(syncState.error) : syncState.last ? 'Zuletzt: ' + new Date(syncState.last).toLocaleString('de-DE') : ''}</p>
      </section>
      <section class="card">
        <h2>Datensicherung</h2>
        <p class="muted">Alle Daten (inkl. Detaildaten der Fahrten) als Datei sichern – z. B. in deinen OneDrive-Ordner – und auf einem anderen Gerät wieder einlesen.</p>
        <div class="btnrow wrap"><button class="btn" id="s-exp">Sicherung speichern</button><button class="btn" id="s-imp">Sicherung einlesen</button></div>
      </section>
      <section class="card">
        <h2>Als App installieren</h2>
        <ul class="muted">
          <li><b>Windows (Chrome/Edge):</b> Installieren-Symbol in der Adressleiste.</li>
          <li><b>Android (Chrome):</b> Menü ⋮ → „Zum Startbildschirm hinzufügen“.</li>
          <li><b>iPhone/iPad:</b> Seite in <b>Bluefy</b> öffnen (Bluetooth). Lesezeichen/Startbildschirm über das Bluefy-Menü.</li>
        </ul>
      </section>`;
    const num = (id, key, min, max) => ($('#' + id).onchange = (e) => {
      const v = Number(e.target.value);
      if (Number.isFinite(v) && v >= min && v <= max) { saveSettings({ [key]: key === 'weight' ? v : Math.round(v) }); scheduleSync(); toast('Gespeichert'); }
      else { toast('Ungültiger Wert'); e.target.value = settings[key]; }
    });
    num('s-ftp', 'ftp', 50, 600); num('s-weight', 'weight', 30, 200); num('s-maxhr', 'maxHr', 120, 230);
    $('#s-ap').onchange = (e) => saveSettings({ autoPause: e.target.checked });
    $('#s-beep').onchange = (e) => saveSettings({ beep: e.target.checked });
    $('#s-erg').onchange = (e) => saveSettings({ ergDefault: e.target.checked });
    $$('[data-map]').forEach((sel) => (sel.onchange = () => saveSettings({ buttonMap: { ...settings.buttonMap, [sel.dataset.map]: sel.value } })));
    $('#s-vib').onchange = (e) => saveSettings({ playVibrate: e.target.checked });
    $('#s-mapreset').onclick = () => { saveSettings({ buttonMap: {} }); render(); toast('Standardbelegung wiederhergestellt'); };
    $('#s-cid').onchange = (e) => saveSettings({ msClientId: e.target.value.trim() });
    $('#s-login')?.addEventListener('click', () => login().catch((e) => toast(e.message, 5000)));
    $('#s-logout')?.addEventListener('click', () => { logout(); render(); });
    $('#s-sync')?.addEventListener('click', () => syncNow().then(() => toast('Synchronisiert')).catch((e) => toast(e.message, 5000)));
    $('#s-exp').onclick = async () => saveFile(`radtrainer-sicherung-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await exportAll()), 'application/json');
    $('#s-imp').onclick = async () => {
      const f = await pickFile('.json,application/json');
      if (!f) return;
      try { const n = await mergeData(JSON.parse(f.text)); toast(`Eingelesen – ${n} neue Einträge`); render(); scheduleSync(); }
      catch (e) { toast('Einlesen fehlgeschlagen: ' + e.message, 5000); }
    };
  };
  render();
  const offs = [syncBus.on('change', render), bus.on('button', ({ id }) => {
    const el = $('#s-lastbtn'); if (el) el.textContent = buttonLabel(id);
    $$('[data-btn]').forEach((r) => r.classList.toggle('flash', r.dataset.btn === id));
  })];
  return () => offs.forEach((f) => f());
}

// ---------------- Start der App ----------------
(async () => {
  try { if (await handleRedirect()) { toast('Bei OneDrive angemeldet'); syncNow().catch((e) => toast(e.message, 5000)); } }
  catch (e) { toast('OneDrive: ' + e.message, 6000); }
  updateChips();
  router();
  autoReconnect().then((n) => { if (n) toast(`Verbinde ${n} bekannte${n > 1 ? '' : 's'} Gerät${n > 1 ? 'e' : ''} …`); });
  if (isLoggedIn()) syncNow().catch((e) => console.warn(e));
})();

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
window.addEventListener('beforeunload', (e) => { if (current && current.state !== 'finished' && current.samples.length > 30) { e.preventDefault(); e.returnValue = ''; } });
