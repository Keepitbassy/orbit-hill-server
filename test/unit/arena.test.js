// Tests unitarios de arenas por sala y de la colina móvil de koth.
// Cubren: catálogo de tamaños, mundo/colina por partida (sin mutar globales),
// API antigua conservada, validación atómica de la configuración, rotación de
// la colina (solo en playing/koth), colocación (margen, toro, rocas) y el
// contrato de snapshot.

import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { Room, RoomManager } from '../../server/room.js';
import {
  ARENAS,
  WORLD,
  HILL,
  DT,
  SHIP,
  ARENA_DEFAULT,
  HILL_SECONDS_DEFAULT,
  HILL_SECONDS_OPTIONS,
} from '../../shared/constants.js';
import {
  chooseSpawn,
  spawnArea,
  countInHill,
  sanitizeArena,
  sanitizeHillSeconds,
  sanitizeArenaSettings,
  pickHillPosition,
  hillBounds,
  hillMinDistance,
  arenaWorld,
  listArenas,
} from '../../shared/rules.js';
import { spawnBullet, torusDistance, mulberry32 } from '../../shared/physics.js';

const SIZE = {
  classic: { w: 1800, h: 1200 },
  wide: { w: 2400, h: 1600 },
  large: { w: 3000, h: 2000 },
  huge: { w: 3600, h: 2400 },
};

function fakeClient(id, name = id) {
  return {
    playerId: id,
    name,
    team: null,
    roomCode: null,
    rematchVote: false,
    slot: null,
    sent: [],
    send(obj) {
      this.sent.push(obj);
    },
    sendRaw(payload) {
      this.sent.push(JSON.parse(payload));
    },
    last(type) {
      for (let i = this.sent.length - 1; i >= 0; i--) if (this.sent[i].t === type) return this.sent[i];
      return null;
    },
  };
}

function makeMatch(overrides = {}) {
  return new Match({ rng: mulberry32(7), mode: 'koth', ...overrides });
}

/** Consume la cuenta atrás hasta que la partida está en juego. */
function toPlaying(match, maxTicks = 60 * 8) {
  let ticks = 0;
  while (match.phase !== 'playing' && ticks < maxTicks) {
    match.tick(DT);
    ticks += 1;
  }
  return ticks;
}

// ─────────────────────────────────────────────────────────── catálogo de arenas

test('el catálogo de arenas expone los cuatro tamaños pedidos', () => {
  assert.deepEqual(Object.keys(ARENAS).sort(), ['classic', 'huge', 'large', 'wide']);
  for (const [name, dims] of Object.entries(SIZE)) {
    assert.equal(ARENAS[name].w, dims.w, `${name}: ancho`);
    assert.equal(ARENAS[name].h, dims.h, `${name}: alto`);
  }
  assert.equal(ARENA_DEFAULT, 'classic');
  assert.equal(WORLD.w, 1800, 'WORLD conserva el tamaño clásico');
  assert.equal(WORLD.h, 1200);
  assert.equal(Object.isFrozen(ARENAS), true, 'el catálogo no debe mutarse');
  assert.deepEqual(listArenas().map((a) => a.arena), ['classic', 'wide', 'large', 'huge']);
});

test('una partida nunca muta WORLD ni el catálogo global', () => {
  const before = { w: WORLD.w, h: WORLD.h, classic: { ...ARENAS.classic } };
  const match = makeMatch({ arena: 'huge', hillSeconds: 90 });
  match.addPlayer('a', { name: 'A', team: 'cyan' });
  match.startMatch();
  for (let i = 0; i < 120; i++) match.tick(DT);
  match.hill.x = 10; // si esto tocara el global, el test fallaría abajo
  assert.equal(WORLD.w, before.w);
  assert.equal(WORLD.h, before.h);
  assert.deepEqual({ ...ARENAS.classic }, before.classic);
  assert.equal(match.world.w, 3600);
  assert.equal(match.world.h, 2400);
});

test('cada partida tiene su propio mundo y su propia colina', () => {
  const a = makeMatch({ arena: 'classic' });
  const b = makeMatch({ arena: 'huge' });
  assert.notEqual(a.world, b.world, 'los mundos no se comparten');
  assert.notEqual(a.hill, b.hill, 'las colinas no se comparten');
  assert.notEqual(a.world, WORLD);
  assert.notEqual(a.hill, HILL);

  a.hill.x = 123;
  a.world.w = 999;
  assert.equal(b.hill.x, b.world.w / 2, 'la otra partida conserva su colina');
  assert.equal(b.world.w, 3600, 'la otra partida conserva su mundo');
  assert.equal(HILL.x, 900, 'la colina global no cambia');
  assert.equal(WORLD.w, 1800, 'el mundo global no cambia');
  assert.equal(a.world.w, 999);
});

