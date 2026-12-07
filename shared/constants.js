// Orbit Hill - constantes compartidas entre servidor autoritativo y cliente.
// Este módulo es la unica fuente de verdad de las reglas de juego.

import { MAYHEM, MAYHEM_TYPES, MAYHEM_WEIGHTS, MAYHEM_HAZARDS, MAYHEM_INFO } from './mayhem.js';

export const TICK_RATE = 60;               // ticks de simulacion por segundo
export const DT = 1 / TICK_RATE;
export const SNAPSHOT_RATE = 20;           // snapshots de red por segundo
export const TICKS_PER_SNAPSHOT = TICK_RATE / SNAPSHOT_RATE;

// ───────────────────────────────────────────────────────────────────── arenas
// Cada partida lleva SU PROPIO mundo (Match.world) elegido en el lobby. El
// registro ARENAS es inmutable: es solo el catalogo de tamaños disponibles.
// WORLD sigue siendo el tamaño clasico de siempre para no romper la API
// antigua (constantes, fisica y tests historicos).
export const ARENAS = Object.freeze({
  classic: Object.freeze({ w: 1800, h: 1200, label: 'Clásica 1800×1200' }),
  wide: Object.freeze({ w: 2400, h: 1600, label: 'Amplia 2400×1600' }),
  large: Object.freeze({ w: 3000, h: 2000, label: 'Grande 3000×2000' }),
  huge: Object.freeze({ w: 3600, h: 2400, label: 'Enorme 3600×2400' }),
});

export const ARENA_DEFAULT = 'classic';
export const ARENA_NAMES = Object.freeze(Object.keys(ARENAS));
export const STOCK_OPTIONS = Object.freeze([1, 3, 5, 7]);
export const STOCKS_DEFAULT = 3;

// Escenario del prototipo Ciudadela (v0.2). Aditivo: no toca `settings` (arena
// + colina) ni los defaults históricos. `orbit` es el campo de batalla clásico
// (el que usa la API directa de Match y, por tanto, las pruebas históricas);
// `citadel` es el nuevo y el que usan las salas nuevas.
export const BATTLEFIELD_DEFAULT = 'citadel';

/** Mundo por defecto (clasico). Nunca debe mutarse: es el fallback global. */
export const WORLD = Object.freeze({ w: ARENAS.classic.w, h: ARENAS.classic.h });

export const TEAMS = ['cyan', 'coral'];

// En todos contra todos cada piloto es su propia "facción": no hay aliados ni
// fuego amigo, y el color identifica al jugador. Son equipos sintéticos que
// solo existen para pintar y ordenar la tabla; nunca forman alianzas.
export const FFA_TEAMS = ['f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7'];
// Colores por piloto (todos contra todos). El piloto 1 ya no es cian: el cian y
// el azul claro se confundían con la rejilla del fondo y con los asteroides.
export const FFA_COLORS = ['#d4ff3a', '#ff5a4e', '#ffc23d', '#3dffb0', '#b38cff', '#ff8a2a', '#ff5cd6', '#3ff2ff'];
const FFA_COLOR_MAP = Object.fromEntries(FFA_TEAMS.map((t, i) => [t, FFA_COLORS[i]]));
const FFA_LABEL_MAP = Object.fromEntries(FFA_TEAMS.map((t, i) => [t, `Piloto ${i + 1}`]));

export const TEAM_COLORS = { cyan: '#3ff2ff', coral: '#ff6b5e', ...FFA_COLOR_MAP };
export const TEAM_LABEL = { cyan: 'Cyan', coral: 'Coral', ...FFA_LABEL_MAP };

export const MAX_HUMANS_PER_ROOM = 8;
export const TEAM_SIZE = 4;                // maximo 4 jugadores por equipo

// ───────────────────────────────────────────────────────────── modos de juego
// El anfitrión elige el modo en el lobby (o entre rondas) y el servidor lo
// valida. `koth` conserva las reglas originales de rey de la colina.
export const MODES = ['koth', 'tdm', 'ffa', 'arcade', 'asteroids', 'asteroids3', 'stocks', 'chaos'];

/**
 * Categorías del selector de modos, en el orden en que se muestran: Caos
 * primero, Social en medio y Rank (competitivo por equipos) al final.
 */
