// Trainingsbibliothek, Hilfsfunktionen und .zwo-Import/Export.
// Leistung immer als Anteil der FTP (1.0 = 100 % FTP), Dauer in Sekunden.

const m = (min) => Math.round(min * 60);
const opt = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== ''));
export const s = (min, p, cue) => opt({ type: 'steady', dur: m(min), power: p, cue });
export const r = (min, a, b, cue) => opt({ type: 'ramp', dur: m(min), from: a, to: b, cue });
export const iv = (reps, onMin, onP, offMin, offP, cue) => opt({ type: 'interval', reps, on: { dur: m(onMin), power: onP }, off: { dur: m(offMin), power: offP }, cue });
export const free = (min, p, cue, measure) => opt({ type: 'free', dur: m(min), power: p, cue, measure });

export const CATEGORIES = ['FTP-Test', 'Regeneration', 'Grundlage', 'Tempo', 'Sweet Spot', 'Schwelle', 'VO2max', 'Gemischt', 'Eigene'];

const W = (id, name, category, description, segments, extra = {}) => ({ id, name, category, description, segments, builtin: true, ...extra });

function rampTestSegments() {
  const segs = [s(5, 0.4, 'Einrollen – locker treten')];
  for (let i = 0; i < 30; i++) segs.push({ ...s(1, +(0.5 + 0.06 * i).toFixed(2), `Stufe ${i + 1} – durchhalten so lange es geht`), measure: true });
  return segs;
}