test('Match por defecto conserva la arena clásica y 45 s de colina', () => {
  const m = new Match();
  assert.equal(m.arena, 'classic');
  assert.deepEqual(m.world, { w: 1800, h: 1200 });
  assert.equal(m.hillSeconds, HILL_SECONDS_DEFAULT);
  assert.equal(m.hillSeconds, 45);
  assert.equal(m.hill.x, 900);
  assert.equal(m.hill.y, 600);
  assert.equal(m.hill.radius, HILL.radius);
  const hp = m.hillPayload();
  assert.equal(hp.x, 900);
  assert.equal(hp.y, 600);
  assert.equal(hp.r, HILL.radius);
  assert.equal(hp.remaining, 45, 'sin jugar, el temporizador está intacto');
  assert.ok(hp.nextX !== null && hp.nextY !== null, 'el próximo destino ya está predeterminado');
  assert.deepEqual(m.settingsPayload(), { arena: 'classic', hillSeconds: 45 });
});

test('Match acepta arena y hillSeconds, incluido 0 (colina fija)', () => {
  const m = makeMatch({ arena: 'large', hillSeconds: 0 });
  assert.equal(m.world.w, 3000);
  assert.equal(m.world.h, 2000);
  assert.equal(m.hillSeconds, 0);
  const hp = m.hillPayload();
  assert.equal(hp.remaining, 0);
  assert.equal(hp.nextX, null, 'sin rotación no hay destino predeterminado');
  assert.equal(hp.nextY, null);
  // Valores inválidos caen al valor por defecto, nunca rompen el mundo.
  const bad = makeMatch({ arena: 'ultra', hillSeconds: 12 });
  assert.equal(bad.arena, 'classic');
  assert.equal(bad.hillSeconds, 45);
});

// ─────────────────────────────────────────────────── validación estricta