export const MODE_GROUPS = Object.freeze([
  Object.freeze({ id: 'chaos', label: 'Caos', blurb: 'Armas desmedidas, cápsulas y eventos', modes: Object.freeze(['chaos']) }),
  Object.freeze({ id: 'social', label: 'Social', blurb: 'Con amigos, sin presión', modes: Object.freeze(['arcade', 'ffa', 'asteroids3', 'stocks']) }),
  Object.freeze({ id: 'rank', label: 'Rank', blurb: 'Competitivo por equipos, con táctica', modes: Object.freeze(['koth', 'tdm', 'asteroids']) }),
]);
export const MODE_DEFAULT = 'koth';

export const KILLS_TO_WIN = { tdm: 25, ffa: 15 };

export const MODE_LABEL = {
  koth: 'Rey de la colina',
  tdm: 'Combate por equipos',
  ffa: 'Todos contra todos',
  arcade: 'Arcade cooperativo',
  asteroids: 'Francotiradores',
  asteroids3: 'Knockout',
  stocks: 'Stocks · último en pie',
  chaos: 'Caos orbital',
};

export const MODE_OBJECTIVE = {
  koth: 'Por equipos: quédate en la colina sin rivales dentro y llega a 100 puntos.',
  tdm: 'Por equipos, de 1 contra 1 a 4 contra 4: el primero en sumar 25 bajas gana.',
  ffa: 'Cada quien por su cuenta: el primero en conseguir 15 bajas gana.',
  arcade: 'Cooperativo de 1 a 8: sobrevivan oleadas de enemigos, venzan al jefe y elijan mejoras.',
  asteroids: 'Por equipos, solo con rifle y a ciegas: cada tiro sale al instante hacia donde apunta tu nave y elimina. 3 vidas. En la niebla no te ven (disparar te delata).',
  asteroids3: 'Por equipos: cada impacto te lanza más lejos; 3 impactos te quitan una vida. 3 vidas.',
  stocks: 'Cada quien por su cuenta con vidas limitadas: gana el último en pie.',
  chaos: 'Para divertirse: armas locas, cápsulas y explosiones. El primero en llegar a 30 bajas gana.',
};

// `bots:false` en arcade: nunca se añaden bots en cooperativo.
// `botsFill` indica cómo se completa la sala (por equipos 4v4 o por jugadores).
export const MODE_RULES = {
  koth: { teamBased: true, bots: true, botsFill: 'teams', pvp: true, timeLimit: 360, target: 100, usesHill: true },
  tdm: { teamBased: true, bots: true, botsFill: 'teams', pvp: true, timeLimit: 360, target: 25, usesHill: false },
  ffa: { teamBased: false, bots: true, botsFill: 'players', pvp: true, timeLimit: 360, target: 15, usesHill: false },
  arcade: { teamBased: false, bots: false, botsFill: 'none', pvp: false, timeLimit: null, target: null, usesHill: false },
  asteroids: { teamBased: true, bots: true, botsFill: 'teams', pvp: true, timeLimit: 360, target: null, usesHill: false },
  asteroids3: { teamBased: true, bots: true, botsFill: 'teams', pvp: true, timeLimit: 360, target: null, usesHill: false },
  stocks: { teamBased: false, bots: true, botsFill: 'players', pvp: true, timeLimit: 360, target: null, usesHill: false },
  chaos: { teamBased: false, bots: true, botsFill: 'players', pvp: true, timeLimit: 360, target: 30, usesHill: false },
};

/**
 * Francotiradores (modo `asteroids`): el rifle como única arma, sin munición y
 * a ciegas: sin mira ni apuntado, cada tiro es instantáneo hasta la distancia
 * máxima (`SNIPER_SIGHT.hip`) y elimina. El sniper de pad de los modos
 * tácticos conserva la mira que avanza.
 */
export const SNIPER_DUEL = Object.freeze({
  lives: 3,
  radius: 4,
  push: 300,
  sight: 1500,        // largo de la mira láser (solo mientras apunta)
});

/**
 * Knockout (modo `asteroids3`): 3 puntos de vida y golpes que LANZAN la nave.
 * El empujón rompe el tope de velocidad normal (`knockSpeed`) y crece con cada
 * punto perdido: el segundo golpe te manda más lejos que el primero.
 */
