// Verwaltet die verbundenen Geräte und bündelt die Live-Messwerte.
import { Emitter } from './util.js';
import { Trainer, HeartRate, SimTrainer, SimHeartRate, rememberedIds } from './ble.js';
import { ZwiftPlay } from './zwiftplay.js';

export const bus = new Emitter();
export const live = { power: null, power3s: null, cadence: null, speed: null, hr: null, lastTrainerData: 0, lastHrData: 0 };

export const trainer = new Trainer();
export const hrm = new HeartRate();
export const simTrainer = new SimTrainer();
export const simHr = new SimHeartRate(() => live.power);
export const plays = [new ZwiftPlay('play1'), new ZwiftPlay('play2')];
for (const p of plays) {
  p.on('status', () => bus.emit('status'));
  p.on('button', (e) => bus.emit('button', e));
  p.on('warning', (msg) => bus.emit('warning', msg));
}

/** Nächsten freien Zwift-Play-Platz koppeln (linkes und rechtes Teil nacheinander) */
export async function connectPlay() {
  const slot = plays.find((p) => p.status === 'disconnected') || plays[0];
  await slot.connect();
  const other = plays.find((p) => p !== slot);
  if (other.device && other.device.id === slot.device.id && other.status !== 'disconnected') {
    slot.manual = true; slot.device = null; slot.setStatus('disconnected');
    throw new Error('Dieses Teil ist bereits verbunden – bitte das andere Teil wählen.');
  }
  return slot;
}

export const canAutoReconnect = () => !!navigator.bluetooth?.getDevices;

/** Beim Start: bereits gekoppelte Geräte ohne Auswahldialog wieder verbinden (Chrome/Edge) */
export async function autoReconnect() {
  if (!canAutoReconnect()) return 0;
  let devs = [];
  try { devs = await navigator.bluetooth.getDevices(); } catch { return 0; }
  const map = { trainer, hr: hrm, play1: plays[0], play2: plays[1] };
  let n = 0;
  for (const [slot, id] of Object.entries(rememberedIds())) {
    const d = devs.find((x) => x.id === id);
    const target = map[slot];
    if (d && target && target.status === 'disconnected') { target.reconnectKnown(d); n++; }
  }
  return n;
}

export const activeTrainer = () => [trainer, simTrainer].find((d) => d.status !== 'disconnected') || trainer;
export const activeHr = () => [hrm, simHr].find((d) => d.status !== 'disconnected') || hrm;
export const trainerConnected = () => activeTrainer().status === 'connected';
export const hrConnected = () => activeHr().status === 'connected';

const pbuf = [];
function onTrainerData(d) {
  const now = Date.now();
  live.lastTrainerData = now;
  if (d.power != null) { live.power = d.power; pbuf.push([now, d.power]); }
  if (d.cadence != null) live.cadence = d.cadence;
  if (d.speed != null) live.speed = d.speed;
  if (d.hr && !hrConnected()) { live.hr = d.hr; live.lastHrData = now; }
  while (pbuf.length && now - pbuf[0][0] > 3000) pbuf.shift();
  live.power3s = pbuf.length ? Math.round(pbuf.reduce((a, b) => a + b[1], 0) / pbuf.length) : live.power;
  bus.emit('live', live);
}
function onHr(d) { live.hr = d.hr; live.lastHrData = Date.now(); bus.emit('live', live); }

for (const t of [trainer, simTrainer]) { t.on('data', onTrainerData); t.on('status', () => bus.emit('status')); }
for (const h of [hrm, simHr]) { h.on('data', onHr); h.on('status', () => bus.emit('status')); }

// Veraltete Werte zurücksetzen (manche Trainer senden nichts, wenn nicht getreten wird)
setInterval(() => {
  const now = Date.now();
  let changed = false;
  if (live.lastTrainerData && now - live.lastTrainerData > 3000 && (live.power || live.cadence)) {
    live.power = 0; live.power3s = 0; live.cadence = 0; live.speed = 0; pbuf.length = 0; changed = true;
  }
  if (live.lastHrData && now - live.lastHrData > 6000 && live.hr) { live.hr = null; changed = true; }
  if (changed) bus.emit('live', live);
}, 1000);

export async function connectDemo() {
  if (trainer.status === 'disconnected') await simTrainer.connect();
  if (hrm.status === 'disconnected') await simHr.connect();
}
export function disconnectDemo() { simTrainer.disconnect(); simHr.disconnect(); }
