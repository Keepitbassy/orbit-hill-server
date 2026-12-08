// Orbit Hill — movimiento toroidal puro del cliente.
//
// Aquí vive TODO lo que envuelve posiciones: interpolación entre snapshots,
// predicción local de la propia nave, corrección suave hacia el servidor y la
// boca del cañón. Todas las funciones reciben el MUNDO autoritativo (el del
// servidor) y jamás envuelven con las constantes compartidas.
//
// Por qué existe: con una arena Grande (3000×2000) envolver a 1800 teletrans-
// portaba la nave al cruzar el borde (2998 → 4 interpolaba a 1501 en vez de 1,
// y pasar por x = 1800 saltaba a 0).
//
// Import relativo a propósito: el servidor sirve `shared/` como `/shared/`, así
// que `../../shared/physics.js` resuelve igual en el navegador que en Node
// (tests puros sin cargador ni emulación).

import { angleDelta, stepShip, wrap, wrapDelta } from '../../shared/physics.js';

/** Respaldo si un mensaje llegara sin mundo: nunca es una constante mutable. */
export const FALLBACK_WORLD = Object.freeze({ w: 1800, h: 1200 });

/** Normaliza el mundo con el que envolver posiciones (w/h positivos). */
export function worldOf(world, fallback = FALLBACK_WORLD) {
  const w = Number(world?.w);
  const h = Number(world?.h);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { w: fallback.w, h: fallback.h };
  }
  return { w, h };
}

/**
 * Factor de interpolación entre dos snapshots, con colchón y extrapolación
 * acotada (si falta un snapshot no se congela la nave).
 */
export function interpolationFactor(prevAt, nextAt, now, delayMs = 95, maxT = 1.35) {
  const span = Math.max(1, nextAt - prevAt);
  const t = (now - delayMs - prevAt) / span;
  return t < 0 ? 0 : t > maxT ? maxT : t;
}

/** Ángulo interpolado por el camino corto. */
export function lerpAngle(a, b, t) {
  return a + angleDelta(a, b) * t;
}

/**
 * Posición interpolada por el camino corto del toro del mundo dado.
 * Con w = 3000, 2998 → 4 interpola a ~1 (no a 1501).
 */
export function lerpPos(ax, ay, bx, by, t, world) {
  const { w, h } = worldOf(world);
  return [
    wrap(ax + wrapDelta(bx - ax, w) * t, w),
    wrap(ay + wrapDelta(by - ay, h) * t, h),
  ];
}

/** Distancia por el camino corto del toro (útil para depurar y para pruebas). */
export function torusDistance(ax, ay, bx, by, world) {
  const { w, h } = worldOf(world);
  return Math.hypot(wrapDelta(bx - ax, w), wrapDelta(by - ay, h));
}

/**
 * Avanza la predicción local con el mundo real: los límites del toro son los
 * del servidor, no los de la arena clásica. Devuelve si aplicó empuje
 * (el resto — fricción, freno, boost, tope de velocidad — lo hace stepShip).
 */
export function advancePrediction(pred, input, dt, world) {
  const { w, h } = worldOf(world);
  const thrusting = stepShip(pred, input, dt, { w, h });
  pred.x = wrap(pred.x, w);
  pred.y = wrap(pred.y, h);
  return thrusting;
}

/**
 * Corrección suave hacia la verdad del servidor, siempre por el camino corto.
 * Si el error es enorme (respawn o teletransporte legítimo) se acepta el salto;
 * nunca se corrige "hacia atrás" con tirones.
 */
export function correctPrediction(pred, truth, dt, world, options = {}) {
  const { w, h } = worldOf(world);
  const snapDistance = options.snapDistance ?? 140;
  const rate = options.rate ?? 6.5;
  const errX = wrapDelta(truth.x - pred.x, w);
  const errY = wrapDelta(truth.y - pred.y, h);
  const distance = Math.hypot(errX, errY);
  const snapped = distance > snapDistance;
  const k = snapped ? 1 : 1 - Math.exp(-rate * dt);
  pred.x = wrap(pred.x + errX * k, w);
  pred.y = wrap(pred.y + errY * k, h);
  return { errX, errY, distance, snapped, k };
}

/** Boca del cañón en coordenadas del mundo real (fogonazo local). */
export function muzzlePoint(ship, world, offset = 0) {
  const { w, h } = worldOf(world);
  const cos = Math.cos(ship?.angle ?? 0);
  const sin = Math.sin(ship?.angle ?? 0);
  return [
    wrap((ship?.x ?? 0) + cos * offset, w),
    wrap((ship?.y ?? 0) + sin * offset, h),
  ];
}

