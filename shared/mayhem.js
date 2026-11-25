// Orbit Hill — "Caos total" (v0.7): catálogo compartido de las cápsulas
// desmedidas. Módulo PURO, sin imports: lo usan servidor, cliente y tests.
//
// Filosofía: en Caos no hay equilibrio. Cuerpos que cambian de tamaño,
// invencibilidad, una transformación dorada y armas con explosiones enormes.
// Ideas de la rama paralela v0.4 (riel, racimo, lanzallamas, torretas,
// nanorreparación, intercambio y cepo) integradas aquí.

export const MAYHEM = Object.freeze({
  // ── Cuerpo ────────────────────────────────────────────────────────────
  mini: Object.freeze({ seconds: 9, scale: 0.5, speed: 1.3 }),
  giant: Object.freeze({ seconds: 9, scale: 2.2, damageTaken: 0.5, crush: 45, crushEvery: 0.5, bulletScale: 2.2, bulletDamage: 1.7 }),
  turbo: Object.freeze({ seconds: 8, speed: 1.9 }),
  star: Object.freeze({ seconds: 7, speed: 1.25, contact: 200, hitEvery: 0.3 }),
  ascend: Object.freeze({
    seconds: 12, scale: 1.35, speed: 1.5, contact: 70, hitEvery: 0.4,
    pulseEvery: 1.1, pulseRadius: 220, pulseDamage: 26, bulletDamage: 2.2, cooldown: 0.09,
  }),
  regen: Object.freeze({ seconds: 6, perSecond: 18 }),
  snare: Object.freeze({ seconds: 3.5, maxSpeed: 140 }),
  // ── Armas desmedidas (una a la vez, como el resto de armas de cápsula) ──
  nuke: Object.freeze({ seconds: 9, cooldown: 1.7, speed: 330, life: 1.5, radius: 440, damage: 130, coverDamage: 500, shell: 9 }),
  cluster: Object.freeze({
    seconds: 9, cooldown: 0.8, speed: 560, life: 0.6, radius: 130, damage: 40, coverDamage: 120, shell: 7,
    bomblets: 7, bombletSpeed: 340, bombletLife: 0.45, bombletRadius: 110, bombletDamage: 28,
  }),
  rail: Object.freeze({ seconds: 9, cooldown: 0.75, length: 1500, width: 16, damage: 80 }),
  flame: Object.freeze({ seconds: 7, cooldown: 0.05, speed: 470, life: 0.34, damage: 4.5, radius: 10, spread: 0.34, maxLive: 36 }),
  // ── Instantáneas ──────────────────────────────────────────────────────
  orbital: Object.freeze({ strikes: 9, warn: 1.25, radius: 180, damage: 70, near: 110, maxActive: 40 }),
  turret: Object.freeze({ count: 2, life: 12, range: 480, fireEvery: 0.42, damage: 10, speed: 800, maxActive: 12, maxPerOwner: 4 }),
});

/** Nuevos tipos de cápsula, en orden estable (se AÑADEN a POWERUP_TYPES). */
export const MAYHEM_TYPES = Object.freeze([
  'mini', 'giant', 'turbo', 'star', 'ascend', 'regen',
  'nuke', 'cluster', 'rail', 'flame', 'orbital', 'turret', 'swap', 'snare',
]);

/** Buffs con duración (orden estable: se AÑADEN a la fila `bf` del snapshot). */
export const MAYHEM_BUFFS = Object.freeze(['mini', 'giant', 'turbo', 'star', 'ascend', 'regen', 'snare', 'nuke', 'cluster', 'rail', 'flame']);
export const MAYHEM_WEAPONS = Object.freeze(['nuke', 'cluster', 'rail', 'flame']);
/** Formas del cuerpo: se excluyen entre sí (no se puede ser mini y gigante). */
export const MAYHEM_BODIES = Object.freeze(['mini', 'giant']);

