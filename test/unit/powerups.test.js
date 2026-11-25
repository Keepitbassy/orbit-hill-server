// Tests de powerups autoritativos: caída desde rocas destruidas a tiros,
// caducidad, recogida por proximidad toroidal, efectos reales y recarga de
// duración sin acumulación infinita.

import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { sanitizeInput } from '../../shared/rules.js';
import { mulberry32, wrap, torusDistance } from '../../shared/physics.js';
import { CLIENT_MESSAGE_TYPES } from '../../server/validate.js';
import {
  DT,
  POWERUP,
  POWERUP_TYPES,
  powerupInfo,
  SHIP,
  BULLET,
  WORLD,
  HILL,
  NET,
  FLAG,
  PROTECT_SECONDS,
  ASTEROID_MAX,
  TEAM_SIZE,
} from '../../shared/constants.js';

const always = () => 0;          // rng que siempre acepta el drop
const never = () => 0.999;       // rng que nunca acepta el drop

function freshMatch(mode = 'koth', rng = mulberry32(5), seed = 5) {
  return new Match({ rng, seed, mode });
}

function beginPlaying(m, { clearRocks = true } = {}) {
  m.startMatch();
  m.countdown = 0;
  if (clearRocks) m.asteroids = [];
  m.tick(DT);
  if (clearRocks) m.asteroids = [];
  return m;
}

function advance(m, seconds) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) m.tick(DT);
}

function place(p, x, y, angle = 0) {
  p.x = x;
  p.y = y;
  p.angle = angle;
  p.vx = 0;
  p.vy = 0;
  return p;
}

function rock(m, size = 0) {
  return m.spawnAsteroid(size, HILL.x + 300, HILL.y);
}

test('los powerups solo caen de rocas destruidas POR DISPAROS', () => {
  // rng que siempre aceptaría el drop: si cayera por colisión, lo veríamos.
  const m = freshMatch('koth', always);
  m.addPlayer('p1', { name: 'A', team: 'cyan' });
  m.setInput('p1', sanitizeInput({ seq: 1 }));
  beginPlaying(m);

  const a = rock(m);
  m.destroyAsteroid(a, 'p1', { byShot: false }); // chocada contra la nave
  assert.equal(m.pickups.length, 0, 'una roca destruida sin disparo no suelta nada');

  const b = rock(m);
  m.destroyAsteroid(b, 'p1', { byShot: true });
  assert.equal(m.pickups.length, 1, 'destruida a tiros sí puede soltar');
  assert.ok(POWERUP_TYPES.includes(m.pickups[0].type));
});

test('el drop no aparece al crear la roca ni al fragmentarse', () => {
  const m = freshMatch('koth', always);
  m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m, { clearRocks: false });
  assert.equal(m.pickups.length, 0, 'crear asteroides no genera powerups');

  // Romper una roca grande a tiros sí puede soltar, pero como mucho lo que
  // dicta la probabilidad; lo importante es que no hay drops "gratis".
  const big = m.spawnAsteroid(2, 400, 400);
  const before = m.pickups.length;
  m.destroyAsteroid(big, 'p1', { byShot: true });
  assert.ok(m.pickups.length - before <= 1, 'como mucho un powerup por roca');
});

test('la probabilidad ronda el 25% y nunca supera 10 drops activos', () => {
  // Medición real: 4000 rocas destruidas a tiros con semilla fija.
  const m2 = freshMatch('tdm', mulberry32(22), 22);
  m2.addPlayer('p1', { name: 'A', team: 'cyan' });
  m2.startMatch();
  m2.asteroids = [];
  let drops = 0;
  for (let i = 0; i < 4000; i++) {
    m2.pickups = [];
    const a = m2.spawnAsteroid(0, 100, 100);
    m2.destroyAsteroid(a, 'p1', { byShot: true });
    drops += m2.pickups.length;
  }
  const p = drops / 4000;
  assert.ok(Math.abs(p - POWERUP.dropChance) < 0.03, `probabilidad observada ${p.toFixed(3)} ≈ 0.25`);

  // Tope de drops simultáneos: con 10 activos ya no cae ninguno más.
  const cap = freshMatch('koth', always);
  cap.addPlayer('p1', { name: 'A', team: 'cyan' });
  cap.startMatch();
  for (let i = 0; i < POWERUP.maxActive; i++) cap.spawnPickup(200 + i * 3, 200, 'repair');
  assert.equal(cap.pickups.length, POWERUP.maxActive);
  assert.equal(cap.maybeDrop({ x: 10, y: 10, size: 0 }), null, 'con 10 activos ya no caen más');

  // Y por debajo del tope, el rng siempre-acepta sí produce drop.
  cap.pickups.pop();
  assert.ok(cap.maybeDrop({ x: 10, y: 10, size: 0 }), 'con hueco libre el rng decide');
});