test('sanitizeArena es estricto y no acepta propiedades heredadas', () => {
  assert.equal(sanitizeArena('wide'), 'wide');
  assert.equal(sanitizeArena('classic'), 'classic');
  for (const raw of ['WIDE', ' wide', 'bogus', '', '__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.equal(sanitizeArena(raw), null, `${raw} no es una arena válida`);
  }
  for (const raw of [null, undefined, 4, {}, [], true, Symbol.iterator]) {
    assert.equal(sanitizeArena(raw), null);
  }
  // Aunque alguien envenene el prototipo de Object, el catálogo no se toca.
  const proto = Object.getPrototypeOf({});
  assert.equal(Object.hasOwn(proto, 'wide'), false);
});

test('un arena envenenada no puede cambiar el mundo de la partida', () => {
  for (const raw of ['__proto__', 'constructor', 'world', 'wide ']) {
    const m = makeMatch({ arena: raw });
    assert.equal(m.arena, 'classic');
    assert.deepEqual(m.world, { w: 1800, h: 1200 }, `${raw} no debe reventar el mundo`);
    assert.equal(m.world.w * m.world.h, 1800 * 1200);
  }
});

test('sanitizeHillSeconds solo admite 0, 30, 45, 60 y 90', () => {
  assert.deepEqual([...HILL_SECONDS_OPTIONS], [0, 30, 45, 60, 90]);
  for (const ok of HILL_SECONDS_OPTIONS) assert.equal(sanitizeHillSeconds(ok), ok);
  for (const bad of [1, 7, 29, 44, 46, 100, -30, 45.5, '45', '0', null, undefined, NaN, Infinity, {}, [], true]) {
    assert.equal(sanitizeHillSeconds(bad), null, `${String(bad)} no es válido`);
  }
});

test('sanitizeArenaSettings valida de forma atómica (null no es "ausente")', () => {
  assert.deepEqual(sanitizeArenaSettings({ arena: 'wide', hillSeconds: 45 }), {
    ok: true,
    arena: 'wide',
    hillSeconds: 45,
  });
  assert.deepEqual(sanitizeArenaSettings({ arena: 'huge' }), { ok: true, arena: 'huge', hillSeconds: undefined });
  assert.deepEqual(sanitizeArenaSettings({ hillSeconds: 0 }), { ok: true, arena: undefined, hillSeconds: 0 });

  // Un solo campo inválido invalida TODO el mensaje: no se aplica el válido.
  assert.equal(sanitizeArenaSettings({ arena: null, hillSeconds: 30 }).ok, false);
  assert.equal(sanitizeArenaSettings({ arena: null, hillSeconds: 30 }).reason, 'arena_invalida');
  assert.equal(sanitizeArenaSettings({ arena: '__proto__', hillSeconds: 30 }).reason, 'arena_invalida');
  assert.equal(sanitizeArenaSettings({ arena: 'wide', hillSeconds: null }).reason, 'hill_seconds_invalido');
  assert.equal(sanitizeArenaSettings({ arena: 'wide', hillSeconds: 7 }).reason, 'hill_seconds_invalido');
  assert.equal(sanitizeArenaSettings({ arena: 'wide', hillSeconds: '45' }).reason, 'hill_seconds_invalido');

  assert.equal(sanitizeArenaSettings({}).reason, 'sin_cambios');
  assert.equal(sanitizeArenaSettings(null).reason, 'settings_invalidos');
  assert.equal(sanitizeArenaSettings('wide').reason, 'settings_invalidos');
  assert.equal(sanitizeArenaSettings([]).reason, 'settings_invalidos');
  // Solo se leen claves propias: nada heredado.
  assert.equal(sanitizeArenaSettings(Object.create({ arena: 'wide' })).reason, 'sin_cambios');
});

test('un mensaje inválido no cambia la configuración de la sala', () => {
  const room = new Room('CFG1', { rng: mulberry32(3), mode: 'koth' });
  const host = fakeClient('h1');
  room.addClient(host, { name: 'Host', team: 'cyan' });

  for (const msg of [
    { t: 'settings', arena: 'wide', hillSeconds: 7 },
    { t: 'settings', arena: null, hillSeconds: 30 },
    { t: 'settings', arena: 'wide', hillSeconds: null },
    { t: 'settings' },
  ]) {
    const res = room.setSettings(host, msg);
    assert.equal(res.ok, false, `${JSON.stringify(msg)} debe rechazarse`);
    assert.equal(room.arena, 'classic', 'la arena no cambia tras un rechazo');
    assert.equal(room.hillSeconds, 45, 'los segundos no cambian tras un rechazo');
    assert.deepEqual(room.worldPayload(), { w: 1800, h: 1200 });
  }

  const accept = room.setSettings(host, { t: 'settings', arena: 'wide', hillSeconds: 30 });
  assert.equal(accept.ok, true);
  assert.equal(room.arena, 'wide');
  assert.equal(room.hillSeconds, 30);
  assert.deepEqual(room.worldPayload(), { w: 2400, h: 1600 });
  assert.deepEqual(room.settingsPayload(), { arena: 'wide', hillSeconds: 30 });
});

// ─────────────────────────────────────────── spawns, balas y colina opcionales

test('chooseSpawn respeta el mundo de cada partida y conserva la API antigua', () => {
  for (const [name, dims] of Object.entries(SIZE)) {
    const world = arenaWorld(name);
    assert.deepEqual(world, dims, `${name}: arenaWorld`);
    const rng = mulberry32(11);
    for (let i = 0; i < 200; i++) {
      const spawn = chooseSpawn('cyan', rng, 'koth', world);
      assert.ok(spawn.x >= 0 && spawn.x < dims.w, `${name}: x en rango`);
      assert.ok(spawn.y >= 0 && spawn.y < dims.h, `${name}: y en rango`);
      assert.ok(spawn.x < dims.w / 2, `${name}: cyan aparece en su mitad`);
      const enemy = chooseSpawn('coral', rng, 'koth', world);
      assert.ok(enemy.x > dims.w / 2, `${name}: coral aparece en su mitad`);
    }
    const area = spawnArea('cyan', world);
    assert.equal(area.x, world.w * 0.16);
    assert.equal(area.y, world.h * 0.5);
  }
  // API antigua (sin mundo): sigue usando la arena clásica.
  const rng = mulberry32(5);
  for (let i = 0; i < 50; i++) {
    const old = chooseSpawn('coral', rng);
    assert.ok(old.x > 900 && old.x < 1800, 'sin mundo se usa el clásico');
    assert.ok(old.y >= 0 && old.y < 1200);
  }
  // ffa reparte por toda la arena elegida.
  const wide = arenaWorld('wide');
  let maxX = 0;
  for (let i = 0; i < 400; i++) maxX = Math.max(maxX, chooseSpawn('f0', rng, 'ffa', wide).x);
  assert.ok(maxX > wide.w * 0.8, 'en ffa se puede aparecer al otro lado de la arena');
});

test('spawnBullet usa el mundo de la partida (y el clásico sin argumento)', () => {
  const wide = arenaWorld('wide');
  const ship = { id: 'p1', team: 'cyan', x: wide.w - 2, y: wide.h / 2, vx: 0, vy: 0, angle: 0 };
  const b = spawnBullet(ship, 1, 0, wide);
  assert.ok(b.x >= 0 && b.x < 20, `la bala envuelve en 2400 (x=${b.x})`);
  assert.equal(b.y, wide.h / 2);

  const classic = spawnBullet(ship, 2, 0);
  assert.equal(classic.owner, 'p1');
  assert.equal(classic.team, 'cyan');
  assert.ok(classic.x >= 0 && classic.x < WORLD.w);
});

test('countInHill acepta la colina de la partida sin romper la API antigua', () => {
  const players = [
    { id: 'a', team: 'cyan', alive: true, x: HILL.x, y: HILL.y },
    { id: 'b', team: 'coral', alive: true, x: HILL.x + 10, y: HILL.y },
    { id: 'c', team: 'cyan', alive: false, x: HILL.x, y: HILL.y },
  ];
  assert.deepEqual(countInHill(players), { cyan: 1, coral: 1 }, 'sin colina usa la global');

  const custom = { x: 2000, y: 1500, radius: 100 };
  assert.deepEqual(countInHill(players, custom), { cyan: 0, coral: 0 });
  const moved = [
    { id: 'a', team: 'cyan', alive: true, x: 2050, y: 1500 },
    { id: 'b', team: 'coral', alive: true, x: 2600, y: 1500 },
  ];
  assert.deepEqual(countInHill(moved, custom), { cyan: 1, coral: 0 });
});

// ─────────────────────────────────────────────── temporizador de la colina

test('el temporizador de la colina solo corre en playing y en koth', () => {
  const m = makeMatch({ arena: 'wide', hillSeconds: 30 });
  m.addPlayer('a', { name: 'A', team: 'cyan' });
  m.addPlayer('b', { name: 'B', team: 'coral' });

  // lobby: ni se mueve ni se consume el temporizador
  for (let i = 0; i < 60 * 45; i++) m.tick(DT);
  assert.equal(m.phase, 'lobby');
  assert.equal(m.hillMoves, 0);
  assert.equal(m.hill.x, 1200);
  assert.equal(m.hill.y, 800);
  assert.equal(m.hillPayload().remaining, 30, 'en lobby el contador no baja');

  // cuenta atrás: tampoco
  m.startMatch();
  const nextAtStart = { ...m.hillNext };
  const countdownTicks = toPlaying(m);
  assert.equal(m.phase, 'playing');
  assert.ok(countdownTicks >= 180 && countdownTicks <= 182, `la cuenta atrás dura ~3 s (${countdownTicks} ticks)`);
  assert.equal(m.hillMoves, 0);
  assert.equal(m.hill.x, 1200, 'durante la cuenta atrás la colina sigue en el centro');

  // playing: la colina se mueve al cumplirse los segundos y al destino anunciado
  let steps = 0;
  while (m.hillMoves === 0 && steps < 60 * 40) {
    m.tick(DT);
    steps += 1;
  }
  assert.equal(m.hillMoves, 1);
  assert.ok(steps >= 60 * 29 && steps <= 60 * 31, `se mueve a los ~30 s (${(steps * DT).toFixed(2)} s)`);
  assert.ok(Math.abs(m.hill.x - nextAtStart.x) < 0.01, 'aterriza en el destino predeterminado');
  assert.ok(Math.abs(m.hill.y - nextAtStart.y) < 0.01);
  assert.equal(m.hillPayload().remaining, 30, 'el contador se reinicia');
  assert.deepEqual(m.hillCounts, { cyan: 0, coral: 0 }, 'la ocupación se reinicia al mover');
  assert.equal(m.hillStatus, 'idle');
  const events = m.drainEvents().filter((e) => e.k === 'hill_move');
  assert.equal(events.length, 1);
  assert.equal(events[0].x, Math.round(m.hill.x));
  assert.equal(events[0].y, Math.round(m.hill.y));

  // ended: el reloj se congela
  const frozen = { ...m.hillNext };
  m.endMatch('cyan', 'meta');
  for (let i = 0; i < 60 * 60; i++) m.tick(DT);
  assert.equal(m.hillMoves, 1, 'en ended no hay más movimientos');
  assert.deepEqual({ ...m.hillNext }, frozen);
});

test('sin colina en juego (tdm/ffa/arcade) no hay temporizador ni aviso', () => {
  for (const mode of ['tdm', 'ffa', 'arcade']) {
    const m = new Match({ rng: mulberry32(9), mode, arena: 'large', hillSeconds: 30 });
    m.addPlayer('a', { name: 'A', team: 'cyan' });
    if (mode !== 'arcade') m.addPlayer('b', { name: 'B', team: 'coral' });
    m.startMatch();
    for (let i = 0; i < 60 * 40; i++) m.tick(DT);
    assert.equal(m.hillMoves, 0, `${mode}: la colina no se mueve`);
    assert.equal(m.hill.x, 1500, `${mode}: centro de la arena grande`);
    const hp = m.hillPayload();
    assert.equal(hp.remaining, 0, `${mode}: sin temporizador`);
    assert.equal(hp.nextX, null, `${mode}: sin destino anunciado`);
    assert.equal(hp.nextY, null);
  }
});

test('con hillSeconds 0 la colina es fija y no hay aviso', () => {
  const m = makeMatch({ arena: 'huge', hillSeconds: 0 });
  m.addPlayer('a', { name: 'A', team: 'cyan' });
  m.addPlayer('b', { name: 'B', team: 'coral' });
  m.startMatch();
  for (let i = 0; i < 60 * 120; i++) m.tick(DT);
  assert.equal(m.phase, 'playing');
  assert.equal(m.hillMoves, 0, 'nunca se mueve');
  assert.equal(m.hill.x, 1800);
  assert.equal(m.hill.y, 1200);
  const hp = m.hillPayload();
  assert.equal(hp.remaining, 0);
  assert.equal(hp.nextX, null);
  assert.equal(hp.nextY, null);
  assert.ok(m.hillSeconds === 0);
  assert.equal(m.stepHillTimer(100), 0, 'el ancla del temporizador no dispara nada');
});

test('la nueva colina se aleja, respeta margen/toro y esquiva rocas grandes', () => {
  for (const name of Object.keys(SIZE)) {
    const world = arenaWorld(name);
    const bounds = hillBounds(world);
    const minDist = hillMinDistance(world);
    for (const rng of [mulberry32(1), mulberry32(99), () => 0.5]) {
      let prev = { x: world.w * 0.35, y: world.h * 0.65 };
      for (let i = 0; i < 60; i++) {
        const p = pickHillPosition(world, rng, prev, []);
        assert.ok(p.x >= bounds.minX - 1e-6 && p.x <= bounds.maxX + 1e-6, `${name}: margen x`);
        assert.ok(p.y >= bounds.minY - 1e-6 && p.y <= bounds.maxY + 1e-6, `${name}: margen y`);
        const d = torusDistance(p.x, p.y, prev.x, prev.y, world);
        assert.ok(d >= minDist - 1e-6, `${name}: distancia mínima (${d.toFixed(1)} < ${minDist})`);
        assert.ok(d > 0, 'nunca repite la posición anterior, ni con rng constante');
        prev = p;
      }
    }
  }
});

test('la colina esquiva asteroides grandes si hay sitio viable', () => {
  const world = arenaWorld('classic');
  const rock = { x: world.w / 2, y: world.h / 2, r: ARENAS.classic && 58 };
  const rng = mulberry32(21);
  let prev = { x: rock.x, y: rock.y };
  for (let i = 0; i < 120; i++) {
    const p = pickHillPosition(world, rng, prev, [rock]);
    const d = torusDistance(p.x, p.y, rock.x, rock.y, world);
    assert.ok(d > rock.r + HILL.radius, `no debe solaparse con la roca (${d.toFixed(1)})`);
    prev = p;
  }
  // Aunque el rng sea degenerado, la rejilla determinista encuentra hueco.
  const degenerate = pickHillPosition(world, () => 0.5, { x: rock.x, y: rock.y }, [rock]);
  assert.ok(torusDistance(degenerate.x, degenerate.y, rock.x, rock.y, world) > rock.r + HILL.radius);

  // Caso no viable: rodeamos la arena de rocas enormes → sigue devolviendo un
  // punto válido dentro de los límites (mejor esfuerzo, nunca NaN).
  const blockers = [];
  for (let i = 0; i < 12; i++) blockers.push({ x: (i % 4) * 600, y: Math.floor(i / 4) * 500, r: 420 });
  const fallback = pickHillPosition(world, mulberry32(4), { x: 900, y: 600 }, blockers);
  assert.ok(Number.isFinite(fallback.x) && Number.isFinite(fallback.y));
  const b = hillBounds(world);
  assert.ok(fallback.x >= b.minX && fallback.x <= b.maxX);
  assert.ok(fallback.y >= b.minY && fallback.y <= b.maxY);
  assert.notEqual(fallback.x, 900);
});

test('al mover la colina la puntuación solo cuenta en la posición nueva', () => {
  const m = makeMatch({ arena: 'wide', hillSeconds: 30 });
  const cyan = m.addPlayer('a', { name: 'A', team: 'cyan' });
  m.addPlayer('b', { name: 'B', team: 'coral' });
  m.startMatch();
  toPlaying(m);                                  // consumir la cuenta atrás

  // Cyan ocupa la colina VIEJA (centro) y domina durante medio segundo.
  cyan.x = m.hill.x;
  cyan.y = m.hill.y;
  cyan.vx = 0;
  cyan.vy = 0;
  for (let i = 0; i < 30; i++) m.tick(DT);
  assert.ok(m.score.cyan > 0.9, `debe puntuar en la colina actual (${m.score.cyan.toFixed(2)})`);
  assert.equal(m.hillStatus, 'cyan');

  // Forzamos el movimiento y comprobamos que el sitio viejo ya no puntúa.
  const before = m.score.cyan;
  m.hillRemaining = DT * 0.5;
  m.tick(DT);
  assert.equal(m.hillMoves, 1);
  assert.deepEqual(m.hillCounts, { cyan: 0, coral: 0 }, 'la ocupación se reinicia al mover');
  for (let i = 0; i < 60; i++) m.tick(DT);       // 1 s en el sitio viejo
  assert.equal(m.score.cyan, before, 'no se otorgan puntos en la colina anterior');
  assert.equal(m.hillStatus, 'idle');

  // Ahora el jugador entra en la colina nueva y sí puntúa.
  cyan.x = m.hill.x;
  cyan.y = m.hill.y;
  cyan.vx = 0;
  cyan.vy = 0;
  const scoreBefore = m.score.cyan;
  for (let i = 0; i < 60; i++) m.tick(DT);
  const gained = m.score.cyan - scoreBefore;
  assert.ok(gained > 1.7 && gained < 2.3, `1 s dentro ≈ 2 puntos (${gained.toFixed(2)})`);
  assert.equal(m.hillStatus, 'cyan');
});

// ─────────────────────────────────────────────── configuración y snapshot

test('applySettings cambia arena/segundos y rechaza valores inválidos sin mutar', () => {
  const m = makeMatch({ arena: 'classic', hillSeconds: 45 });
  assert.equal(m.applySettings({ arena: 'huge', hillSeconds: 60 }), true);
  assert.equal(m.arena, 'huge');
  assert.deepEqual(m.world, { w: 3600, h: 2400 });
  assert.equal(m.hillSeconds, 60);
  assert.equal(m.hill.x, 1800, 'la colina vuelve al centro de la arena nueva');
  assert.equal(m.hill.y, 1200);
  assert.equal(m.hillPayload().remaining, 60);
  assert.equal(m.hillMoves, 0);

  assert.equal(m.applySettings({ arena: 'bogus' }), false);
  assert.equal(m.applySettings({ hillSeconds: 7 }), false);
  assert.equal(m.applySettings({ arena: '__proto__' }), false);
  assert.equal(m.arena, 'huge', 'sigue igual tras los rechazos');
  assert.equal(m.hillSeconds, 60);
  assert.equal(m.applySettings({}), false, 'sin datos no hay cambio');
  assert.equal(m.applySettings(), false);
});

test('el snapshot incluye siempre world, settings y hill coherentes', () => {
  const koth = makeMatch({ arena: 'large', hillSeconds: 90 });
  koth.addPlayer('a', { name: 'A', team: 'cyan' });
  const snap = koth.snapshot();
  assert.deepEqual(snap.world, { w: 3000, h: 2000 });
  assert.deepEqual(snap.settings, { arena: 'large', hillSeconds: 90 });
  assert.deepEqual(
    Object.keys(snap.hill).sort(),
    ['nextX', 'nextY', 'r', 'remaining', 'x', 'y'],
    'la colina viaja con el contrato completo',
  );
  assert.equal(snap.hill.r, HILL.radius);
  assert.equal(snap.hill.remaining, 90);
  assert.ok(snap.hill.nextX !== null && snap.hill.nextY !== null);

  const tdm = new Match({ rng: mulberry32(2), mode: 'tdm', arena: 'wide' });
  tdm.addPlayer('a', { name: 'A', team: 'cyan' });
  const tdmSnap = tdm.snapshot();
  assert.deepEqual(tdmSnap.world, { w: 2400, h: 1600 });
  assert.deepEqual(tdmSnap.settings, { arena: 'wide', hillSeconds: 45 });
  assert.equal(tdmSnap.hill.remaining, 0, 'sin colina en juego no hay temporizador');
  assert.equal(tdmSnap.hill.nextX, null);
});

test('rematch conserva la configuración y reinicia colina y temporizadores', () => {
  const m = makeMatch({ arena: 'wide', hillSeconds: 30 });
  m.addPlayer('a', { name: 'A', team: 'cyan' });
  m.addPlayer('b', { name: 'B', team: 'coral' });
  m.startMatch();
  toPlaying(m);
  m.hillRemaining = DT * 0.5;
  m.tick(DT);
  assert.equal(m.hillMoves, 1, 'se movió en la primera partida');
  assert.notEqual(m.hill.x, 1200);

  // Segunda partida (revancha): misma arena y mismos segundos, colina al centro.
  m.endMatch('cyan', 'meta');
  m.startMatch();
  assert.equal(m.arena, 'wide');
  assert.equal(m.hillSeconds, 30);
  assert.deepEqual(m.world, { w: 2400, h: 1600 });
  assert.equal(m.hill.x, 1200);
  assert.equal(m.hill.y, 800);
  assert.equal(m.hillMoves, 0);
  assert.equal(m.hillPayload().remaining, 30);
  assert.equal(m.hillPayload().nextX !== null, true);
});

// ────────────────────────────────────────────────────────── salas (Room)

test('createRoom acepta settings opcional y conserva la API antigua', () => {
  const manager = new RoomManager({ codeGen: (() => { let i = 0; return () => `RM${(i++).toString(36).toUpperCase().padStart(2, '0')}`; })() });
  const plain = manager.createRoom();
  assert.equal(plain.arena, 'classic');
  assert.equal(plain.hillSeconds, 45);
  const legacy = manager.createRoom('koth');
  assert.equal(legacy.arena, 'classic');
  const custom = manager.createRoom('koth', { arena: 'wide', hillSeconds: 30 });
  assert.equal(custom.arena, 'wide');
  assert.equal(custom.hillSeconds, 30);
  assert.deepEqual(custom.worldPayload(), { w: 2400, h: 1600 });
});

test('el roster lleva settings/world/hill a invitados y tras cambiar el host', () => {
  const room = new Room('ROS1', { rng: mulberry32(6), mode: 'koth', settings: { arena: 'wide', hillSeconds: 30 } });
  const host = fakeClient('h1');
  room.addClient(host, { name: 'Host', team: 'cyan' });
  let roster = fakeClient('h1').last('roster');
  roster = room.rosterPayload();
  assert.deepEqual(roster.settings, { arena: 'wide', hillSeconds: 30 });
  assert.deepEqual(roster.world, { w: 2400, h: 1600 });
  assert.equal(roster.hill.r, HILL.radius);
  assert.equal(roster.hill.remaining, 30);

  // Cambio del anfitrión: se difunde a todos.
  const guest = fakeClient('g1');
  guest.sent.length = 0;
  room.addClient(guest, { name: 'Guest' });
  const res = room.setSettings(host, { t: 'settings', arena: 'huge', hillSeconds: 0 });
  assert.equal(res.ok, true);
  const guestRoster = guest.last('roster');
  assert.deepEqual(guestRoster.settings, { arena: 'huge', hillSeconds: 0 });
  assert.deepEqual(guestRoster.world, { w: 3600, h: 2400 });
  assert.equal(guestRoster.hill.nextX, null);

  // Un invitado no manda: solo el anfitrión.
  const denied = room.setSettings(guest, { t: 'settings', arena: 'classic', hillSeconds: 45 });
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, 'no_eres_host');
  assert.equal(room.arena, 'huge');

  // Tras transferir el host, el nuevo anfitrión puede configurar.
  room.removeClient('h1');
  assert.equal(room.hostId, 'g1');
  const transferRoster = guest.last('roster');
  assert.deepEqual(transferRoster.settings, { arena: 'huge', hillSeconds: 0 });
  assert.equal(room.setSettings(guest, { t: 'settings', arena: 'classic', hillSeconds: 45 }).ok, true);
  assert.equal(room.arena, 'classic');
});

