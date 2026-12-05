// Trainings-Ablauf: Zeitsteuerung, ERG-Befehle, Aufzeichnung, Auswertung.
import { Emitter, uid, clamp } from './util.js';
import { live, bus, activeTrainer, trainerConnected } from './devices.js';
import { flatten } from './workouts.js';
import { settings, putRide } from './storage.js';

// ---------- Töne ----------
let actx;
export function unlockAudio() {
  try { actx ??= new (window.AudioContext || window.webkitAudioContext)(); actx.resume?.(); } catch { /* kein Audio */ }
}
function beep(freq = 880, ms = 120, vol = 0.25) {
  if (!actx || !settings.beep) return;
  const o = actx.createOscillator(), g = actx.createGain();
  o.frequency.value = freq; g.gain.value = vol;
  o.connect(g).connect(actx.destination);
  o.start(); o.stop(actx.currentTime + ms / 1000);
}

// ---------- Auswertung ----------
export function normalizedPower(p) {
  if (p.length < 30) return p.length ? p.reduce((a, b) => a + b, 0) / p.length : 0;
  let sum = 0, acc = 0, n = 0;
  for (let i = 0; i < p.length; i++) {
    sum += p[i];
    if (i >= 30) sum -= p[i - 30];
    if (i >= 29) { acc += (sum / 30) ** 4; n++; }
  }
  return (acc / n) ** 0.25;
}
export function bestAvg(p, win) {
  if (p.length < win) return 0;
  let sum = 0, best = 0;
  for (let i = 0; i < p.length; i++) { sum += p[i]; if (i >= win) sum -= p[i - win]; if (i >= win - 1) best = Math.max(best, sum / win); }
  return best;
}

export let current = null;
export const playerBus = new Emitter();

export function startSession(opts) {
  if (current && current.state !== 'finished') current.abort();
  current = new Player(opts);
  playerBus.emit('new', current);
  current.start();
  return current;
}

class Player extends Emitter {
  constructor({ workout = null, ftp }) {
    super();
    this.workout = workout;
    this.ftp = ftp;
    this.isFree = !workout;
    this.steps = workout ? flatten(workout.segments) : [];
    this.total = this.steps.reduce((a, s) => a + s.dur, 0);
    this.state = 'ready';
    this.elapsed = 0;
    this.idx = 0;
    this.bias = 1;
    this.erg = settings.ergDefault;
    this.grade = 0;
    this.freeWatts = Math.round((ftp * 0.6) / 5) * 5;
    this.samples = []; // je Sekunde: [Leistung, Puls, Kadenz, km/h, Ziel, Testabschnitt]
    this.autoPaused = false;
    this.idleSince = null;
    this.failSince = null;
    this.lastSent = null;
    this.lastSendTs = 0;
    this.lastBeepKey = null;
    this.startedAt = null;
  }

  get step() { return this.steps[this.idx]; }
  get nextStep() { return this.steps[this.idx + 1]; }
  get stepRemaining() { const s = this.step; return s ? s.start + s.dur - this.elapsed : 0; }
  get isTest() { return this.workout?.test; }

  start() {
    if (this.state === 'running' || this.state === 'finished') return;
    this.startedAt ??= Date.now();
    this.state = 'running';
    this.lastTs = performance.now();
    this.timer ??= setInterval(() => this.tick(), 250);
    // Zusätzlich bei jedem Messwert ticken – läuft so auch weiter, wenn der Browser Timer im Hintergrund drosselt
    this.unsub ??= bus.on('live', () => this.tick());
    this.tick();
    this.emit('state');
  }
  pause() { if (this.state !== 'running') return; this.state = 'paused'; this.tick(); this.emit('state'); }
  toggle() { this.state === 'running' ? this.pause() : this.start(); }

  findIdx() {
    for (let i = 0; i < this.steps.length; i++) { const s = this.steps[i]; if (this.elapsed < s.start + s.dur) return i; }
    return Math.max(0, this.steps.length - 1);
  }