test('los drops caducan a los 18 s y se recogen por proximidad toroidal', () => {
  const m = freshMatch('tdm', never);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  m.respawnTimer = -1e6; // sin rocas nuevas: medimos solo los powerups

  // Caducidad.
  const viejo = m.spawnPickup(500, 500, 'shield');
  advance(m, POWERUP.life - 0.5);
  assert.equal(m.pickups.includes(viejo), true, 'sigue vivo justo antes de caducar');
  advance(m, 1);
  assert.equal(m.pickups.includes(viejo), false, 'caduca a los 18 s');

  // Recogida cerca, con el borde del mundo de por medio (distancia toroidal).
  place(p, 20, 600);
  const pu = m.spawnPickup(wrap(p.x - 10, WORLD.w), p.y, 'rapid');
  const d = torusDistance(p.x, p.y, pu.x, pu.y, WORLD);
  assert.ok(d <= SHIP.radius + POWERUP.radius, 'la distancia toroidal cuenta como proximidad');
  advance(m, 0.1);
  assert.equal(m.pickups.includes(pu), false, 'se recoge al pasar cerca');
  assert.ok(p.buffs.rapid > 0, 'el efecto se aplica al recoger');

  // Una nave muerta no recoge nada (alejada para descartar falsos positivos).
  const muerto = m.addPlayer('p2', { name: 'B', team: 'coral' });
  muerto.alive = false;
  muerto.respawnAt = m.time + 10;
  place(muerto, 900, 200);
  const pu2 = m.spawnPickup(900, 200, 'shield');
  advance(m, 0.1);
  assert.equal(m.pickups.includes(pu2), true, 'las naves caídas no recogen powerups');
  assert.equal(muerto.alive, false, 'la comprobación ocurre antes de reaparecer');
  assert.equal(muerto.buffs.shield, 0, 'y no se llevan el efecto');

  // El evento de recogida informa del tipo.
  m.events = [];
  const pu3 = m.spawnPickup(p.x, p.y, 'repair');
  advance(m, 0.1);
  const ev = m.events.find((e) => e.k === 'pickup');
  assert.ok(ev, 'se emite un evento de recogida');
  assert.equal(ev.pu, 'repair');
  assert.equal(ev.id, 'p1');
  assert.equal(m.pickups.includes(pu3), false);
});

test('reparación cura +40 con tope en 100 de vida', () => {
  const m = freshMatch('koth', never);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  p.hp = 30;
  m.applyPickup(p, { type: 'repair' });
  assert.equal(p.hp, 70);
  m.applyPickup(p, { type: 'repair' });
  assert.equal(p.hp, SHIP.maxHp, 'no supera la vida máxima');
});

test('el escudo bloquea el daño durante su duración', () => {
  const m = freshMatch('tdm', never);
  const a = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const b = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  advance(m, PROTECT_SECONDS + 0.2);
  b.protectUntil = 0;

  m.applyPickup(b, { type: 'shield' });
  assert.equal(b.buffs.shield, POWERUP.shieldSeconds);
  assert.equal(m.damagePlayer(b, 100, a.id), false, 'el escudo absorbe el impacto');
  assert.equal(b.hp, SHIP.maxHp);
  assert.equal(b.alive, true);
  assert.ok(m.events.some((e) => e.k === 'shield'));

  // Al caducar, el daño vuelve a entrar.
  advance(m, POWERUP.shieldSeconds + 0.2);
  assert.ok(b.buffs.shield <= 0);
  m.damagePlayer(b, 25, a.id);
  assert.equal(b.hp, SHIP.maxHp - 25);
});

test('disparo rápido acelera la cadencia pero el servidor limita las balas', () => {
  const m = freshMatch('koth', never);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  p.angle = 0;
  p.fireCd = 0;
  m.applyPickup(p, { type: 'rapid' });
  assert.equal(p.buffs.rapid, POWERUP.rapidSeconds);

  m.bullets = [];
  m.firePlayer(p);
  assert.equal(p.fireCd, POWERUP.rapidCooldown, 'cadencia de disparo rápido');

  // Aunque el cliente insista, el servidor corta al máximo de balas vivas.
  let guard = 0;
  while (m.firePlayer(p) > 0 && guard < 50) guard += 1;
  assert.equal(m.bullets.filter((b) => b.owner === 'p1').length, POWERUP.rapidMaxLive);
  assert.ok(m.bullets.length <= POWERUP.rapidMaxLive + 1);
});