export const MAYHEM_WEIGHTS = Object.freeze({
  mini: 5, giant: 5, turbo: 6, star: 3, ascend: 2, regen: 4,
  nuke: 3, cluster: 5, rail: 6, flame: 6, orbital: 3, turret: 4,
  swap: 2, snare: 2,
});
export const MAYHEM_HAZARDS = Object.freeze(['swap', 'snare']);

export const MAYHEM_INFO = Object.freeze({
  mini: { label: 'Mini nave', short: 'MINI', color: '#7df9ff', icon: '▾' },
  giant: { label: 'Gigante', short: 'GIGA', color: '#ffb347', icon: '▲' },
  turbo: { label: 'Hipervelocidad', short: 'TURBO', color: '#00ffa3', icon: '⏩' },
  star: { label: 'Invencible', short: 'INV', color: '#fff38a', icon: '★' },
  ascend: { label: 'Ascensión dorada', short: 'ASC', color: '#ffd700', icon: '✪' },
  regen: { label: 'Nanorreparación', short: 'NAN', color: '#5dffb4', icon: '✚' },
  nuke: { label: 'Cabeza nuclear', short: 'NUKE', color: '#d4ff3a', icon: '☢' },
  cluster: { label: 'Bomba de racimo', short: 'RAC', color: '#ff8c42', icon: '✺' },
  rail: { label: 'Cañón riel', short: 'RIEL', color: '#9ff0ff', icon: '⟶' },
  flame: { label: 'Lanzallamas', short: 'FLM', color: '#ff6a2a', icon: '♨' },
  orbital: { label: 'Ataque orbital', short: 'ORB', color: '#ff3d6e', icon: '⊕' },
  turret: { label: 'Torretas', short: 'TOR', color: '#ffe066', icon: '⌖' },
  swap: { label: 'Intercambio', short: 'SWP', color: '#ff9bd2', icon: '⇆' },
  snare: { label: 'Cepo', short: 'CEP', color: '#9a8cff', icon: '⌛' },
});

/** Eventos del Director de Caos (además del Pico de Energía). */
export const MAYHEM_EVENTS = Object.freeze({
  firstAt: 28,
  every: 40,
  warn: 2.5,
  types: Object.freeze(['meteors', 'loot', 'frenzy', 'bombard']),
  labels: Object.freeze({
    meteors: ['¡LLUVIA DE METEOROS!', 'Rocas enormes a toda velocidad'],
    loot: ['¡LLUVIA DE BOTÍN!', 'Cápsulas por todas partes'],
    frenzy: ['¡FRENESÍ!', 'Todos: disparo rápido y triple'],
    bombard: ['¡BOMBARDEO!', 'Mira al suelo: zonas rojas = impacto'],
  }),
  meteors: 8,
  loot: 14,
  frenzySeconds: 8,
  bombardStrikes: 16,
});

const on = (buffs, k) => (buffs?.[k] ?? 0) > 0;

/** Escala del casco (afecta al radio de impacto y al dibujo). */
export function shipScale(buffs) {
  if (on(buffs, 'giant')) return MAYHEM.giant.scale;
  if (on(buffs, 'mini')) return MAYHEM.mini.scale;
  if (on(buffs, 'ascend')) return MAYHEM.ascend.scale;
  return 1;
}

/** Multiplicador de empuje/velocidad por las cápsulas de cuerpo. */
export function mayhemSpeed(buffs) {
  let f = 1;
  if (on(buffs, 'turbo')) f *= MAYHEM.turbo.speed;
  if (on(buffs, 'mini')) f *= MAYHEM.mini.speed;
  if (on(buffs, 'star')) f *= MAYHEM.star.speed;
  if (on(buffs, 'ascend')) f *= MAYHEM.ascend.speed;
  return f;
}

/** Invulnerable (estrella o ascensión). */
export function isInvincible(buffs) {
  return on(buffs, 'star') || on(buffs, 'ascend');
}