test('la configuración no se puede cambiar en plena partida', () => {
  const room = new Room('CFG2', { rng: mulberry32(8), mode: 'koth' });
  const host = fakeClient('h1');
  room.addClient(host, { name: 'Host', team: 'cyan' });
  room.startMatch();
  const res = room.setSettings(host, { t: 'settings', arena: 'wide', hillSeconds: 30 });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'en_partida');
  assert.equal(room.arena, 'classic');
  assert.equal(room.hillSeconds, 45);
  // Al terminar la partida vuelve a estar permitido.
  room.match.endMatch('cyan', 'meta');
  assert.equal(room.setSettings(host, { t: 'settings', arena: 'wide', hillSeconds: 30 }).ok, true);
  assert.equal(room.arena, 'wide');
});

test('dos salas con arenas distintas no comparten ni mundo ni colina', () => {
  const manager = new RoomManager({ codeGen: (() => { let i = 0; return () => `ISO${i++}`; })() });
  const roomA = manager.createRoom('koth', { arena: 'huge', hillSeconds: 0 });
  const roomB = manager.createRoom('koth');
  assert.equal(roomA.match.world.h, 2400);
  assert.equal(roomB.match.world.h, 1200);
  assert.notEqual(roomA.match.world, roomB.match.world);
  assert.notEqual(roomA.match.hill, roomB.match.hill);

  const a = fakeClient('a');
  const b = fakeClient('b');
  roomA.addClient(a, { name: 'A', team: 'cyan' });
  roomB.addClient(b, { name: 'B', team: 'cyan' });

  roomA.match.setHill(100, 100);
  for (let i = 0; i < 300; i++) roomA.tick(DT);
  assert.equal(roomB.match.hill.x, 900, 'la otra sala conserva su colina clásica');
  assert.equal(roomB.match.hill.y, 600);
  assert.deepEqual(roomB.match.world, { w: 1800, h: 1200 });
  assert.equal(roomA.match.list().length, 8, 'la sala A completa con bots hasta 4v4');
  assert.equal(roomA.match.getPlayer('b'), null, 'los jugadores no se filtran entre salas');
  assert.equal(roomB.match.getPlayer('a'), null, 'los jugadores no se filtran entre salas');
  const botA = roomA.match.list().find((p) => p.bot);
  botA.hp = 1;
  assert.equal(roomB.match.list().find((p) => p.bot).hp, SHIP.maxHp, 'los bots son objetos distintos');
});

