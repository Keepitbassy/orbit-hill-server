// Orbit Hill - indicadores de reaparición (1P, 2P, … / TÚ).
// Módulo puro y sin DOM: el cliente lo usa para pintar sobre las naves humanas
// y los tests verifican el estado y la numeración directamente.
//
// Diseño clave: el estado se deriva de los snapshots (vida + protección), no de
// un evento puntual. Así, si un evento `respawn` se pierde, la insignia sigue
// apareciendo igual, y funciona al inicio de partida, al reaparecer y en la
// entrada tardía.

import { humanBadgeLabel } from './rules.js';

export const SPAWN_BADGE_MS = 3000;
// Faro por inactividad: si una nave humana casi no se mueve durante IDLE_MS,
// se vuelve a mostrar su ubicación (y se repite cada IDLE_REPEAT_MS).
export const IDLE_MS = 2200;
export const IDLE_REPEAT_MS = 5000;
const IDLE_EPS = 8; // unidades de mundo que cuentan como «moverse»

export class SpawnBadges {
  constructor(holdMs = SPAWN_BADGE_MS) {
    this.holdMs = holdMs;
    this.marks = new Map();  // id -> instante en que empezó la insignia
    this.was = new Map();    // id -> ¿estaba viva y protegida en el snapshot previo?
    this.alive = new Map();  // id -> ¿estaba viva en el snapshot previo?
    this.phase = null;       // última fase conocida (para rearmar el flanco)
    this.anchor = new Map(); // id -> { x, y, t } último punto donde se movió
    this.idleMark = new Map(); // id -> último faro por inactividad
  }

  /**
   * Alimenta el rastreador con el estado actual.
   * `players`: [{ id, alive, protected, slot, bot }]; `now` en ms.
   * `phase` (opcional): fase del snapshot. La transición a 'playing' rearma el
   * flanco: durante la cuenta atrás la protección no se consume, así que sin
   * este rearme la insignia expiraría justo al empezar a jugar.
   * Sin `phase` el rastreador funciona solo con vida+protección (respawn,
   * entrada tardía).
   */
  update(players, now, phase) {
    if (phase !== undefined && phase !== null) {
      if (phase === 'playing' && this.phase !== 'playing') { this.was.clear(); this.alive.clear(); this.anchor.clear(); }
      this.phase = phase;
    }
    const seen = new Set();
    for (const p of players) {
      seen.add(p.id);
      const claimable = !!p.alive && !p.bot && Number.isInteger(p.slot) && p.slot >= 1;
      const freshly = claimable && p.protected > 0;
      const prevAlive = this.alive.get(p.id);
      // Reaparición = pasar de muerta a viva (aunque la protección ya se haya
      // perdido, p. ej. en Caos al disparar). La protección solo cuenta la
      // primera vez que se ve la nave (inicio de partida, entrada tardía): una
      // protección nueva estando viva (gracia de Knockout tras un impacto,
      // rescate) NO es una reaparición.
      const revived = claimable && prevAlive === false;
      const firstSight = prevAlive === undefined;
      if ((freshly && !this.was.get(p.id) && firstSight) || revived) {
        this.marks.set(p.id, now);
        this.anchor.delete(p.id);
      }
      // Inactividad: casi sin moverse durante IDLE_MS → mostrar ubicación.
      if (claimable && !p.downed && Number.isFinite(p.x) && Number.isFinite(p.y) && (this.phase ?? 'playing') === 'playing') {
        const a = this.anchor.get(p.id);
        if (!a || Math.hypot(p.x - a.x, p.y - a.y) > IDLE_EPS) {
          this.anchor.set(p.id, { x: p.x, y: p.y, t: now });
        } else if (now - a.t >= IDLE_MS && !this.active(p.id, now) && now - (this.idleMark.get(p.id) ?? -Infinity) >= IDLE_REPEAT_MS) {
          this.marks.set(p.id, now);
          this.idleMark.set(p.id, now);
        }
      } else {
        this.anchor.delete(p.id);
      }
      this.was.set(p.id, freshly);
      this.alive.set(p.id, !!p.alive);
      if (!claimable) this.marks.delete(p.id);
    }
    for (const id of [...this.marks.keys()]) if (!seen.has(id)) this.marks.delete(id);
    for (const id of [...this.was.keys()]) if (!seen.has(id)) this.was.delete(id);
    for (const id of [...this.alive.keys()]) if (!seen.has(id)) this.alive.delete(id);
    for (const id of [...this.anchor.keys()]) if (!seen.has(id)) this.anchor.delete(id);
    for (const id of [...this.idleMark.keys()]) if (!seen.has(id)) this.idleMark.delete(id);
    return this;
  }

  /** Progreso 1 -> 0 de la insignia, o null si no está activa. */
  progress(id, now) {
    const mark = this.marks.get(id);
    if (mark == null) return null;
    const t = (now - mark) / this.holdMs;
    return t >= 1 || t < 0 ? null : t;
  }

  active(id, now) {
    return this.progress(id, now) != null;
  }

  /** Etiqueta a pintar ('TÚ' para la propia nave, 'nP' para el resto). */
  label(id, selfId, slot) {
    return humanBadgeLabel(slot, id === selfId);
  }

  clear() {
    this.marks.clear();
    this.was.clear();
    this.alive.clear();
    this.anchor.clear();
    this.idleMark.clear();
    this.phase = null;
  }
}