export const KNOCKOUT = Object.freeze({
  hits: 3,
  lives: 3,           // 3 vidas de 3 puntos: sin vidas, fuera
  push: 1080,         // primer golpe: sale volando (tope normal 560)
  pushGrowth: 0.4,    // +40 % por cada punto ya perdido
  maxFling: 1800,
  grace: 1.1,         // invulnerable tras cada impacto (parpadeo)
  cooldown: 0.5,      // cadencia pausada: cada impacto pesa
  maxLive: 3,
});

export const SHIP = {
  radius: 13,
  thrust: 620,        // aceleracion normal px/s^2
  boostThrust: 1180,  // aceleracion con boost
  turnSpeed: 4.4,     // rad/s
  maxSpeed: 560,
  boostMaxSpeed: 860,
  damping: 0.9,       // friccion exponencial por segundo
  boostDuration: 1.5,
  boostCooldown: 5.0,
  maxHp: 100,
};

export const BULLET = {
  radius: 3.5,
  speed: 1000,         // v0.11: más rápidas al desplazarse (antes 760)…
  life: 0.875,         // …con el mismo alcance (~875 px): solo cambia la velocidad
  damage: 25,
  cooldown: 0.26,      // cadencia maxima por nave
  maxLive: 6,          // limite de balas vivas por jugador
  maxTotal: 120,       // tope global de balas vivas (acota el snapshot)
  inherited: 0.35,     // fraccion de la velocidad heredada de la nave
};

// Powerups autoritativos: caen de asteroides destruidos POR DISPAROS, no al
// aparecer. El cliente solo los ve; nunca los crea ni los recoge por su cuenta.
export const POWERUP = {
  dropChance: 0.25,    // probabilidad por asteroide destruido a tiros
  maxActive: 10,       // maximo de drops vivos a la vez
  life: 18,            // caducidad en segundos
  radius: 17,          // radio de recogida por proximidad toroidal
  repair: 40,          // vida recuperada (con tope en SHIP.maxHp)
  shieldSeconds: 6,    // escudo: bloquea dano
  rapidSeconds: 8,     // disparo rapido
  rapidCooldown: 0.11, // cadencia con disparo rapido
  rapidMaxLive: 10,    // balas vivas con disparo rapido
  spreadSeconds: 8,    // triple disparo
  spreadCount: 3,      // balas por disparo
  spreadAngle: 0.2,    // separacion angular entre balas
  spreadMaxLive: 12,   // balas vivas con triple disparo
  warnSeconds: 4,      // aviso visual de caducidad inminente
  // Caos Orbital: el mapa mantiene objetos en circulación aun cuando nadie
  // esté rompiendo rocas. Los valores viven aquí para que servidor y HUD
  // hablen del mismo catálogo.
  chaosMaxActive: 38,
  chaosDropChance: 0.82,
  chaosAmbientEvery: 2.6,
  chaosAmbientBatch: 3,
  chaosRespawnSeconds: 0.8,
  chaosProtectSeconds: 1.2,
  overdriveSeconds: 7,
  overdriveFactor: 1.32,
  magnetSeconds: 9,
  magnetReach: 82,
  leechSeconds: 9,
  leechFraction: 0.28,
  barrageSeconds: 8,
  barrageCount: 5,
  barrageAngle: 0.13,
  novaSeconds: 8,
  novaRadius: 190,
  novaDamage: 74,
  novaCoverDamage: 145,
  blinkDistance: 300,
  blinkShieldSeconds: 1.6,
  jamSeconds: 4,
  volatileDamage: 42,
};

export const POWERUP_TYPES = [
  'repair', 'shield', 'rapid', 'spread',
  'laser', 'heavy', 'homing', 'mine', 'barrage', 'nova',
  'overdrive', 'magnet', 'leech', 'blink',
  // Riesgos exclusivos de Caos: se ven como objetos del mapa y se activan
  // al tocarlos, igual que una ayuda.
  'jam', 'volatile',
  // v0.4: armas nuevas de Caos (al final para no mover los índices de red).
  'ricochet', 'vortex',
  // v0.5
  'chain', 'blades', 'ram', 'decoy', 'gravity', 'potato',
  // Arcade 2.0 (cooperativas)
  'revive', 'teamshield', 'life',
  // v0.7 · Caos total (shared/mayhem.js)
  ...MAYHEM_TYPES,
];

/**
 * Caos Orbital: peso de cada cápsula en el sorteo. Lo divertido abunda; la
 * reparación y las trampas escasean. Los tipos sin peso no salen en Caos.
 */
