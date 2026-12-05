// Verwaltet die verbundenen Geräte und bündelt die Live-Messwerte.
import { Emitter } from './util.js';
import { Trainer, HeartRate, SimTrainer, SimHeartRate } from './ble.js';

export const bus = new Emitter();
export const live = { power: null, power3s: null, cadence: null, speed: null, hr: null, lastTrainerData: 0, lastHrData: 0 };

export const trainer = new Trainer();
export const hrm = new HeartRate();
export const simTrainer = new SimTrainer();
export const simHr = new SimHeartRate(() => live.power);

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
