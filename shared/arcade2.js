// Orbit Hill — Arcade 2.0 (cooperativo): datos compartidos por servidor,
// cliente y tests. Módulo PURO: sin estado ni dependencias del servidor.
//
// Estructura: 3 sectores × 5 oleadas de ENEMIGOS (las rocas son decorado y
// cobertura: no cuentan para limpiar la oleada). La oleada 5 de cada sector es un jefe.
// Tras el jefe final la sala puede seguir en modo infinito (opción del
// anfitrión). Enemigos y jefes escalan con el número de pilotos.

export const ARCADE2 = Object.freeze({
  sectors: 3,
  wavesPerSector: 5,
  totalWaves: 15,
  intermission: 9,          // segundos para elegir mejora (o hasta que todos elijan)
  minIntermission: 2,
  upgradeWaves: Object.freeze([2, 4]),  // dentro del sector (más tras cada jefe)
  spawnEvery: 0.5,          // ritmo de entrada de enemigos de la cola
  maxAliveBase: 9,
  maxAlivePerPlayer: 2,
  bossLifeBonus: 2,         // reapariciones extra al vencer a un jefe
  comboWindow: 2.6,
  comboStep: 5,             // bajas por nivel de combo
  comboMax: 5,
  enemyDropChance: 0.16,
  shotSpeed: 420,
  scalePerPlayer: 0.35,     // +35 % de enemigos por piloto extra
  bossHpPerPlayer: 0.5,     // +50 % de vida de jefe por piloto extra
});

/** Enemigos: radio, vida, velocidad, puntos y daño de contacto. */
export const ENEMIES = Object.freeze({
  drone: Object.freeze({ label: 'Dron', r: 10, hp: 20, speed: 250, score: 15, contact: 18, color: '#ff6b5e', cost: 1 }),
  gunship: Object.freeze({ label: 'Cañonera', r: 18, hp: 70, speed: 140, score: 40, contact: 20, color: '#ffb347', cost: 3,
    range: 340, burst: 3, burstGap: 0.16, reload: 2.2, shotDamage: 10 }),
  kamikaze: Object.freeze({ label: 'Kamikaze', r: 13, hp: 30, speed: 120, score: 30, contact: 0, color: '#ff4f7a', cost: 2,
    trigger: 270, windup: 0.6, dash: 640, blastRadius: 90, blastDamage: 34 }),
  minelayer: Object.freeze({ label: 'Minador', r: 20, hp: 90, speed: 90, score: 45, contact: 22, color: '#c38cff', cost: 3,
    every: 2.5, mineArm: 0.8, mineTrigger: 55, mineRadius: 80, mineDamage: 30, mineLife: 12 }),
  carrier: Object.freeze({ label: 'Escudero', r: 22, hp: 120, speed: 80, score: 60, contact: 22, color: '#7fd8ff', cost: 4,
    aura: 170 }),
  splitter: Object.freeze({ label: 'Divisor', r: 16, hp: 50, speed: 175, score: 35, contact: 20, color: '#9dff6a', cost: 2,
    children: 3 }),
  // v0.8: enemigos nuevos (las rocas ya no cuentan: la oleada son ellos).
  swarm: Object.freeze({ label: 'Enjambre', r: 7, hp: 12, speed: 300, score: 8, contact: 10, color: '#ffe066', cost: 2,
    group: 5 }),
  lancer: Object.freeze({ label: 'Lancero', r: 14, hp: 45, speed: 150, score: 45, contact: 15, color: '#5ff3ff', cost: 3,
    range: 560, aim: 1.0, reload: 3.2, shotSpeed: 950, shotDamage: 28 }),
  blinker: Object.freeze({ label: 'Saltador', r: 15, hp: 55, speed: 110, score: 50, contact: 18, color: '#b48cff', cost: 3,
    every: 3.4, warn: 0.6, near: 230, shots: 3, spread: 0.32, shotDamage: 12 }),
});

export const ENEMY_TYPES = Object.freeze(Object.keys(ENEMIES));

/** Jefes con fases. `hp` es la vida base para un piloto. */
export const BOSSES = Object.freeze({
  colossus: Object.freeze({
    label: 'Coloso de Roca', sector: 1, r: 92, color: '#ffb072',
    weakPoints: 3, weakHp: 420, weakR: 18, speed: 55,
    fragmentsEvery: 3, fragments: 4, chargeEvery: 5, chargeSpeed: 520, contact: 40,
  }),
  mothership: Object.freeze({
    label: 'Nave Nodriza', sector: 2, r: 72, color: '#7fd8ff',
    hp: 1700, turrets: 4, turretHp: 160, turretR: 14, turretReload: 1.6, turretDamage: 10,
    launchEvery: 4, laserLength: 900, laserSpin: 0.85, laserDps: 45, laserWarn: 1.2, contact: 35,
  }),
  twins: Object.freeze({
    label: 'Núcleo Gemelo', sector: 3, r: 46, color: '#ff75f4',
    hp: 900, orbit: 300, spin: 0.5, beamDps: 32, linkWindow: 3, reviveFraction: 0.5,
    burstEvery: 2.5, burstCount: 12, spiralEvery: 0.18, contact: 30,
  }),
});

