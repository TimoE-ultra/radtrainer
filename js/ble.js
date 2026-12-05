// Bluetooth-Anbindung (Web Bluetooth)
// - Rollentrainer: FTMS (Fitness Machine Service) für ERG-Steuerung, Fallback Cycling Power Service (nur Messwerte)
//   Der Zwift Hub unterstützt FTMS.
// - Brustgurt: Standard Heart Rate Service (Garmin HRM-Pro sendet über BLE)
import { Emitter, sleep } from './util.js';

const FTMS = 0x1826, CPS = 0x1818, HRS = 0x180d;
const INDOOR_BIKE_DATA = 0x2ad2, FTMS_CONTROL = 0x2ad9, CP_MEASUREMENT = 0x2a63, HR_MEASUREMENT = 0x2a37;

export const bleSupported = () => !!navigator.bluetooth;

// Gemerkte Geräte (für automatisches Wiederverbinden beim nächsten Start)
const REM_KEY = 'rt.devices';
export const rememberedIds = () => { try { return JSON.parse(localStorage.getItem(REM_KEY)) || {}; } catch { return {}; } };
function remember(slot, id) { const r = rememberedIds(); if (id) r[slot] = id; else delete r[slot]; localStorage.setItem(REM_KEY, JSON.stringify(r)); }

export class BleDevice extends Emitter {
  constructor(kind, slot = kind) {
    super();
    this.kind = kind;
    this.slot = slot;
    this.device = null;
    this.status = 'disconnected'; // disconnected | connecting | connected | reconnecting
    this.manual = false;
    this.isSim = false;
  }
  get name() { return this.device?.name || ''; }
  setStatus(s) { this.status = s; this.emit('status', s); }

  attach(dev) {
    if (this.device === dev) return;
    this.device = dev;
    dev.addEventListener('gattserverdisconnected', () => this.onDisconnected());
  }

  /** Kopplung aus der App: öffnet die Geräteauswahl des Browsers */
  async connect() {
    if (!bleSupported()) throw new Error('Web Bluetooth wird von diesem Browser nicht unterstützt.');
    this.manual = false;
    const dev = await navigator.bluetooth.requestDevice(this.requestOptions());
    this.attach(dev);
    try { await this.connectGatt(); remember(this.slot, dev.id); }
    catch (e) { this.setStatus('disconnected'); throw e; }
  }

  /** Bereits gekoppeltes Gerät ohne Auswahldialog verbinden (sobald es in Reichweite ist) */
  async reconnectKnown(dev, { timeoutMs = 180000 } = {}) {
    this.manual = false;
    this.attach(dev);
    this.setStatus('reconnecting');
    const until = Date.now() + timeoutMs;
    // Wenn möglich auf Funksignal warten, statt blind zu verbinden
    if (dev.watchAdvertisements) {
      try {
        const ac = new AbortController();
        const seen = new Promise((res) => dev.addEventListener('advertisementreceived', res, { once: true }));
        await dev.watchAdvertisements({ signal: ac.signal });
        await Promise.race([seen, sleep(timeoutMs)]);
        ac.abort();
      } catch { /* nicht unterstützt -> direkt versuchen */ }
    }
    while (!this.manual && Date.now() < until) {
      try { await Promise.race([this.connectGatt(), sleep(15000).then(() => { throw new Error('timeout'); })]); return true; }
      catch { this.setStatus('reconnecting'); await sleep(4000); }
    }
    if (this.status !== 'connected') this.setStatus('disconnected');
    return false;
  }

  async connectGatt() {
    this.setStatus('connecting');
    const server = await this.device.gatt.connect();
    await this.setup(server);
    this.setStatus('connected');
  }

  // Automatisches Wiederverbinden bei kurzem Verbindungsabbruch
  async onDisconnected() {
    if (this.manual || !this.device) { this.setStatus('disconnected'); return; }
    if (this.status === 'connecting') return; // Verbindungsversuch läuft bereits
    this.setStatus('reconnecting');
    for (let i = 0; i < 12; i++) {
      await sleep(Math.min(5000, 1000 * (i + 1)));
      if (this.manual) return;
      try { await this.connectGatt(); return; } catch (e) { /* weiter versuchen */ }
    }
    this.setStatus('disconnected');
  }

  disconnect() {
    this.manual = true;
    try { this.device?.gatt?.disconnect(); } catch { /* egal */ }
    this.setStatus('disconnected');
  }