  frac() {
    const s = this.step;
    if (!s) return null;
    const f = clamp((this.elapsed - s.start) / s.dur, 0, 1);
    return s.from + (s.to - s.from) * f;
  }
  /** Zielleistung in Watt (null = keine ERG-Vorgabe) */
  targetWatts() {
    if (this.isFree) return this.erg ? this.freeWatts : null;
    const s = this.step;
    if (!s || s.free) return null;
    return Math.round(this.frac() * this.ftp * this.bias);
  }
  /** Richtwert für freie Abschnitte */
  guideWatts() {
    if (this.isFree) return this.erg ? this.freeWatts : null;
    const f = this.frac();
    return f == null ? null : Math.round(f * this.ftp * this.bias);
  }
  get ergActive() { return this.erg && !this.step?.free; }

  /** +/- Taste: Leistung (ERG) oder Steigung (frei) */
  adjust(dir) {
    if (this.isFree && this.erg) this.freeWatts = clamp(this.freeWatts + 10 * dir, 30, 1500);
    else if (!this.ergActive) this.grade = clamp(Math.round((this.grade + 0.5 * dir) * 10) / 10, -5, 15);
    else this.bias = clamp(Math.round((this.bias + 0.05 * dir) * 100) / 100, 0.5, 1.5);
    this.tick();
  }
  toggleErg() { this.erg = !this.erg; this.tick(); }

  skip(dir = 1) {
    if (this.isFree || !this.steps.length) return;
    const i = clamp(this.idx + dir, 0, this.steps.length - 1);
    if (dir > 0 && i === this.idx) { this.elapsed = this.total; this.tick(); return; }
    const target = dir < 0 && this.elapsed - this.step.start > 5 ? this.step.start : this.steps[i].start;
    this.elapsed = target; // Aufzeichnung läuft unverändert weiter, nur die Position im Plan springt
    this.tick();
  }

  record() {
    this.samples.push([Math.round(live.power || 0), live.hr || 0, Math.round(live.cadence || 0), Math.round((live.speed || 0) * 10) / 10, this.targetWatts() || 0, this.step?.measure ? 1 : 0]);
  }

  tick() {
    if (this.state === 'finished') return;
    const now = performance.now();
    const dt = Math.min(5, (now - this.lastTs) / 1000);
    this.lastTs = now;

    if (this.state === 'running') {
      const pedaling = (live.cadence || 0) > 15 || (live.power || 0) > 25;
      if (settings.autoPause && trainerConnected()) {
        if (pedaling) { this.idleSince = null; this.autoPaused = false; }
        else { this.idleSince ??= now; if (this.samples.length < 1 || now - this.idleSince > 3000) this.autoPaused = true; }
      } else this.autoPaused = false;

      if (!this.autoPaused) {
        this.recFrac = (this.recFrac || 0) + dt;
        this.elapsed += dt;
        while (this.recFrac >= 1) { this.recFrac -= 1; this.record(); }
      }
      if (this.total && this.elapsed >= this.total) { this.elapsed = this.total; this.idx = this.steps.length - 1; this.finish(); return; }
    }

    const prevIdx = this.idx;
    this.idx = this.findIdx();
    if (this.idx !== prevIdx && this.state === 'running') { beep(1320, 350); this.emit('step'); }
    this.control(now);
    this.cues();
    this.checkTestEnd(now);
    this.emit('tick');
  }

  control(now) {
    const tr = activeTrainer();
    if (tr.status !== 'connected' || !tr.controllable) return;
    const tw = this.targetWatts();
    const cmd = tw != null ? { t: 'erg', v: tw } : { t: 'sim', v: this.grade };
    const last = this.lastSent;
    const changed = !last || last.t !== cmd.t || Math.abs(last.v - cmd.v) >= (cmd.t === 'erg' ? 1 : 0.05);
    if (!changed && now - this.lastSendTs < 15000) return;   // alle 15 s zur Sicherheit wiederholen
    if (changed && last && last.t === cmd.t && now - this.lastSendTs < 1000) return; // max. 1 Befehl/s
    this.lastSent = cmd; this.lastSendTs = now;
    cmd.t === 'erg' ? tr.setTargetPower(cmd.v) : tr.setSimulation(cmd.v);
  }