export const CHAOS_DROP_WEIGHTS = Object.freeze({
  repair: 4, shield: 6, rapid: 8, spread: 8,
  laser: 8, heavy: 7, homing: 7, mine: 5, barrage: 8, nova: 6,
  overdrive: 6, magnet: 4, leech: 5, blink: 5,
  jam: 2, volatile: 2,
  ricochet: 8, vortex: 5,
  chain: 7, blades: 6, ram: 5, decoy: 4, gravity: 4, potato: 3,
  ...MAYHEM_WEIGHTS,
});

/** Trampas: nunca salen doradas ni durante un Pico de Energía. */
export const CHAOS_HAZARDS = Object.freeze(['jam', 'volatile', 'potato', ...MAYHEM_HAZARDS]);

/** Sorteo ponderado determinista (usa el rng de la partida). */
export function pickChaosPowerup(rng, { noHazards = false } = {}) {
  const entries = Object.entries(CHAOS_DROP_WEIGHTS).filter(([type]) => !(noHazards && CHAOS_HAZARDS.includes(type)));
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let roll = rng() * total;
  for (const [type, w] of entries) {
    roll -= w;
    if (roll < 0) return type;
  }
  return entries[entries.length - 1][0];
}

/**
 * Ritmo de Caos Orbital: cápsulas doradas, Pico de Energía, rachas y
 * recompensa. Todo vive aquí para que servidor, HUD y tests compartan valores.
 */
// Modos que admiten la mezcla «+ Caos» (armas, cápsulas, picos y eventos).
export const CHAOS_MIX_MODES = Object.freeze(['koth', 'tdm', 'ffa', 'stocks', 'asteroids', 'asteroids3']);

export const CHAOS = Object.freeze({
  goldenChance: 0.07,      // probabilidad de que una cápsula normal salga dorada
  goldenFactor: 2,         // la dorada duplica la duración del efecto
  goldenRepair: 35,        // y además repara algo de casco
  surgeEvery: 60,          // segundos de juego entre Picos de Energía
  surgeSeconds: 10,        // duración del Pico
  surgeAmbientEvery: 0.7,  // durante el Pico cae una tanda mucho más a menudo
  streakHot: 3,            // racha que hace brillar la nave
  bountyStreak: 5,         // racha que la convierte en recompensa
  bountyBonus: 1,          // bajas extra por derribar a la recompensa
  multiWindow: 3.2,        // segundos para encadenar bajas (doble, triple…)
  ricochet: Object.freeze({ seconds: 9, speed: 760, life: 1.7, damage: 20, bounces: 3, cooldown: 0.24 }),
  vortex: Object.freeze({
    seconds: 9, speed: 260, life: 1.3, cooldown: 1.1,
    duration: 2.4, pullRadius: 270, pull: 1050, coreRadius: 70,
    tick: 0.25, tickDamage: 7, collapseRadius: 125, collapseDamage: 45, maxActive: 6,
  }),
  // v0.5 · ritmo
  protectSeconds: 1.2,     // protección al aparecer (se pierde al disparar)
  spawnBuffSeconds: 3,     // cada vida empieza con un empujón aleatorio
  spawnBuffPool: Object.freeze(['rapid', 'spread', 'overdrive', 'laser', 'ricochet', 'homing']),
  finalMinute: 60,         // último minuto: el doble de cápsulas
  // v0.5 · armas
  chain: Object.freeze({ seconds: 8, speed: 900, life: 0.9, damage: 16, cooldown: 0.3, jumps: 2, range: 240, jumpDamage: 12 }),
  blades: Object.freeze({ seconds: 9, count: 3, orbit: 40, spin: 5.2, radius: 9, damage: 14, hitEvery: 0.35 }),
  ram: Object.freeze({ seconds: 6, damage: 34, knock: 520, hitEvery: 0.6 }),
  decoy: Object.freeze({ seconds: 6, count: 2, spread: 0.7 }),
  gravity: Object.freeze({ seconds: 8, speed: 480, life: 0.85, cooldown: 0.9, radius: 150, invertSeconds: 3 }),
  potato: Object.freeze({ fuse: 5, minFuse: 1.5, passEvery: 0.6, damage: 70, splashRadius: 120, splashDamage: 35 }),
});

/**
 * Perfil del cañón base según los buffs activos: qué proyectil sale, cada
 * cuánto y cuántas balas por disparo. Lo usan el servidor (autoritativo) y el
 * cliente (para que el sonido del disparo suene EXACTAMENTE cuando dispara).
 */