test('las naves de cada sala se envuelven en su propio mundo', () => {
  const wide = makeMatch({ arena: 'wide', hillSeconds: 0 });
  const player = wide.addPlayer('a', { name: 'A', team: 'cyan' });
  wide.startMatch();
  player.x = 2395;
  player.y = 1595;
  player.vx = 600;
  player.vy = 600;
  player.input = { seq: 1, rot: 0, thrust: true, brake: false, fire: false, boost: false };
  for (let i = 0; i < 10; i++) wide.tick(DT);
  assert.ok(player.x >= 0 && player.x < 2400, `x envuelta (${player.x})`);
  assert.ok(player.y >= 0 && player.y < 1600, `y envuelta (${player.y})`);

  const classic = makeMatch({ arena: 'classic', hillSeconds: 0 });
  const p2 = classic.addPlayer('b', { name: 'B', team: 'cyan' });
  classic.startMatch();
  p2.x = 1795;
  p2.y = 1195;
  p2.vx = 600;
  p2.vy = 600;
  p2.input = { seq: 1, rot: 0, thrust: true, brake: false, fire: false, boost: false };
  for (let i = 0; i < 10; i++) classic.tick(DT);
  assert.ok(p2.x >= 0 && p2.x < 1800, `x envuelta clásica (${p2.x})`);
  assert.ok(p2.y >= 0 && p2.y < 1200, `y envuelta clásica (${p2.y})`);
  assert.ok(p2.x < p2.y + 1800);
  assert.ok(SHIP.radius > 0);
});