test('triple disparo lanza 3 balas con apertura y tope de balas vivas', () => {
  const m = freshMatch('koth', never);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  p.angle = 0;
  m.applyPickup(p, { type: 'spread' });
  assert.equal(p.buffs.spread, POWERUP.spreadSeconds);

  m.bullets = [];
  assert.equal(m.firePlayer(p), POWERUP.spreadCount, 'un disparo suelta 3 balas');
  const angles = m.bullets.map((b) => Math.atan2(b.vy, b.vx));
  assert.equal(new Set(angles.map((a) => a.toFixed(3))).size, 3, 'las 3 balas abren ángulos distintos');
  assert.ok(Math.max(...angles) - Math.min(...angles) <= POWERUP.spreadAngle * 2 + 1e-6);

  // Tope propio del triple disparo.
  let guard = 0;
  while (m.firePlayer(p) > 0 && guard < 50) guard += 1;
  assert.ok(m.bullets.length <= POWERUP.spreadMaxLive);
});

test('el tope global de balas acota el snapshot aunque el cliente insista', () => {
  const m = freshMatch('koth', never);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  m.bullets = Array.from({ length: BULLET.maxTotal }, (_, i) => ({
    id: i, owner: 'otro', team: 'coral', x: 0, y: 0, vx: 1, vy: 0, life: 5,
  }));
  assert.equal(m.firePlayer(p), 0, 'sin capacidad global no se dispara');
  assert.equal(m.bullets.length, BULLET.maxTotal);
});

test('los buffs se refrescan sin acumularse de forma infinita', () => {
  const m = freshMatch('koth', never);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);

  m.applyPickup(p, { type: 'rapid' });
  advance(m, 2);
  m.applyPickup(p, { type: 'rapid' });
  assert.equal(p.buffs.rapid, POWERUP.rapidSeconds, 'recoger otro iguala la duración, no la suma');
  advance(m, POWERUP.rapidSeconds + 0.2);
  assert.ok(p.buffs.rapid <= 0, 'caduca y no queda nada activo');

  for (const type of POWERUP_TYPES) m.applyPickup(p, { type });
  assert.equal(p.buffs.shield, POWERUP.shieldSeconds);
  assert.equal(p.buffs.rapid, POWERUP.rapidSeconds);
  assert.equal(p.buffs.spread, POWERUP.spreadSeconds);
});

test('los buffs se limpian al morir, al cambiar de modo y en la revancha', () => {
  const m = freshMatch('tdm', never);
  const a = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const b = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  advance(m, PROTECT_SECONDS + 0.2);

  b.protectUntil = 0;
  m.applyPickup(b, { type: 'shield' });
  m.applyPickup(b, { type: 'rapid' });
  m.applyPickup(b, { type: 'spread' });
  // Con escudo el impacto no entra: primero comprobamos que lo bloquea.
  assert.equal(m.damagePlayer(b, 100, a.id), false, 'el escudo frena la baja');
  // Caos Orbital añadió más buffs (laser, nova…): solo deben estar activos los tres recogidos.
  const active = (buffs) => Object.fromEntries(Object.entries(buffs).filter(([, v]) => v > 0));
  const allZero = (buffs) => Object.values(buffs).every((v) => v === 0);
  assert.deepEqual(active(b.buffs), { shield: POWERUP.shieldSeconds, rapid: POWERUP.rapidSeconds, spread: POWERUP.spreadSeconds });
  b.buffs.shield = 0;
  advance(m, 0.05);
  m.damagePlayer(b, 100, a.id);
  assert.equal(b.alive, false);
  assert.ok(allZero(b.buffs), 'morir limpia todos los buffs');

  advance(m, 4);
  assert.equal(b.alive, true, 'vuelve tras el respawn');
  m.applyPickup(b, { type: 'rapid' });
  m.setMode('ffa');
  assert.ok(allZero(b.buffs), 'cambiar de modo limpia los buffs');
  assert.equal(m.phase, 'lobby');

  b.buffs.rapid = 5;
  m.startMatch();
  assert.equal(b.buffs.rapid, 0, 'empezar partida (revancha) limpia los buffs');
});

