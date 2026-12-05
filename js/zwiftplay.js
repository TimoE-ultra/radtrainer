// Zwift Play Controller (linkes und rechtes Teil sind zwei eigene Bluetooth-Geräte).
// Protokoll nach öffentlichem Reverse Engineering (makinolo.com, OpenBikeControl/bikecontrol):
// - eigener Dienst 00000001-19ca-4651-86e5-fa29dcdd09d1
// - nach "RideOn" schicken aktuelle Firmwares Tastenmeldungen (Typ 0x07) als Protobuf
// - Ältere Firmware verschlüsselt die Daten – dann bitte in der Zwift-Companion-App aktualisieren.
import { BleDevice } from './ble.js';

const SERVICE = '00000001-19ca-4651-86e5-fa29dcdd09d1';
const ASYNC = '00000002-19ca-4651-86e5-fa29dcdd09d1';
const SYNC_RX = '00000003-19ca-4651-86e5-fa29dcdd09d1';
const SYNC_TX = '00000004-19ca-4651-86e5-fa29dcdd09d1';
const RIDE_ON = [0x52, 0x69, 0x64, 0x65, 0x4f, 0x6e];
const VIBRATE = [0x12, 0x12, 0x08, 0x0a, 0x06, 0x08, 0x02, 0x10, 0x00, 0x18, 0x20];

// Protobuf-Feld -> Tasten-Schlüssel
const FIELD_KEYS = { 2: 'y', 3: 'z', 4: 'a', 5: 'b', 6: 'on', 7: 'shift' };

export const BUTTONS = [
  ['R.y', 'Rechts: Y'], ['R.z', 'Rechts: Z'], ['R.a', 'Rechts: A'], ['R.b', 'Rechts: B'], ['R.shift', 'Rechts: Schalttaste'], ['R.paddle', 'Rechts: Paddel'], ['R.on', 'Rechts: Ein/Aus'],
  ['L.y', 'Links: ▲'], ['L.b', 'Links: ▼'], ['L.z', 'Links: ◀'], ['L.a', 'Links: ▶'], ['L.shift', 'Links: Schalttaste'], ['L.paddle', 'Links: Paddel'], ['L.on', 'Links: Ein/Aus'],
];
export const buttonLabel = (id) => BUTTONS.find((b) => b[0] === id)?.[1] || id;

function readVarint(b, o) {
  let v = 0, shift = 0, byte;
  do { byte = b[o++]; v += (byte & 0x7f) * 2 ** shift; shift += 7; } while (byte & 0x80 && o < b.length);
  return [v, o];
}
/** Einfacher Protobuf-Leser: { feldnummer: wert } (nur Varints) */
export function decodeFields(b) {
  const out = {};
  let o = 0;
  while (o < b.length) {
    let tag; [tag, o] = readVarint(b, o);
    const field = Math.floor(tag / 8), wt = tag & 7;
    if (wt === 0) { let v; [v, o] = readVarint(b, o); out[field] = v; }
    else if (wt === 2) { let len; [len, o] = readVarint(b, o); o += len; }
    else break;
  }
  return out;
}
const zigzag = (v) => (v % 2 ? -(v + 1) / 2 : v / 2);

export class ZwiftPlay extends BleDevice {
  constructor(slot) {
    super('play', slot);
    this.side = null;      // 'L' | 'R'
    this.battery = null;
    this.pressed = new Set();
    this.unknownFrames = 0;
    this.knownFrames = 0;
    this.encrypted = false;
  }
  get label() { return this.side === 'L' ? 'Zwift Play links' : this.side === 'R' ? 'Zwift Play rechts' : 'Zwift Play'; }

  requestOptions() {
    return {
      filters: [{ namePrefix: 'Zwift Play' }, { manufacturerData: [{ companyIdentifier: 0x094a }] }],
      optionalServices: [SERVICE, 'battery_service'],
    };
  }

  async setup(server) {
    let svc;
    try { svc = await server.getPrimaryService(SERVICE); }
    catch { throw new Error('Das gewählte Gerät ist kein Zwift Play Controller.'); }
    const onValue = (e) => this.onData(e.target.value);
    const asyncC = await svc.getCharacteristic(ASYNC);
    asyncC.addEventListener('characteristicvaluechanged', onValue);
    await asyncC.startNotifications();
    const tx = await svc.getCharacteristic(SYNC_TX);
    tx.addEventListener('characteristicvaluechanged', onValue);
    await tx.startNotifications();
    this.rx = await svc.getCharacteristic(SYNC_RX);
    this.unknownFrames = 0; this.knownFrames = 0; this.encrypted = false; this.pressed.clear();
    await this.write(RIDE_ON);
  }

  write(bytes) {
    const data = new Uint8Array(bytes);
    return (this.rx.writeValueWithoutResponse ? this.rx.writeValueWithoutResponse(data) : this.rx.writeValue(data)).catch((e) => console.warn('Zwift Play:', e));
  }

  vibrate() { if (this.status === 'connected' && this.rx) this.write(VIBRATE); }

  onData(dv) {
    const b = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
    if (RIDE_ON.every((x, i) => b[i] === x)) return; // Antwort auf Handshake
    const type = b[0];
    if (type === 0x07) { this.knownFrames++; this.onButtons(decodeFields(b.subarray(1))); }
    else if (type === 0x19) { this.knownFrames++; const f = decodeFields(b.subarray(1)); this.battery = f[1] ?? b[2]; this.emit('status', this.status); }
    else if (type === 0x15) this.knownFrames++;
    else if (++this.unknownFrames > 15 && this.knownFrames === 0 && !this.encrypted) {
      this.encrypted = true;
      this.emit('warning', 'Der Zwift Play sendet verschlüsselte Daten (ältere Firmware). Bitte in der Zwift-Companion-App die Firmware aktualisieren.');
    }
  }

  onButtons(f) {
    // Feld 1: 0 = rechtes Teil, 1 = linkes Teil. Tasten: 0 = gedrückt, 1 = losgelassen.
    const side = f[1] === 1 ? 'L' : 'R';
    if (this.side !== side) { this.side = side; this.emit('status', this.status); }
    const now = new Set();
    for (const [field, key] of Object.entries(FIELD_KEYS)) if (f[field] === 0) now.add(key);
    const lr = f[8] != null ? zigzag(f[8]) : 0;
    if (Math.abs(lr) >= 70 || (f[9] || 0) >= 140) now.add('paddle');
    for (const k of now) if (!this.pressed.has(k)) this.emit('button', { id: `${side}.${k}`, device: this });
    this.pressed = now;
  }
}