export function autoShotProfile(buffs = {}) {
  const on = (k) => (buffs[k] ?? 0) > 0;
  // Caos total: armas desmedidas primero, luego la ascensión (ráfaga dorada).
  const mega = ['nuke', 'cluster', 'rail', 'flame'].find(on);
  if (mega) {
    const M = MAYHEM[mega];
    const maxLive = mega === 'flame' ? M.maxLive : 8;
    return { kind: mega, cooldown: M.cooldown, maxLive, shots: 1, rapid: false, spread: false, barrage: false, special: true };
  }
  if (on('ascend') && !['vortex', 'gravity', 'chain', 'ricochet', 'mine', 'nova', 'laser', 'homing'].some(on)) {
    return { kind: 'ki', cooldown: MAYHEM.ascend.cooldown, maxLive: 24, shots: 3, rapid: true, spread: true, barrage: false, special: true };
  }
  const kind = on('vortex') ? 'vortex' : on('gravity') ? 'gravity' : on('chain') ? 'chain'
    : on('ricochet') ? 'ricochet' : on('mine') ? 'mine' : on('nova') ? 'nova'
    : on('laser') ? 'laser' : on('homing') ? 'homing' : on('heavy') ? 'heavy' : 'auto';
  const rapid = on('rapid');
  const barrage = on('barrage');
  const spread = on('spread');
  const special = !['auto', 'heavy'].includes(kind);
  const cooldown = kind === 'vortex' ? CHAOS.vortex.cooldown
    : kind === 'gravity' ? CHAOS.gravity.cooldown
    : kind === 'chain' ? (rapid ? POWERUP.rapidCooldown : CHAOS.chain.cooldown)
    : kind === 'ricochet' ? (rapid ? POWERUP.rapidCooldown : CHAOS.ricochet.cooldown)
    : on('heavy') ? 0.11 : rapid ? POWERUP.rapidCooldown : barrage ? 0.32 : special ? 0.34 : BULLET.cooldown;
  const maxLive = barrage ? POWERUP.spreadMaxLive : rapid ? POWERUP.rapidMaxLive : spread ? POWERUP.spreadMaxLive : BULLET.maxLive;
  const shots = barrage ? POWERUP.barrageCount : spread ? POWERUP.spreadCount : 1;
  return { kind, cooldown, maxLive, shots, rapid, spread, barrage, special };
}

// ───────────────────────────────────────────────────────── armas del prototipo
// Selección ABSOLUTA por input (`weapon`): el cliente dice cuál quiere y el
// servidor la valida. `auto` es el cañón de siempre (compatibilidad total);
// `plasma` es la escopeta de perdigones del laboratorio táctico.
export const WEAPONS = ['auto', 'plasma'];
// Armas ESPECIALES del prototipo: nunca son gratuitas, solo se obtienen en los
// pads de armas del mapa (ver shared/arsenal.js). Su munición es autoritativa.
export const SPECIAL_WEAPONS = ['sniper', 'boomer'];
/** Catálogo completo de `kind` de arma/proyectil que el input puede pedir. */
export const WEAPON_KINDS = [...WEAPONS, ...SPECIAL_WEAPONS];
export const WEAPON_DEFAULT = 'auto';