  /** Gerät vergessen: nicht mehr automatisch verbinden */
  async forget() {
    this.disconnect();
    remember(this.slot, null);
    try { await this.device?.forget?.(); } catch { /* egal */ }
    this.device = null;
  }
}

export class Trainer extends BleDevice {
  constructor() {
    super('trainer');
    this.controllable = false;
    this.cp = null;
    this.queue = Promise.resolve();
    this.crank = null;
    this.lastCmd = null;
  }

  requestOptions() {
    return {
      filters: [{ services: [FTMS] }, { services: [CPS] }, { namePrefix: 'Zwift' }],
      optionalServices: [FTMS, CPS],
    };
  }

  async setup(server) {
    this.controllable = false;
    this.cp = null;
    this.queue = Promise.resolve();
    let ftms = null;
    try { ftms = await server.getPrimaryService(FTMS); } catch { /* kein FTMS */ }

    if (ftms) {
      const ibd = await ftms.getCharacteristic(INDOOR_BIKE_DATA);
      ibd.addEventListener('characteristicvaluechanged', (e) => this.onIndoorBikeData(e.target.value));
      await ibd.startNotifications();
      try {
        this.cp = await ftms.getCharacteristic(FTMS_CONTROL);
        this.cp.addEventListener('characteristicvaluechanged', (e) => this.onControlResponse(e.target.value));
        await this.cp.startNotifications();
        await this.write([0x00]); // Request Control
        await this.write([0x07]); // Start / Resume
        this.controllable = true;
      } catch (e) { console.warn('FTMS-Steuerung nicht verfügbar', e); }
    } else {
      const cps = await server.getPrimaryService(CPS);
      const m = await cps.getCharacteristic(CP_MEASUREMENT);
      m.addEventListener('characteristicvaluechanged', (e) => this.onCyclingPower(e.target.value));
      await m.startNotifications();
    }
    // Nach Wiederverbindung letzten Befehl erneut senden
    if (this.lastCmd && this.controllable) {
      const c = this.lastCmd;
      c.t === 'erg' ? this.setTargetPower(c.v) : this.setSimulation(c.v);
    }
  }

  write(bytes) {
    if (!this.cp) return Promise.resolve();
    // GATT-Operationen dürfen sich nicht überlappen -> Warteschlange
    this.queue = this.queue
      .then(() => (this.cp.writeValueWithResponse ? this.cp.writeValueWithResponse(new Uint8Array(bytes)) : this.cp.writeValue(new Uint8Array(bytes))))
      .catch((e) => console.warn('Schreiben fehlgeschlagen', e));
    return this.queue;
  }

  /** ERG-Modus: Zielleistung in Watt */
  setTargetPower(watts) {
    const w = Math.max(0, Math.min(2000, Math.round(watts)));
    this.lastCmd = { t: 'erg', v: w };
    if (!this.controllable) return;
    const b = new DataView(new ArrayBuffer(3));
    b.setUint8(0, 0x05);
    b.setInt16(1, w, true);
    return this.write([...new Uint8Array(b.buffer)]);
  }

  /** Simulationsmodus (freies Fahren): Steigung in % */
  setSimulation(gradePct) {
    this.lastCmd = { t: 'sim', v: gradePct };
    if (!this.controllable) return;
    const b = new DataView(new ArrayBuffer(7));
    b.setUint8(0, 0x11);
    b.setInt16(1, 0, true);                               // Windgeschwindigkeit 0
    b.setInt16(3, Math.round(gradePct * 100), true);     // Steigung in 0,01 %
    b.setUint8(5, 40);                                   // Rollwiderstand 0,004
    b.setUint8(6, 51);                                   // Luftwiderstand 0,51 kg/m
    return this.write([...new Uint8Array(b.buffer)]);
  }

  onControlResponse(dv) {
    if (dv.getUint8(0) === 0x80 && dv.byteLength >= 3 && dv.getUint8(2) !== 0x01) {
      console.warn('FTMS hat Befehl abgelehnt: op', dv.getUint8(1), 'code', dv.getUint8(2));
    }
  }

