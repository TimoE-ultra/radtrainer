// Lokale Speicherung: Einstellungen + eigene Trainings in localStorage, Fahrten in IndexedDB.
import { Emitter, uid } from './util.js';

export const store = new Emitter();
const KEY = { settings: 'rt.settings', workouts: 'rt.workouts', deletedRides: 'rt.deletedRides' };
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

export const DEFAULTS = {
  ftp: 200, weight: 75, maxHr: 185, profileUpdatedAt: 0,
  autoPause: true, beep: true, ergDefault: true, msClientId: '',
  buttonMap: {}, playVibrate: true,
};
export const PROFILE_KEYS = ['ftp', 'weight', 'maxHr'];
export const settings = { ...DEFAULTS, ...read(KEY.settings, {}) };

export function saveSettings(patch, { fromSync = false } = {}) {
  if (!fromSync && PROFILE_KEYS.some((k) => k in patch && patch[k] !== settings[k])) patch.profileUpdatedAt = Date.now();
  Object.assign(settings, patch);
  write(KEY.settings, settings);
  store.emit('settings', settings);
}

// ---------- eigene Trainings ----------
export const customRaw = () => read(KEY.workouts, []);
export const customWorkouts = () => customRaw().filter((w) => !w.deleted);
export function saveCustomWorkout(w) {
  const list = customRaw();
  w = { ...w, id: w.id && !w.builtin ? w.id : 'c-' + uid(), builtin: false, updatedAt: Date.now() };
  delete w.test;
  const i = list.findIndex((x) => x.id === w.id);
  if (i >= 0) list[i] = w; else list.push(w);
  write(KEY.workouts, list);
  store.emit('workouts');
  store.emit('changed');
  return w;
}
export function deleteCustomWorkout(id) {
  const list = customRaw();
  const i = list.findIndex((x) => x.id === id);
  if (i >= 0) { list[i] = { id, deleted: true, updatedAt: Date.now() }; write(KEY.workouts, list); store.emit('workouts'); store.emit('changed'); }
}
export function setCustomRaw(list) { write(KEY.workouts, list); store.emit('workouts'); }

// ---------- Fahrten (IndexedDB) ----------
let dbp;
function db() {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('radtrainer', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('rides', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('rides', mode);
    const req = fn(t.objectStore('rides'));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  });
}
export async function putRide(ride, { silent = false } = {}) {
  await tx('readwrite', (s) => s.put(ride));
  if (!silent) { store.emit('rides'); store.emit('changed'); }
}
export const getRide = (id) => tx('readonly', (s) => s.get(id));
export async function listRides() {
  const all = (await tx('readonly', (s) => s.getAll())) || [];
  return all.sort((a, b) => b.startedAt - a.startedAt);
}
export async function deleteRide(id, { silent = false } = {}) {
  await tx('readwrite', (s) => s.delete(id));
  const d = deletedRideIds();
  if (!d.includes(id)) { d.push(id); write(KEY.deletedRides, d); }
  if (!silent) { store.emit('rides'); store.emit('changed'); }
}
export const deletedRideIds = () => read(KEY.deletedRides, []);
export const setDeletedRideIds = (ids) => write(KEY.deletedRides, ids);

// ---------- Sicherung (Export/Import aller Daten) ----------
export async function exportAll() {
  return {
    app: 'radtrainer', version: 1, exportedAt: Date.now(),
    profile: Object.fromEntries([...PROFILE_KEYS, 'profileUpdatedAt'].map((k) => [k, settings[k]])),
    workouts: customRaw(),
    rides: await listRides(),
    deletedRides: deletedRideIds(),
  };
}

/** Führt Daten zusammen (neuere Version gewinnt). Gibt Anzahl neuer Elemente zurück. */
export async function mergeData(data, { keepSamples = true } = {}) {
  if (!data || typeof data !== 'object') throw new Error('Ungültige Daten');
  let added = 0;
  if (data.profile && (data.profile.profileUpdatedAt || 0) > (settings.profileUpdatedAt || 0)) {
    const p = {};
    for (const k of [...PROFILE_KEYS, 'profileUpdatedAt']) if (data.profile[k] != null) p[k] = data.profile[k];
    saveSettings(p, { fromSync: true });
  }
  if (Array.isArray(data.workouts)) {
    const map = new Map(customRaw().map((w) => [w.id, w]));
    for (const w of data.workouts) {
      const cur = map.get(w.id);
      if (!cur || (w.updatedAt || 0) > (cur.updatedAt || 0)) { map.set(w.id, w); if (!cur && !w.deleted) added++; }
    }
    setCustomRaw([...map.values()]);
  }
  const deleted = new Set([...deletedRideIds(), ...(data.deletedRides || [])]);
  setDeletedRideIds([...deleted]);
  const local = new Map((await listRides()).map((r) => [r.id, r]));
  for (const id of deleted) if (local.has(id)) { await tx('readwrite', (s) => s.delete(id)); local.delete(id); }
  for (const r of data.rides || []) {
    if (deleted.has(r.id)) continue;
    const cur = local.get(r.id);
    if (!cur) { await putRide(keepSamples ? r : { ...r }, { silent: true }); added++; }
    else if (!cur.samples && r.samples) await putRide(r, { silent: true });
  }
  store.emit('rides');
  return added;
}
