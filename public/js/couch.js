// Orbit Hill — modo local ("sofá"): una pantalla grande + celulares como mando.
//
//  · Pantalla TV (`/?tv`): se une a la sala como ESPECTADORA (sin nave), ve la
//    arena completa, administra la sala y muestra un QR para entrar.
//  · Celular (`/?sala=CODIGO`): entra como piloto normal y, en partida, usa el
//    MODO MANDO (pantalla completa de controles, sin dibujar el juego). Un
//    botón alterna entre mando y vista de juego.
//  · Gamepads conectados a la pantalla TV: cada uno abre su PROPIA conexión
//    ligera (sin snapshots) y vuela una nave más.
//
// Igual que el resto del cliente: solo se envían intenciones.

import { Net } from './net.js';
import { readPad, padFamily } from './gamepad.js';
import { createDashLatch, resolveFlightIntent } from './citadel-client.js';
import { sanitizeInputIntent, inputWireIntent } from './tactical-client.js';
import qrcode from './vendor/qrcode.js';

const params = new URLSearchParams(location.search);

export const couch = {
  tv: params.has('tv'),
  joinCode: (params.get('sala') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || null,
};
// Por QR se entra directo en modo mando (el jugador mira la pantalla grande).
couch.padDefault = !!couch.joinCode && params.get('mando') !== '0';
// Enlace de invitación (`&mando=0`): entra a jugar normal, con su propia pantalla.
couch.invite = !!couch.joinCode && !couch.padDefault;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Dirección que deben abrir los celulares. Si la pantalla abrió localhost, se
 * pregunta al servidor por su IP de la red local (requiere `npm run start:lan`).
 */
export async function resolveJoinBase() {
  if (!LOCAL_HOSTS.has(location.hostname)) return { base: location.origin, note: '' };
  try {
    const res = await fetch('/lan', { cache: 'no-store' });
    const info = await res.json();
    if (info.lan && info.ips?.length) {
      return { base: `${location.protocol}//${info.ips[0]}:${info.port ?? location.port}`, note: '' };
    }
    return { base: null, note: 'Para que entren los celulares arranca el servidor con «npm run start:lan» (misma red Wi-Fi).' };
  } catch {
    return { base: null, note: 'No se pudo averiguar la IP local del servidor.' };
  }
}

export function joinUrl(base, code, { invite = false } = {}) {
  return `${base}/?sala=${encodeURIComponent(code)}${invite ? '&mando=0' : ''}`;
}

/** Pinta un QR nítido (módulos enteros) en un canvas. */
export function drawQr(canvas, text, { dark = '#04060d', light = '#ffffff' } = {}) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 2;
  const cells = n + quiet * 2;
  const css = canvas.clientWidth || 220;
  const scale = Math.max(1, Math.floor((css * (window.devicePixelRatio || 1)) / cells));
  canvas.width = canvas.height = cells * scale;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = dark;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
    }
  }
}

// ─────────────────────────────────────────────── gamepads de la pantalla TV
// Los mandos de la pantalla TV usan el perfil «Assteroids · Giro».
const PAD_PROFILE = 'assteroids-turn';
const WEAPON_CYCLE = ['auto', 'plasma', 'sniper', 'boomer'];
const neutralWire = () => ({ rot: 0, thrust: false, brake: false, fire: false, boost: false, dash: 0, dashX: 0, dashY: 0, interact: false, smoke: false, bounce: false });