export const BOSS_ORDER = Object.freeze(['colossus', 'mothership', 'twins']);

/** Mejoras permanentes de la partida (por piloto, hasta 3 niveles). */
export const UPGRADES = Object.freeze({
  dmg: Object.freeze({ label: 'Calibre', desc: '+20 % de daño a enemigos', icon: '✹', max: 3 }),
  rate: Object.freeze({ label: 'Cadencia', desc: '−15 % de espera entre disparos', icon: '⚡', max: 3 }),
  armor: Object.freeze({ label: 'Blindaje', desc: '−15 % de daño recibido', icon: '⛨', max: 3 }),
  speed: Object.freeze({ label: 'Motores', desc: '+10 % de empuje y velocidad', icon: '»', max: 3 }),
  blade: Object.freeze({ label: 'Cuchilla fija', desc: '+1 cuchilla orbital permanente', icon: '✲', max: 3 }),
  magnet: Object.freeze({ label: 'Imán', desc: 'Recoges cápsulas desde más lejos', icon: '◉', max: 3 }),
});

export const UPGRADE_TYPES = Object.freeze(Object.keys(UPGRADES));

/** Cápsulas que no tienen sentido sin PvP (o que son trampas). */
export const ARCADE_EXCLUDED = Object.freeze(['jam', 'volatile', 'potato']);

/** Número de oleada → { sector, index (1..5), boss }. Infinito sigue el ciclo. */
export function waveInfo(n) {
  const wave = Math.max(1, Math.floor(n));
  const sector = Math.ceil(wave / ARCADE2.wavesPerSector);
  const index = ((wave - 1) % ARCADE2.wavesPerSector) + 1;
  const isBoss = index === ARCADE2.wavesPerSector;
  const boss = isBoss ? BOSS_ORDER[(sector - 1) % BOSS_ORDER.length] : null;
  return { wave, sector, index, boss, endless: wave > ARCADE2.totalWaves };
}

/** Tipos de enemigo disponibles en una oleada. */
export function unlockedEnemies(n) {
  const list = ['drone'];
  if (n >= 2) list.push('gunship', 'swarm');
  if (n >= 3) list.push('kamikaze');
  if (n >= 4) list.push('lancer');
  if (n >= 6) list.push('minelayer');
  if (n >= 7) list.push('splitter');
  if (n >= 8) list.push('blinker');
  if (n >= 11) list.push('carrier');
  return list;
}

/** Rocas de decoración/cobertura en arcade: no hace falta destruirlas. */
export const ARCADE_ROCKS = 5;

/** Presupuesto de enemigos (en "coste") de una oleada normal. */
export function waveBudget(n, players = 1) {
  const scale = 1 + ARCADE2.scalePerPlayer * Math.max(0, players - 1);
  return Math.round((6 + n * 2.1) * scale);
}

/**
 * Composición determinista (con el rng de la partida) de una oleada normal:
 * lista de tipos de enemigo que entrarán por la cola.
 */
export function composeWave(n, players, rng) {
  const types = unlockedEnemies(n);
  let budget = waveBudget(n, players);
  const out = [];
  let guard = 0;
  while (budget > 0 && guard++ < 200) {
    const type = types[Math.floor(rng() * types.length)];
    const cost = ENEMIES[type].cost;
    if (cost > budget && budget >= 1) { out.push('drone'); budget -= 1; continue; }
    out.push(type);
    budget -= cost;
  }
  return out;
}

/** ¿Toca elegir mejora al terminar esta oleada? */
export function upgradeAfter(n) {
  const { index, boss } = waveInfo(n);
  return !!boss || ARCADE2.upgradeWaves.includes(index);
}

/** Tres opciones de mejora no completas (deterministas con el rng). */
export function rollUpgrades(levels = {}, rng = Math.random) {
  const open = UPGRADE_TYPES.filter((t) => (levels[t] ?? 0) < UPGRADES[t].max);
  const pool = open.length ? [...open] : [...UPGRADE_TYPES];
  const out = [];
  while (out.length < 3 && pool.length) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
  return out;
}

/** Multiplicador de combo según bajas encadenadas. */
export function comboLevel(chain) {
  return Math.min(ARCADE2.comboMax, 1 + Math.floor(Math.max(0, chain) / ARCADE2.comboStep));
}
