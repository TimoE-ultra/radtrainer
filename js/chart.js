// SVG-Diagramme: Trainingsprofil und Fahrtverlauf.
import { zoneOf } from './workouts.js';

const VW = 1000;

/** Trainingsprofil. Gibt SVG-String zurück; Elemente #pg (Fortschritt) und #pl (Live-Leistung) für Updates. */
export function profileSvg(steps, { h = 140, live = false, cls = '' } = {}) {
  const total = steps.reduce((a, s) => a + s.dur, 0) || 1;
  const maxP = Math.max(1.25, ...steps.map((s) => Math.max(s.from, s.to))) + 0.1;
  const x = (t) => ((t / total) * VW).toFixed(1);
  const y = (p) => (h - (p / maxP) * h).toFixed(1);
  const polys = steps.map((s) => {
    const c = zoneOf((s.from + s.to) / 2).color;
    return `<polygon points="${x(s.start)},${h} ${x(s.start)},${y(s.from)} ${x(s.start + s.dur)},${y(s.to)} ${x(s.start + s.dur)},${h}" fill="${c}" ${s.free ? 'fill-opacity="0.35" stroke="' + c + '" stroke-dasharray="6 4"' : 'fill-opacity="0.85"'}/>`;
  }).join('');
  return `<svg class="profile ${cls}" viewBox="0 0 ${VW} ${h}" preserveAspectRatio="none" data-total="${total}" data-maxp="${maxP}" data-h="${h}">
    ${polys}
    <line x1="0" x2="${VW}" y1="${y(1)}" y2="${y(1)}" class="ftp-line" vector-effect="non-scaling-stroke"/>
    ${live ? `<polyline id="pl" points="" class="live-line" vector-effect="non-scaling-stroke"/><line id="pg" x1="0" x2="0" y1="0" y2="${h}" class="progress-line" vector-effect="non-scaling-stroke"/>` : ''}
  </svg>`;
}

/** Live-Overlay aktualisieren: Fortschritt + gefahrene Leistung (Anteil FTP) */
export function updateProfile(svg, { elapsed, samples, ftp, startOffset = 0 }) {
  if (!svg) return;
  const total = +svg.dataset.total, maxP = +svg.dataset.maxp, h = +svg.dataset.h;
  const pg = svg.querySelector('#pg');
  const px = ((elapsed / total) * VW).toFixed(1);
  pg?.setAttribute('x1', px); pg?.setAttribute('x2', px);
  const pl = svg.querySelector('#pl');
  if (pl && samples.length) {
    // höchstens ~400 Punkte zeichnen
    const stepN = Math.max(1, Math.ceil(samples.length / 400));
    const pts = [];
    for (let i = 0; i < samples.length; i += stepN) {
      let sum = 0, n = 0;
      for (let j = i; j < Math.min(samples.length, i + stepN); j++) { sum += samples[j][0]; n++; }
      const t = startOffset + i;
      if (t > total) break;
      pts.push(`${((t / total) * VW).toFixed(1)},${(h - (sum / n / ftp / maxP) * h).toFixed(1)}`);
    }
    pl.setAttribute('points', pts.join(' '));
  }
}

/** Verlauf einer Fahrt: Leistung (Fläche), Ziel (Linie), Puls (rote Linie) */
export function rideSvg(ride, { h = 180 } = {}) {
  const S = ride.samples || [];
  if (!S.length) return '<p class="muted">Für diese Fahrt sind keine Detaildaten auf diesem Gerät gespeichert.</p>';
  const n = S.length;
  const bucket = Math.max(1, Math.ceil(n / 500));
  const agg = [];
  for (let i = 0; i < n; i += bucket) {
    const part = S.slice(i, i + bucket);
    const avg = (k) => part.reduce((a, x) => a + (x[k] || 0), 0) / part.length;
    agg.push({ t: i, p: avg(0), hr: avg(1), tg: avg(4) });
  }
  const maxP = Math.max(ride.ftp * 1.3, ...agg.map((a) => a.p), ...agg.map((a) => a.tg)) * 1.05;
  const maxHr = Math.max(200, ...agg.map((a) => a.hr));
  const x = (t) => ((t / n) * VW).toFixed(1);
  const yp = (p) => (h - (p / maxP) * h).toFixed(1);
  const yh = (v) => (h - (v / maxHr) * h).toFixed(1);
  const area = `0,${h} ` + agg.map((a) => `${x(a.t)},${yp(a.p)}`).join(' ') + ` ${x(agg.at(-1).t)},${h}`;
  const target = agg.some((a) => a.tg > 0) ? `<polyline points="${agg.map((a) => `${x(a.t)},${yp(a.tg)}`).join(' ')}" class="target-line" vector-effect="non-scaling-stroke"/>` : '';
  const hr = agg.some((a) => a.hr > 0) ? `<polyline points="${agg.filter((a) => a.hr > 0).map((a) => `${x(a.t)},${yh(a.hr)}`).join(' ')}" class="hr-line" vector-effect="non-scaling-stroke"/>` : '';
  return `<svg class="profile ride-chart" viewBox="0 0 ${VW} ${h}" preserveAspectRatio="none">
    <polygon points="${area}" class="power-area"/>
    <line x1="0" x2="${VW}" y1="${yp(ride.ftp)}" y2="${yp(ride.ftp)}" class="ftp-line" vector-effect="non-scaling-stroke"/>
    ${target}${hr}
  </svg>
  <div class="legend"><span class="lg-power">Leistung</span>${target ? '<span class="lg-target">Ziel</span>' : ''}${hr ? '<span class="lg-hr">Puls</span>' : ''}<span class="lg-ftp">FTP ${ride.ftp} W</span></div>`;
}