  cues() {
    if (this.state !== 'running' || this.isFree || this.autoPaused) return;
    const rem = Math.ceil(this.stepRemaining);
    if (rem >= 1 && rem <= 3 && this.nextStep) {
      const key = `${this.idx}-${rem}`;
      if (key !== this.lastBeepKey) { this.lastBeepKey = key; beep(880, 120); }
    }
  }

  checkTestEnd(now) {
    if (this.isTest !== 'ramp' || this.state !== 'running' || !this.step?.measure) return;
    const tw = this.targetWatts() || 0;
    if ((live.power3s || 0) < tw * 0.5) {
      this.failSince ??= now;
      if (now - this.failSince > 5000) this.finish();
    } else this.failSince = null;
  }

  async finish() {
    if (this.state === 'finished') return;
    this.state = 'finished';
    clearInterval(this.timer);
    this.unsub?.();
    const tr = activeTrainer();
    if (tr.status === 'connected' && tr.controllable) tr.setSimulation(0);
    beep(660, 500);
    this.ride = this.buildRide();
    this.saved = false;
    if (this.samples.length >= 60) { await putRide(this.ride); this.saved = true; }
    this.emit('state');
    this.emit('finished', this.ride);
  }

  abort() {
    this.state = 'finished';
    clearInterval(this.timer);
    this.unsub?.();
    this.emit('state');
  }

  buildRide() {
    const S = this.samples;
    const p = S.map((x) => x[0]);
    const hr = S.map((x) => x[1]).filter((x) => x > 0);
    const cad = S.map((x) => x[2]).filter((x) => x > 0);
    const dur = S.length;
    const sum = p.reduce((a, b) => a + b, 0);
    const np = normalizedPower(p);
    const ifv = this.ftp ? np / this.ftp : 0;
    const ride = {
      id: 'r-' + uid(),
      startedAt: this.startedAt || Date.now(),
      name: this.workout?.name || 'Freies Fahren',
      workoutId: this.workout?.id || null,
      ftp: this.ftp,
      duration: dur,
      avgPower: dur ? Math.round(sum / dur) : 0,
      maxPower: Math.max(0, ...p),
      np: Math.round(np),
      if: Math.round(ifv * 100) / 100,
      tss: Math.round(((dur * np * ifv) / (this.ftp * 3600)) * 100) || 0,
      kj: Math.round(sum / 1000),
      avgHr: hr.length ? Math.round(hr.reduce((a, b) => a + b, 0) / hr.length) : null,
      maxHr: hr.length ? Math.max(...hr) : null,
      avgCad: cad.length ? Math.round(cad.reduce((a, b) => a + b, 0) / cad.length) : null,
      distance: Math.round(S.reduce((a, x) => a + x[3] / 3.6, 0)) / 1000,
      samples: S,
      updatedAt: Date.now(),
    };
    if (this.isTest === 'ramp') {
      const best = bestAvg(p, 60);
      ride.test = { type: 'ramp', value: Math.round(best * 0.75), basis: `Beste 1-Minuten-Leistung: ${Math.round(best)} W × 75 %` };
    } else if (this.isTest === '20min') {
      const st = this.steps.find((s) => s.measure);
      const part = S.filter((x) => x[5]).map((x) => x[0]);
      if (part.length >= st.dur * 0.9) {
        const avg = part.reduce((a, b) => a + b, 0) / part.length;
        ride.test = { type: '20min', value: Math.round(avg * 0.95), basis: `20-Minuten-Durchschnitt: ${Math.round(avg)} W × 95 %` };
      }
    }
    return ride;
  }
}
