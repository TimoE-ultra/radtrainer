// OneDrive-Synchronisierung über Microsoft Graph (App-Ordner "Apps/<App-Name>" im OneDrive).
// Benötigt eine kostenlose App-Registrierung in Microsoft Entra (Client-ID), siehe README.
import { settings, exportAll, mergeData } from './storage.js';
import { Emitter } from './util.js';

const AUTH = 'https://login.microsoftonline.com/common/oauth2/v2.0';
const SCOPE = 'Files.ReadWrite.AppFolder offline_access';
const FILE_URL = 'https://graph.microsoft.com/v1.0/me/drive/special/approot:/radtrainer-data.json:/content';
const TOKEN_KEY = 'rt.msToken';

export const syncBus = new Emitter();
export const syncState = { busy: false, last: Number(localStorage.getItem('rt.lastSync')) || 0, error: '' };

const redirectUri = () => location.origin + location.pathname;
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randStr = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

const getToken = () => { try { return JSON.parse(localStorage.getItem(TOKEN_KEY)); } catch { return null; } };
const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, JSON.stringify(t)) : localStorage.removeItem(TOKEN_KEY));
export const isLoggedIn = () => !!getToken()?.refresh_token;

export async function login() {
  if (!settings.msClientId) throw new Error('Bitte zuerst die Client-ID eintragen.');
  const verifier = randStr();
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = randStr();
  sessionStorage.setItem('rt.pkce', JSON.stringify({ verifier, state, hash: location.hash }));
  const p = new URLSearchParams({
    client_id: settings.msClientId, response_type: 'code', redirect_uri: redirectUri(), response_mode: 'query',
    scope: SCOPE, code_challenge: challenge, code_challenge_method: 'S256', state, prompt: 'select_account',
  });
  location.href = `${AUTH}/authorize?${p}`;
}

export function logout() { setToken(null); syncBus.emit('change'); }

async function tokenRequest(params) {
  const res = await fetch(`${AUTH}/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: settings.msClientId, scope: SCOPE, ...params }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error_description || j.error || 'Anmeldung fehlgeschlagen');
  setToken({ access_token: j.access_token, refresh_token: j.refresh_token, exp: Date.now() + (j.expires_in - 60) * 1000 });
}

/** Beim Laden der Seite: Rückkehr von der Microsoft-Anmeldung verarbeiten */
export async function handleRedirect() {
  const q = new URLSearchParams(location.search);
  if (!q.get('code') && !q.get('error')) return false;
  const saved = JSON.parse(sessionStorage.getItem('rt.pkce') || 'null');
  sessionStorage.removeItem('rt.pkce');
  history.replaceState(null, '', redirectUri() + (saved?.hash || '#/settings'));
  if (q.get('error')) throw new Error(q.get('error_description') || q.get('error'));
  if (!saved || saved.state !== q.get('state')) throw new Error('Anmeldung ungültig (State)');
  await tokenRequest({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri(), code_verifier: saved.verifier });
  syncBus.emit('change');
  return true;
}

async function accessToken() {
  const t = getToken();
  if (!t) throw new Error('Nicht bei OneDrive angemeldet');
  if (Date.now() < t.exp) return t.access_token;
  try { await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token }); }
  catch (e) { setToken(null); syncBus.emit('change'); throw new Error('OneDrive-Anmeldung abgelaufen – bitte neu anmelden.'); }
  return getToken().access_token;
}

/** Daten mit OneDrive abgleichen: herunterladen, zusammenführen, hochladen. */
export async function syncNow() {
  if (syncState.busy || !isLoggedIn()) return;
  syncState.busy = true; syncState.error = ''; syncBus.emit('change');
  try {
    const tok = await accessToken();
    const res = await fetch(FILE_URL, { headers: { Authorization: `Bearer ${tok}` } });
    if (res.ok) await mergeData(await res.json(), { keepSamples: true });
    else if (res.status !== 404) throw new Error(`OneDrive: ${res.status}`);
    const data = await exportAll();
    // Detaildaten (Sekundenwerte) bleiben lokal, damit die Datei klein bleibt (Graph-Upload max. 4 MB)
    data.rides = data.rides.map(({ samples, ...r }) => r);
    const up = await fetch(FILE_URL, { method: 'PUT', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    if (!up.ok) throw new Error(`OneDrive Upload: ${up.status}`);
    syncState.last = Date.now();
    localStorage.setItem('rt.lastSync', String(syncState.last));
  } catch (e) {
    syncState.error = e.message;
    throw e;
  } finally {
    syncState.busy = false; syncBus.emit('change');
  }
}

let syncTimer;
/** Nach Änderungen verzögert synchronisieren */
export function scheduleSync(ms = 3000) {
  if (!isLoggedIn()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow().catch((e) => console.warn(e)), ms);
}