export const POWERUP_INFO = {
  repair: { label: 'Reparación', short: 'REP', color: '#6ef7a8', icon: '+' },
  shield: { label: 'Escudo', short: 'ESC', color: '#7fd8ff', icon: '◎' },
  rapid: { label: 'Disparo rápido', short: 'RAP', color: '#ffd166', icon: '⚡' },
  spread: { label: 'Triple disparo', short: 'TRI', color: '#ff9f43', icon: '≡' },
  laser: { label: 'Láser', short: 'LAS', color: '#ff4fd8', icon: '━' },
  heavy: { label: 'Ametralladora', short: 'HMG', color: '#f7f7f7', icon: '✹' },
  homing: { label: 'Misil guiado', short: 'HOM', color: '#7aa7ff', icon: '➤' },
  mine: { label: 'Mina de proximidad', short: 'MIN', color: '#ff6b5e', icon: '✹' },
  barrage: { label: 'Ráfaga de cinco', short: 'RAF', color: '#ffcc66', icon: '✦' },
  nova: { label: 'Cañón nova', short: 'NOVA', color: '#ff75f4', icon: '✹' },
  overdrive: { label: 'Sobremarcha', short: 'SPD', color: '#56f0d3', icon: '»' },
  magnet: { label: 'Imán de botín', short: 'MAG', color: '#c38cff', icon: '◉' },
  leech: { label: 'Drenaje vital', short: 'VMP', color: '#ff6fae', icon: '♥' },
  blink: { label: 'Motor de salto', short: 'BLINK', color: '#72f6ff', icon: '↯' },
  jam: { label: 'Pulso EMP', short: 'EMP', color: '#b9a6ff', icon: '⌁' },
  volatile: { label: 'Carga volátil', short: '¡!', color: '#ff475f', icon: '✹' },
  ricochet: { label: 'Rebotador', short: 'REB', color: '#9dff6a', icon: '⟲' },
  vortex: { label: 'Agujero negro', short: 'VTX', color: '#a070ff', icon: '◍' },
  chain: { label: 'Cadena eléctrica', short: 'ZAP', color: '#bff6ff', icon: 'ϟ' },
  blades: { label: 'Cuchillas orbitales', short: 'CUC', color: '#ff8fd0', icon: '✲' },
  ram: { label: 'Ariete', short: 'RAM', color: '#ffb347', icon: '▶' },
  decoy: { label: 'Señuelo', short: 'SEÑ', color: '#8ad8ff', icon: '◇' },
  gravity: { label: 'Granada gravitatoria', short: 'GRV', color: '#7dffcf', icon: '⇄' },
  potato: { label: 'Bomba caliente', short: 'BOM', color: '#ff5a36', icon: '●' },
  inverted: { label: 'Controles invertidos', short: 'INV', color: '#7dffcf', icon: '⇄' },
  revive: { label: 'Pulso de rescate', short: 'RES', color: '#6ef7a8', icon: '✚' },
  teamshield: { label: 'Escudo de equipo', short: 'EQP', color: '#9fe8ff', icon: '⬡' },
  life: { label: 'Reaparición extra', short: '+1UP', color: '#ffd84a', icon: '♥' },
  ...MAYHEM_INFO,
};

/** Info legible de un powerup (con respaldo seguro para la UI). */
export function powerupInfo(type) {
  return POWERUP_INFO[type] ?? { label: 'Powerup', short: '?', color: '#ffffff', icon: '?' };
}

// Modo arcade cooperativo: oleadas finitas, sin bots y sin reinicios infinitos.
export const ARCADE = {
  wavesToWin: 15,      // Arcade 2.0: 3 sectores × 5 oleadas (jefe en la 5.ª)
  sharedLives: 12,     // reserva comun de reapariciones
  waveBase: 6,         // asteroides de la oleada 1
  waveGrowth: 3,       // +3 por oleada
  waveMax: 22,         // tope de rocas por oleada
  waveDelay: 2.5,      // pausa entre oleadas
};

export const ASTEROID_SIZES = [
  { r: 58, hp: 130, damage: 46, child: 1, value: 20 },
  { r: 34, hp: 70, damage: 30, child: 2, value: 12 },
  { r: 19, hp: 36, damage: 18, child: -1, value: 6 },
];

export const ASTEROID_START_COUNT = 7;
export const ASTEROID_TARGET_COUNT = 9;
export const ASTEROID_MAX = 46;
export const ASTEROID_RESPAWN_EVERY = 7;  // segundos entre intentos de repoblado

export const HILL = {
  x: WORLD.w / 2,
  y: WORLD.h / 2,
  radius: 215,
  margin: 40,             // colchón extra entre el borde de la colina y el muro
  pointsPerSecond: 2,     // el equipo que domina suma 2 puntos/s
  moveMinDistance: 320,   // separación mínima entre colinas consecutivas
  rockClearance: 60,      // colchón para no nacer encima de una roca grande
};

// La colina de koth se mueve cada N segundos de juego efectivo. `0` la deja
// fija (comportamiento clásico); el resto son las opciones válidas del lobby.
export const HILL_SECONDS_DEFAULT = 45;
export const HILL_SECONDS_OPTIONS = Object.freeze([0, 30, 45, 60, 90]);
export const HILL_WARN_SECONDS = 5;   // aviso del próximo destino a partir de aquí