  onIndoorBikeData(dv) {
    let o = 0;
    const f = dv.getUint16(o, true); o += 2;
    const d = {};
    if (!(f & 0x1)) { d.speed = dv.getUint16(o, true) / 100; o += 2; } // Bit0 = "More Data" -> Speed fehlt
    if (f & 0x2) o += 2;
    if (f & 0x4) { d.cadence = dv.getUint16(o, true) / 2; o += 2; }
    if (f & 0x8) o += 2;
    if (f & 0x10) o += 3;
    if (f & 0x20) o += 2;
    if (f & 0x40) { d.power = dv.getInt16(o, true); o += 2; }
    if (f & 0x80) o += 2;
    if (f & 0x100) o += 5;
    if (f & 0x200) { d.hr = dv.getUint8(o); o += 1; }
    this.emit('data', d);
  }

  onCyclingPower(dv) {
    let o = 0;
    const f = dv.getUint16(o, true); o += 2;
    const d = { power: dv.getInt16(o, true) }; o += 2;
    if (f & 0x1) o += 1;
    if (f & 0x4) o += 2;
    if (f & 0x10) o += 6;
    if (f & 0x20) {
      const revs = dv.getUint16(o, true), t = dv.getUint16(o + 2, true);
      const now = Date.now();
      if (this.crank) {
        const dr = (revs - this.crank.revs + 65536) % 65536;
        const dt = ((t - this.crank.t + 65536) % 65536) / 1024;
        if (dt > 0 && dr > 0) { d.cadence = Math.round((dr / dt) * 60); this.crank.lastMove = now; }
        else if (now - this.crank.lastMove > 3000) d.cadence = 0;
      }
      this.crank = { revs, t, lastMove: this.crank?.lastMove ?? now };
    }
    this.emit('data', d);
  }
}

export class HeartRate extends BleDevice {
  constructor() { super('hr'); }
  requestOptions() { return { filters: [{ services: [HRS] }] }; }
  async setup(server) {
    const s = await server.getPrimaryService(HRS);
    const c = await s.getCharacteristic(HR_MEASUREMENT);
    c.addEventListener('characteristicvaluechanged', (e) => {
      const dv = e.target.value;
      const flags = dv.getUint8(0);
      const hr = flags & 0x1 ? dv.getUint16(1, true) : dv.getUint8(1);
      if (hr > 0) this.emit('data', { hr });
    });
    await c.startNotifications();
  }
}

// ---------- Demo-Geräte zum Ausprobieren ohne Hardware ----------

export class SimTrainer extends Emitter {
  constructor() {
    super();
    this.kind = 'trainer'; this.isSim = true; this.status = 'disconnected'; this.controllable = true;
    this.name = 'Demo-Rollentrainer'; this.mode = 'sim'; this.target = 150; this.grade = 0; this.p = 0; this.pedaling = true;
  }
  async connect() { this.status = 'connected'; this.emit('status'); clearInterval(this.iv); this.iv = setInterval(() => this.step(), 1000); }
  disconnect() { clearInterval(this.iv); this.status = 'disconnected'; this.emit('status'); }
  setTargetPower(w) { this.mode = 'erg'; this.target = w; }
  setSimulation(g) { this.mode = 'sim'; this.grade = g; }
  step() {
    if (!this.pedaling) { this.p = 0; this.emit('data', { power: 0, cadence: 0, speed: 0 }); return; }
    const goal = this.mode === 'erg' ? this.target : Math.max(60, 160 + this.grade * 25);
    this.p += (goal - this.p) * 0.5;
    const power = Math.max(0, Math.round(this.p + (Math.random() - 0.5) * 12));
    const cadence = Math.round(88 + (Math.random() - 0.5) * 6);
    const speed = Math.round(3.6 * Math.cbrt(power / 0.25) * 10) / 10;
    this.emit('data', { power, cadence, speed });
  }
}

export class SimHeartRate extends Emitter {
  constructor(powerSource) {
    super();
    this.kind = 'hr'; this.isSim = true; this.status = 'disconnected'; this.name = 'Demo-Brustgurt';
    this.hr = 70; this.powerSource = powerSource;
  }
  async connect() { this.status = 'connected'; this.emit('status'); clearInterval(this.iv); this.iv = setInterval(() => this.step(), 1000); }
  disconnect() { clearInterval(this.iv); this.status = 'disconnected'; this.emit('status'); }
  step() {
    const goal = 58 + (this.powerSource() || 0) * 0.45;
    this.hr += (goal - this.hr) * 0.05;
    this.emit('data', { hr: Math.round(this.hr) });
  }
}