class PadPilot {
  constructor(index, slot, { code, tactical }) {
    this.index = index;
    this.slot = slot;
    this.name = `Mando ${slot}`;
    this.tactical = tactical;
    this.id = null;
    this.team = null;
    this.status = 'conectando';
    this.seq = 0;
    this.lastSig = '';
    this.lastSentAt = 0;
    this.prevButtons = {};
    this.dash = createDashLatch();
    this.weapon = 'auto';
    this.aimAngle = 0;
    this.prevThrust = false;
    this.mode = null;
    this.net = new Net({});
    this.net.on('open', () => this.net.send({ t: 'join', code, name: this.name, lite: true }));
    this.phase = 'lobby';
    this.voted = false;
    this.net.on('welcome', (msg) => { this.id = msg.id; this.team = msg.team; this.mode = msg.mode ?? this.mode; this.status = 'listo'; });
    // Fase de la sala (los mandos ligeros no reciben snapshots, sí el roster).
    this.net.on('roster', (msg) => {
      if (msg.phase !== this.phase && msg.phase !== 'ended') this.voted = false;
      this.phase = msg.phase;
      if (msg.mode) this.mode = msg.mode;
    });
    this.net.on('error', (msg) => { this.status = msg.message ?? 'error'; if (!this.id) this.net.close(); });
    this.net.on('closed', () => { if (this.status === 'listo' || this.status === 'conectando') this.status = 'desconectado'; });
    this.net.connect();
  }

  /**
   * Lee SU mando (por índice) con el perfil «Assteroids · Giro» y envía la
   * intención si cambió o cada 100 ms. Misma resolución que el mando de un
   * jugador normal (`resolveFlightIntent`): stick izquierdo mueve, stick
   * derecho gira (muy lento mientras se apunta con LT/R3), RT dispara, LB
   * propulsa y al soltarlo con dirección esquiva.
   */
  update(pad, now, live) {
    if (!this.net.connected || !this.id) return;
    let wire = { seq: 0, ...neutralWire() };
    if (live && pad) {
      const s = readPad(pad, PAD_PROFILE);
      if (s.supported && s.assteroids) {
        const edge = (key) => !!s.buttons[key] && !this.prevButtons[key];
        const tactical = this.tactical();
        // Arma: cruceta ← auto, ↓ sniper, ↑ lanzador; □/X o → cicla.
        if (edge('selectAuto')) this.weapon = 'auto';
        if (edge('selectSniper')) this.weapon = 'sniper';
        if (edge('selectBoomer')) this.weapon = 'boomer';
        if (edge('weapon')) this.weapon = WEAPON_CYCLE[(WEAPON_CYCLE.indexOf(this.weapon) + 1) % WEAPON_CYCLE.length];
        const a = s.assteroids;
        a.dashReleased = this.prevThrust && !a.thrust && Math.hypot(a.moveX, a.moveY) > 0.3;
        this.prevThrust = a.thrust;
        const resolved = resolveFlightIntent({
          pad: s,
          tacticalProfile: tactical,
          // Francotiradores es a ciegas (sin mira); la esquiva (barrel roll)
          // existe en Francotiradores, Knockout y Stocks aunque no sean tácticos.
          aimProfile: tactical,
          dashProfile: tactical || ['asteroids', 'asteroids3', 'stocks'].includes(this.mode),
          lastAimAngle: this.aimAngle,
          weapon: this.weapon,
          smoke: tactical && edge('smoke'),
          bounce: tactical && edge('bounce'),
        });
        if (resolved.aiming || resolved.intent.flight === 'omni-aim') this.aimAngle = resolved.aimAngle;
        this.prevButtons = s.buttons;
        wire = sanitizeInputIntent(this.dash.sample(resolved.intent, a.dashReleased));
      }
    }
    if (!live) wire = sanitizeInputIntent(this.dash.sample({ ...neutralWire() }));
    // La TV predice la nave de este mando con la misma intención que se envía.
    this.intent = wire;
    const sig = JSON.stringify(wire);
    const action = wire.dash || wire.smoke || wire.bounce;
    if (!action && sig === this.lastSig && now - this.lastSentAt < 100) return;
    if (!this.net.send(inputWireIntent({ ...wire, weapon: this.weapon }, ++this.seq))) return;
    this.dash.commitWire(wire);
    this.lastSig = sig;
    this.lastSentAt = now;
  }