export const BUILTIN = [
  W('ftp-ramp', 'FTP-Test: Rampentest', 'FTP-Test',
    'Jede Minute steigt die Leistung um 6 % deiner aktuellen FTP. Fahre, bis du die Trittfrequenz nicht mehr halten kannst – der Test endet automatisch (oder per Knopf). FTP = 75 % der besten 1-Minuten-Leistung. Kurz (ca. 20–25 min) und gut wiederholbar.',
    rampTestSegments(), { test: 'ramp' }),
  W('ftp-20', 'FTP-Test: 20 Minuten', 'FTP-Test',
    'Klassischer Test: Nach Aufwärmen und einem kurzen harten Block fährst du 20 Minuten so gleichmäßig hart wie möglich (ERG ist dabei aus, du bestimmst die Leistung über Gang/Trittfrequenz bzw. die +/- Tasten). FTP = 95 % der 20-Minuten-Durchschnittsleistung.',
    [r(10, 0.45, 0.7, 'Aufwärmen'), iv(3, 1, 1.0, 1, 0.5, 'Schnell treten (100+ rpm)'), s(5, 0.55, 'Locker'),
      free(5, 1.05, 'Hart, aber kontrolliert – frei fahren'), s(10, 0.5, 'Erholen – gleich geht es los'),
      free(20, 1.0, '20-Minuten-Test: gleichmäßig maximal!', true), r(10, 0.55, 0.4, 'Ausfahren')], { test: '20min' }),

  W('recovery-30', 'Regeneration 30', 'Regeneration', 'Ganz lockeres Treten zur aktiven Erholung, z. B. am Tag nach einem harten Training.',
    [r(5, 0.4, 0.55), s(20, 0.52, 'Locker, hohe Trittfrequenz'), r(5, 0.55, 0.4)]),
  W('opener-30', 'Aktivierung 30', 'Gemischt', 'Kurze Einheit vor einem Wettkampf oder einer langen Ausfahrt: Beine wachmachen, ohne zu ermüden.',
    [r(8, 0.45, 0.65), s(5, 0.65), iv(3, 1, 1.05, 2, 0.55, 'Kurz an der Schwelle'), iv(3, 0.25, 1.3, 0.75, 0.5, 'Kurzer Antritt'), s(5, 0.5)]),
  W('hiit-30', 'HIIT 30/30', 'VO2max', 'Kurz und knackig: 30 Sekunden hart, 30 Sekunden locker. Ideal, wenn wenig Zeit ist.',
    [r(8, 0.45, 0.7), s(2, 0.7), iv(10, 0.5, 1.3, 0.5, 0.5, '30/30'), s(3, 0.55), iv(5, 0.5, 1.3, 0.5, 0.5, '30/30'), r(2, 0.55, 0.4)]),
  W('endurance-45', 'Grundlage 45', 'Grundlage', 'Ruhige Grundlagenausdauer (Zone 2). Fördert den Fettstoffwechsel und die aerobe Basis.',
    [r(5, 0.45, 0.65), s(35, 0.68), r(5, 0.65, 0.45)]),
  W('sweetspot-60', 'Sweet Spot 3×10', 'Sweet Spot', 'Drei 10-Minuten-Blöcke bei 88–90 % FTP – sehr effektiv für die FTP bei überschaubarer Ermüdung.',
    [r(10, 0.45, 0.7), iv(3, 10, 0.9, 5, 0.55, 'Sweet Spot'), s(5, 0.5)]),
  W('vo2-60', 'VO2max 5×3', 'VO2max', 'Fünf 3-Minuten-Intervalle bei 115 % FTP. Hebt die maximale Sauerstoffaufnahme.',
    [r(10, 0.45, 0.75), s(3, 0.85), s(2, 0.55), iv(5, 3, 1.15, 3, 0.5, 'VO2max – durchbeißen!'), s(10, 0.6), r(5, 0.55, 0.4)]),
  W('pyramid-60', 'Pyramide 60', 'Gemischt', 'Ansteigende und wieder abfallende Blöcke von 80 % bis 105 % FTP – abwechslungsreich und fordernd.',
    [r(10, 0.45, 0.7), s(2, 0.8), s(2, 0.55), s(3, 0.9), s(2, 0.55), s(4, 1.0), s(3, 0.55), s(5, 1.05, 'Spitze der Pyramide'), s(3, 0.55), s(4, 1.0), s(2, 0.55), s(3, 0.9), s(2, 0.55), s(2, 0.8), s(8, 0.6), r(5, 0.55, 0.4)]),
  W('overunder-60', 'Over/Under 60', 'Schwelle', 'Wechsel knapp unter und über der Schwelle. Trainiert, Laktat bei Schwellenleistung abzubauen.',
    [r(10, 0.45, 0.7), s(5, 0.6), iv(3, 2, 0.95, 1, 1.08, 'Under 95 % / Over 108 %'), s(4, 0.5), iv(3, 2, 0.95, 1, 1.08, 'Under / Over'), s(4, 0.5), iv(3, 2, 0.95, 1, 1.08, 'Under / Over'), s(4, 0.5), r(6, 0.55, 0.4)]),
  W('threshold-75', 'Schwelle 2×20', 'Schwelle', 'Der Klassiker für die FTP: zweimal 20 Minuten bei 95–100 % FTP.',
    [r(10, 0.45, 0.75), s(5, 0.6), s(20, 0.97, 'Schwelle – gleichmäßig'), s(10, 0.55), s(20, 0.97, 'Schwelle – gleichmäßig'), r(10, 0.55, 0.4)]),
  W('endurance-90', 'Grundlage 1,5 h mit Kadenz', 'Grundlage', 'Lockere Grundlage mit eingestreuten Kadenzübungen für einen runden Tritt.',
    [r(10, 0.45, 0.65), s(30, 0.68), iv(5, 1, 0.72, 2, 0.65, 'Hohe Trittfrequenz 100–110 rpm'), s(25, 0.68), r(10, 0.65, 0.45)]),
  W('tempo-90', 'Tempo 3×15', 'Tempo', 'Drei Blöcke im Tempobereich (85 % FTP) – Ausdauer bei zügigem Tempo.',
    [r(10, 0.45, 0.7), s(10, 0.7), iv(3, 15, 0.85, 5, 0.6, 'Tempo'), r(10, 0.6, 0.4)]),
  W('endurance-120', 'Grundlage 2 h', 'Grundlage', 'Lange, gleichmäßige Zone-2-Einheit.',
    [r(10, 0.45, 0.65), s(100, 0.68), r(10, 0.65, 0.45)]),
  W('sweetspot-120', 'Sweet Spot 3×20', 'Sweet Spot', 'Anspruchsvolle Sweet-Spot-Einheit: dreimal 20 Minuten bei 90 % FTP.',
    [r(10, 0.45, 0.7), s(10, 0.7), iv(3, 20, 0.9, 5, 0.6, 'Sweet Spot'), s(15, 0.65), r(10, 0.6, 0.4)]),
  W('endurance-180', 'Lange Ausfahrt 3 h', 'Grundlage', 'Drei Stunden Grundlage mit drei Tempo-Blöcken zur Abwechslung. Genug trinken und essen!',
    [r(15, 0.45, 0.65), s(60, 0.68), iv(3, 10, 0.8, 10, 0.65, 'Tempo-Block'), s(30, 0.66), r(15, 0.65, 0.45)]),
  W('endurance-240', 'Langer Grundlagentag 4 h', 'Grundlage', 'Vier Stunden für die große Ausdauerbasis, mit vier moderaten Tempo-Blöcken. Verpflegung bereitlegen.',
    [r(15, 0.45, 0.65), s(90, 0.67), iv(4, 10, 0.82, 10, 0.65, 'Tempo-Block'), s(40, 0.65), r(15, 0.62, 0.4)]),
];