/** Último ángulo confirmado: estimación retrasada, no predicción del futuro. */
export function serverGuideAngle(row, ageMs, aliveFlag, maxAgeMs = 350) {
  if (!row || !Number.isFinite(ageMs) || ageMs < 0 || ageMs > maxAgeMs || !(row[8] & aliveFlag) || !Number.isFinite(row[6])) return null;
  return row[6];
}

/**
 * Búfer de snapshots con el RELOJ DEL SERVIDOR (tick `tk`), no con la hora de
 * llegada. Antes se interpolaba entre los dos últimos snapshots según cuándo
 * LLEGARON: si uno llegaba tarde la nave se extrapolaba hacia delante y, al
 * llegar el siguiente, la referencia se reiniciaba y la nave saltaba hacia
 * atrás (giraba, retrocedía un poco y seguía). Las naves sin predicción
 * (rivales, bots y los mandos del modo TV) lo sufrían en cada partida.
 *
 * Aquí el tiempo de dibujo avanza de forma continua: hora local − desfase del
 * reloj (el mejor caso reciente) − colchón. El colchón crece solo si la red
 * llega a tirones, y se vuelve a encoger despacio.
 */
export class SnapshotBuffer {
  constructor({ tickRate = 60, baseDelay = 95, maxDelay = 260, keep = 32, window = 90 } = {}) {
    this.msPerTick = 1000 / tickRate;
    this.baseDelay = baseDelay;
    this.maxDelay = maxDelay;
    this.keep = keep;
    this.window = window;
    this.clear();
  }

  clear() {
    this.snaps = [];       // { st (ms de servidor), at (llegada local), data }
    this.offsets = [];     // llegada − hora de servidor (los más recientes)
    this.offset = null;
    this.jitter = 0;
    this.delay = this.baseDelay;
    this.lastRender = -Infinity;
  }

  push(data, at) {
    const tk = Number(data?.tk);
    if (!Number.isFinite(tk)) return false;
    const st = tk * this.msPerTick;
    const last = this.snaps[this.snaps.length - 1];
    // Partida nueva (el tick vuelve a empezar): se descarta lo viejo.
    if (last && st < last.st - 1000) this.clear();
    else if (last && st <= last.st) return false; // duplicado o desordenado
    this.snaps.push({ st, at, data });
    if (this.snaps.length > this.keep) this.snaps.shift();
    // Desfase = el MÍNIMO reciente de (llegada − servidor): el snapshot que
    // llegó más rápido marca el reloj; los tardíos solo suman "jitter".
    const off = at - st;
    this.offsets.push(off);
    if (this.offsets.length > this.window) this.offsets.shift();
    let min = Infinity;
    for (const o of this.offsets) if (o < min) min = o;
    this.offset = min;
    const late = off - min;
    this.jitter = late > this.jitter ? this.jitter * 0.7 + late * 0.3 : this.jitter * 0.98 + late * 0.02;
    const want = Math.min(this.maxDelay, Math.max(this.baseDelay, 40 + this.jitter * 1.6));
    // Crece rápido (evitar quedarse sin datos), encoge despacio (sin tirones).
    this.delay = want > this.delay ? this.delay + (want - this.delay) * 0.5 : this.delay + (want - this.delay) * 0.02;
    return true;
  }

  get latest() { return this.snaps[this.snaps.length - 1] ?? null; }

  /** Par de snapshots y factor t para la hora local `now`. */
  sample(now) {
    const n = this.snaps.length;
    if (!n) return null;
    if (n === 1) return { a: this.snaps[0], b: this.snaps[0], t: 0 };
    let render = now - this.offset - this.delay;
    // Nunca hacia atrás (si el desfase se corrige, el dibujo solo se frena).
    if (render < this.lastRender) render = this.lastRender;
    this.lastRender = render;
    const first = this.snaps[0];
    if (render <= first.st) return { a: first, b: this.snaps[1], t: 0 };
    for (let i = n - 1; i > 0; i--) {
      const a = this.snaps[i - 1];
      if (render >= a.st) {
        const b = this.snaps[i];
        const span = Math.max(1, b.st - a.st);
        // Más allá del último: extrapolación corta y acotada.
        const t = Math.min((render - a.st) / span, 1.35);
        return { a, b, t: Math.max(0, t) };
      }
    }
    return { a: this.snaps[n - 2], b: this.snaps[n - 1], t: 1 };
  }
}