  /** Voto de revancha desde el mando (✕/A o Start en la pantalla de resultados). */
  vote() {
    if (this.voted || this.phase !== 'ended') return;
    if (this.net.send({ t: 'rematch' })) this.voted = true;
  }

  get label() {
    if (this.status !== 'listo') return this.status;
    if (this.phase === 'ended') return this.voted ? 'revancha ✓' : 'pulsa ✕/A para revancha';
    return 'listo';
  }

  close() {
    this.net.close();
    this.status = 'fuera';
  }
}

/**
 * Pantalla TV: cada gamepad conectado puede unirse pulsando ✕/A o Start/Options.
 * Se sale con Share/View (o desconectándolo).
 */
export class PadPilots {
  constructor({ tactical = () => false, onChange = () => {} } = {}) {
    this.pilots = new Map(); // índice del gamepad -> PadPilot
    this.prev = new Map();   // índice -> botones anteriores
    this.tactical = tactical;
    this.onChange = onChange;
    this.sig = '';
  }

  /** Devuelve true si algún mando usó ✕/A este cuadro (unirse o votar). */
  poll(now, { code, live }) {
    let consumed = false;
    let pads = [];
    try { pads = Array.from(navigator.getGamepads?.() ?? []).filter((p) => p && p.connected !== false); } catch { pads = []; }
    const seen = new Set();
    for (const pad of pads) {
      seen.add(pad.index);
      const down = (i) => !!pad.buttons?.[i]?.pressed;
      const before = this.prev.get(pad.index) ?? {};
      const now0 = { join: down(0), leave: down(8) };
      const pressed = (k) => now0[k] && !before[k];
      this.prev.set(pad.index, now0);
      const pilot = this.pilots.get(pad.index);
      if (!pilot && code && pressed('join') && pad.mapping === 'standard') {
        this.pilots.set(pad.index, new PadPilot(pad.index, this.freeSlot(), { code, tactical: this.tactical }));
        consumed = true;
      } else if (pilot && pressed('join') && pilot.phase === 'ended') {
        pilot.vote();
        consumed = true;
      } else if (pilot && pressed('leave') && !live) {
        pilot.close();
        this.pilots.delete(pad.index);
      }
      this.pilots.get(pad.index)?.update(pad, now, live);
    }
    for (const [index, pilot] of this.pilots) {
      if (!seen.has(index)) { pilot.close(); this.pilots.delete(index); }
    }
    const sig = this.describe(pads).map((r) => `${r.index}:${r.status}`).join('|');
    if (sig !== this.sig) { this.sig = sig; this.onChange(this.describe(pads)); }
    return consumed;
  }

  freeSlot() {
    const used = new Set([...this.pilots.values()].map((p) => p.slot));
    let n = 1;
    while (used.has(n)) n += 1;
    return n;
  }

  describe(pads) {
    return pads.map((pad) => {
      const pilot = this.pilots.get(pad.index);
      return {
        index: pad.index,
        family: padFamily(pad.id),
        supported: pad.mapping === 'standard',
        joined: !!pilot,
        name: pilot?.name ?? null,
        id: pilot?.id ?? null,
        status: pilot ? pilot.label : pad.mapping === 'standard' ? 'libre' : 'sin mapa estándar',
      };
    });
  }

  /** Piloto de esta pantalla que maneja ese id de jugador (o null). */
  pilotFor(id) {
    for (const p of this.pilots.values()) if (p.id === id) return p;
    return null;
  }

  /** ¿Este id de jugador lo maneja un gamepad de esta pantalla? */
  has(id) {
    for (const p of this.pilots.values()) if (p.id === id) return true;
    return false;
  }

  closeAll() {
    for (const p of this.pilots.values()) p.close();
    this.pilots.clear();
    this.sig = '';
  }
}

// ─────────────────────────────────────────────── celular: pantalla encendida
let wakeLock = null;
export async function keepAwake(on) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener?.('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { wakeLock = null; }
}