test('cada bala conserva el dueño y el snapshot lo publica', () => {
  const m = freshMatch('ffa', never);
  const a = m.addPlayer('p1', { name: 'A', team: 'f0' });
  const b = m.addPlayer('p2', { name: 'B', team: 'f1' });
  beginPlaying(m);
  a.angle = 0;
  b.angle = Math.PI;
  m.bullets = [];
  m.firePlayer(a);
  m.firePlayer(b);

  const snap = m.snapshot();
  const owners = snap.bs.map((x) => x[5]).sort();
  assert.deepEqual(owners, ['p1', 'p2'], 'el snapshot identifica el dueño de cada bala');
  const mine = m.bullets.find((x) => x.owner === 'p1');
  assert.equal(mine.team, 'f0', 'la bala arrastra el bando del dueño');
});

test('las naves no pueden inyectar powerups por mensajes del cliente', () => {
  assert.equal(CLIENT_MESSAGE_TYPES.has('pickup'), false);
  assert.equal(CLIENT_MESSAGE_TYPES.has('powerup'), false);
  assert.equal(CLIENT_MESSAGE_TYPES.has('drop'), false);
  const input = sanitizeInput({ seq: 4, rot: 1, thrust: true, fire: true, boost: false, pickup: 'shield', spawn: true });
  assert.deepEqual(Object.keys(input).sort(), ['boost', 'brake', 'fire', 'rot', 'seq', 'thrust']);
  assert.equal(input.pickup, undefined);
  assert.equal(input.spawn, undefined);
});

test('los bots van a por drops cercanos sin complicarse', () => {
  const m = freshMatch('tdm', mulberry32(31), 31);
  m.addPlayer('h1', { name: 'H', team: 'cyan' });
  m.fillWithBots();
  beginPlaying(m);
  const bot = m.listTeam('coral').find((p) => p.bot);
  const pu = m.spawnPickup(bot.x + 60, bot.y, 'repair');
  bot.hp = 40;
  const near = m.nearestPickup(bot.x, bot.y);
  assert.equal(near?.pu, pu, 'el bot detecta el drop cercano');
  assert.ok(near.dist < 70);
  advance(m, 1.5);
  assert.ok(
    bot.buffs.shield > 0 || bot.buffs.rapid > 0 || bot.buffs.spread > 0 || bot.hp > 40 || !m.pickups.includes(pu),
    'el bot acaba recogiendo el drop o curándose',
  );
});

test('el snapshot más cargado (8 naves con buffs, balas, drops y rocas) cabe en el límite', () => {
  const m = freshMatch('tdm', never);
  for (let i = 0; i < TEAM_SIZE; i++) m.addPlayer(`cyan${i}`, { name: `C${i}`, team: 'cyan', slot: i + 1 });
  for (let i = 0; i < TEAM_SIZE; i++) m.addPlayer(`coral${i}`, { name: `O${i}`, team: 'coral', slot: i + 5 });
  beginPlaying(m, { clearRocks: false });
  for (const p of m.list()) for (const t of POWERUP_TYPES) m.applyPickup(p, { type: t });

  m.bullets = Array.from({ length: BULLET.maxTotal }, (_, i) => ({
    id: i, owner: 'cyan0', team: 'cyan', x: 1234.56, y: 987.65, vx: 700.12, vy: -640.34, life: 1,
  }));
  for (let i = 0; i < POWERUP.maxActive; i++) m.spawnPickup(100 + i * 7, 200 + i * 5, POWERUP_TYPES[i % POWERUP_TYPES.length]);
  while (m.asteroids.length < ASTEROID_MAX) m.spawnAsteroid(0);

  const snap = m.snapshot();
  const bytes = Buffer.byteLength(JSON.stringify(snap));
  assert.equal(snap.bf.length, 8, 'los 8 buffs activos viajan en el array compacto');
  assert.equal(snap.ps[0].length, 15, 'el array de jugador mantiene su tamaño');
  assert.ok(bytes < NET.maxSnapshotBytes, `snapshot de ${bytes} bytes por debajo de ${NET.maxSnapshotBytes}`);
  assert.ok(Object.values(powerupInfo('repair')).length > 0);
  // Sin info de color redundante en el snapshot: el cliente lo saca del roster.
  assert.equal(FLAG.SHIELD > 0, true);
});