export const SCORE_TO_WIN = 100;
export const MATCH_SECONDS = 360;       // limite de tiempo por partida
// Cuenta atrás (también dura la presentación de equipos). Antes 3 s.
export const COUNTDOWN_SECONDS = 6;
export const RESPAWN_SECONDS = 3;
export const PROTECT_SECONDS = 2.5;
export const ENDED_SECONDS = 45;        // pausa final antes de rendirse la sala

export const SPAWN_AREA = {
  cyan: { x: WORLD.w * 0.16, y: WORLD.h * 0.5 },
  coral: { x: WORLD.w * 0.84, y: WORLD.h * 0.5 },
};

// Flags de estado por jugador dentro del snapshot (bitfield compacto).
export const FLAG = {
  ALIVE: 1,
  PROTECTED: 2,
  BOT: 4,
  HOST: 8,
  BOOSTING: 16,
  SHIELD: 32,
  RAPID: 64,
  SPREAD: 128,
  ELIMINATED: 256,
  REVEALED: 512,     // Nebulosa: disparó hace poco (visible en la niebla)
  PLASMA: 1024,      // Pesada: escudo de plasma frontal activo
  CHARGING: 2048,    // Francotiradora: cargando el láser
};

export const NET = {
  maxMessageBytes: 2048,     // payload maximo aceptado por el WebSocket
  maxSnapshotBytes: 16384,   // tope justificado del snapshot servidor->cliente
  maxBufferedBytes: 65536,   // backpressure: si el socket acumula mas, se descarta
  maxRoomCodeLength: 6,
  maxNameLength: 14,
  maxChatLength: 120,
  msgsPerSecond: 90,         // ritmo sostenido permitido
  msgBurst: 140,             // rafaga inicial de tokens
  strikesBeforeClose: 25,    // mensajes invalidos antes de cerrar la conexion
  inputSendHz: 30,
};

/**
 * Dificultad de los bots (la elige el anfitrión). «Fácil» es la de entrada:
 * reaccionan más lento, adelantan peor el tiro, disparan menos y con más
 * dispersión. «Normal» es el comportamiento de siempre.
 *   react  — segundos entre decisiones [min, max]
 *   lead   — cuánto anticipan el movimiento del blanco (1 = perfecto)
 *   aimErr — error máximo de apuntado con el que se animan a disparar
 *   range  — distancia máxima a la que abren fuego
 *   fire   — probabilidad de disparar en cada decisión que podrían
 *   spread — dispersión extra de cada disparo (radianes, ±)
 *   duel   — multiplicador de la dispersión en los duelos de precisión
 *   settle — segundos extra con la mira fija antes del tiro de francotirador
 */
export const BOT_SKILLS = Object.freeze({
  easy: Object.freeze({ label: 'Fácil', react: [0.14, 0.26], lead: 0.5, aimErr: 0.22, range: 560, fire: 0.75, spread: 0.08, duel: 2.2, settle: 0.5 }),
  normal: Object.freeze({ label: 'Normal', react: [0.07, 0.16], lead: 1, aimErr: 0.28, range: 620, fire: 1, spread: 0, duel: 1, settle: 0 }),
  hard: Object.freeze({ label: 'Difícil', react: [0.05, 0.1], lead: 1, aimErr: 0.3, range: 680, fire: 1, spread: 0, duel: 0.7, settle: 0 }),
});
export const BOT_SKILL_DEFAULT = 'easy';
export function sanitizeBotSkill(value) {
  return Object.hasOwn(BOT_SKILLS, value) ? value : BOT_SKILL_DEFAULT;
}

/**
 * Asistencia de puntería (cada jugador la activa o no; viene activada). Al
 * disparar, si hay un enemigo cerca de la línea del morro, el tiro se desvía
 * un poco hacia donde ESTARÁ. No apunta por ti: fuera del cono no hace nada.
 */
export const AIM_ASSIST = Object.freeze({
  cone: 0.15,        // ±8.6° alrededor del morro
  sniperCone: 0.05,  // ±2.9° con el francotirador (un tiro mata)
  range: 720,
  sniperRange: 1500,
  strength: 0.8,     // fracción del error que corrige
});

export const BOT_NAMES = [
  'Vega', 'Nyx', 'Kepler', 'Rhea', 'Orion', 'Titán', 'Lyra', 'Wren',
  'Halley', 'Sirio', 'Lyra', 'Atlas', 'Mira', 'Caronte', 'Zeta', 'Ío',
];