/** Segmente -> flache Liste von Schritten mit Start/Dauer/von/bis */
export function flatten(segments) {
  const steps = [];
  let t = 0;
  const add = (dur, from, to, extra = {}) => { if (dur > 0) { steps.push({ start: t, dur, from, to, ...extra }); t += dur; } };
  for (const sg of segments || []) {
    const extra = { cue: sg.cue || '', free: sg.type === 'free', measure: !!sg.measure };
    if (sg.type === 'steady' || sg.type === 'free') add(sg.dur, sg.power, sg.power, extra);
    else if (sg.type === 'ramp') add(sg.dur, sg.from, sg.to, extra);
    else if (sg.type === 'interval') {
      for (let i = 0; i < sg.reps; i++) {
        add(sg.on.dur, sg.on.power, sg.on.power, { ...extra, rep: `${i + 1}/${sg.reps}` });
        add(sg.off.dur, sg.off.power, sg.off.power, { cue: 'Erholung', rep: `${i + 1}/${sg.reps}` });
      }
    }
  }
  return steps;
}

export const totalDuration = (w) => flatten(w.segments).reduce((a, st) => a + st.dur, 0);

/** Kennzahlen einer Einheit bei gegebener FTP */
export function estimate(w, ftp) {
  const steps = flatten(w.segments);
  let dur = 0, sum = 0, sum4 = 0;
  for (const st of steps) {
    for (let i = 0; i < st.dur; i += 5) {
      const p = st.from + ((st.to - st.from) * i) / st.dur;
      const d = Math.min(5, st.dur - i);
      sum += p * d; sum4 += p ** 4 * d; dur += d;
    }
  }
  if (!dur) return { dur: 0, tss: 0, if: 0, avgW: 0, kj: 0 };
  const ifv = (sum4 / dur) ** 0.25;
  return { dur, if: ifv, tss: Math.round((dur / 3600) * ifv * ifv * 100), avgW: Math.round((sum / dur) * ftp), kj: Math.round((sum * ftp) / 1000) };
}

// Leistungszonen nach Coggan
export const ZONES = [
  { max: 0.55, name: 'Z1 Regeneration', color: '#8b98ab' },
  { max: 0.75, name: 'Z2 Grundlage', color: '#3b82f6' },
  { max: 0.9, name: 'Z3 Tempo', color: '#22c55e' },
  { max: 1.05, name: 'Z4 Schwelle', color: '#eab308' },
  { max: 1.2, name: 'Z5 VO2max', color: '#f97316' },
  { max: 99, name: 'Z6 Anaerob', color: '#ef4444' },
];
export const zoneOf = (p) => ZONES.find((z) => p <= z.max + 1e-9) || ZONES.at(-1);

// ---------- Zwift-Workoutdateien (.zwo) ----------
export function parseZwo(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Datei ist kein gültiges XML.');
  const wk = doc.querySelector('workout');
  if (!wk) throw new Error('Keine <workout>-Sektion gefunden.');
  const segs = [];
  for (const el of wk.children) {
    const a = (n) => { const v = el.getAttribute(n) ?? el.getAttribute(n.toLowerCase()); return v == null ? NaN : parseFloat(v); };
    const dur = Math.round(a('Duration'));
    switch (el.tagName) {
      case 'Warmup': case 'Cooldown': case 'Ramp':
        segs.push({ type: 'ramp', dur, from: a('PowerLow'), to: a('PowerHigh') }); break;
      case 'SteadyState':
        segs.push({ type: 'steady', dur, power: Number.isFinite(a('Power')) ? a('Power') : (a('PowerLow') + a('PowerHigh')) / 2 }); break;
      case 'IntervalsT':
        segs.push({ type: 'interval', reps: a('Repeat') || 1, on: { dur: Math.round(a('OnDuration')), power: a('OnPower') || a('PowerHigh') }, off: { dur: Math.round(a('OffDuration')), power: a('OffPower') || a('PowerLow') } }); break;
      case 'FreeRide': case 'MaxEffort':
        segs.push({ type: 'free', dur, power: el.tagName === 'MaxEffort' ? 1.5 : 0.6 }); break;
    }
  }
  if (!segs.length) throw new Error('Keine Trainingsblöcke gefunden.');
  return {
    name: doc.querySelector('name')?.textContent?.trim() || 'Importiertes Training',
    description: doc.querySelector('description')?.textContent?.trim() || '',
    category: 'Eigene',
    segments: segs,
  };
}

export function toZwo(w) {
  const x = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const rows = w.segments.map((sg) => {
    if (sg.type === 'steady') return `    <SteadyState Duration="${sg.dur}" Power="${sg.power}"/>`;
    if (sg.type === 'ramp') return `    <Ramp Duration="${sg.dur}" PowerLow="${sg.from}" PowerHigh="${sg.to}"/>`;
    if (sg.type === 'interval') return `    <IntervalsT Repeat="${sg.reps}" OnDuration="${sg.on.dur}" OffDuration="${sg.off.dur}" OnPower="${sg.on.power}" OffPower="${sg.off.power}"/>`;
    return `    <FreeRide Duration="${sg.dur}"/>`;
  });
  return `<workout_file>\n  <author>Radtrainer</author>\n  <name>${x(w.name)}</name>\n  <description>${x(w.description || '')}</description>\n  <sportType>bike</sportType>\n  <workout>\n${rows.join('\n')}\n  </workout>\n</workout_file>\n`;
}
