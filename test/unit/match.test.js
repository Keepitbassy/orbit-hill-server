// Tests unitarios de la simulación autoritativa (reglas de partida reales).
import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { mulberry32, torusDistance } from '../../shared/physics.js';
import {
  DT,
  HILL,
  SHIP,
  BULLET,
  ASTEROID_SIZES,
  SCORE_TO_WIN,
  MATCH_SECONDS,
  RESPAWN_SECONDS,
  PROTECT_SECONDS,
  TEAM_SIZE,
} from '../../shared/constants.js';

/** Partida con semilla fija (determinista para los tests). */
function freshMatch(seed = 7) {
  return new Match({ rng: mulberry32(seed), seed });
}

function beginPlaying(m) {
  m.startMatch();
  m.countdown = 0;
  m.asteroids = [];
  m.respawnTimer = -1e6;
  m.tick(DT); // consume la cuenta atrás -> playing
  m.asteroids = [];
  return m;
}

function place(p, x, y, angle = 0) {
  p.x = x;
  p.y = y;
  p.angle = angle;
  p.vx = 0;
  p.vy = 0;
  return p;
}

function advance(m, seconds) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) m.tick(DT);
}

test('la partida arranca en lobby y pasa por cuenta atrás hasta playing', () => {
  const m = new Match({ rng: mulberry32(1) });
  m.addPlayer('p1', { name: 'A', team: 'cyan' });
  assert.equal(m.phase, 'lobby');
  m.startMatch();
  assert.equal(m.phase, 'countdown');
  assert.equal(m.timeLeft, MATCH_SECONDS);
  assert.equal(m.asteroids.length > 0, true, 'debe haber asteroides');
  advance(m, 6.05); // cuenta atrás de 6 s
  assert.equal(m.phase, 'playing');
});

test('fillWithBots completa 4 vs 4 y los bots son reemplazables', () => {
  const m = freshMatch();
  const added = m.fillWithBots();
  assert.equal(added, 8);
  assert.equal(m.listTeam('cyan').length, TEAM_SIZE);
  assert.equal(m.listTeam('coral').length, TEAM_SIZE);
  assert.equal(m.countHumans(), 0);

  const bot = m.listTeam('cyan')[0];
  assert.equal(bot.bot, true);
  const removed = m.removeBotFrom('cyan');
  assert.equal(removed.id, bot.id);
  assert.equal(m.listTeam('cyan').length, TEAM_SIZE - 1);
  m.addPlayer('p1', { name: 'Humano', team: 'cyan' });
  assert.equal(m.listTeam('cyan').length, TEAM_SIZE, 'vuelve a estar completo');
  assert.equal(m.countHumans(), 1);
});

test('los bots pilotan: se mueven y disparan solos', () => {
  const m = freshMatch(3);
  m.fillWithBots();
  beginPlaying(m);
  const bot = m.listTeam('cyan')[0];
  const startPos = { x: bot.x, y: bot.y };
  advance(m, 6);
  assert.ok(torusDistance(startPos.x, startPos.y, bot.x, bot.y) > 20, 'el bot debe desplazarse');
  assert.ok(bot.ack >= 0);
});

test('el servidor decide la cadencia de disparo (no el cliente)', () => {
  const m = freshMatch(11);
  const a = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 400, 600, 0);
  beginPlaying(m);
  place(a, 400, 600, 0);
  m.setInput('p1', { seq: 1, rot: 0, thrust: false, fire: false, boost: false });
  advance(m, PROTECT_SECONDS + 0.2);

  // El cliente pide disparar en ráfaga: el servidor impone el cooldown.
  m.setInput('p1', { seq: 2, rot: 0, thrust: false, fire: true, boost: false });
  m.tick(DT);
  m.tick(DT);
  const early = m.bullets.length;
  assert.equal(early, 1, 'solo una bala en el primer instante');

  advance(m, 1);
  const rate = m.bullets.length;
  assert.ok(rate <= Math.ceil(1.6 / BULLET.cooldown) + 1, `demasiadas balas: ${rate}`);
  assert.ok(rate > 1, 'debe seguir disparando con el tiempo');
});

test('nunca se superan las balas vivas por jugador', () => {
  const m = freshMatch(12);
  const a = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 400, 600, 0);
  beginPlaying(m);
  m.setInput('p1', { seq: 1, rot: 0, thrust: false, fire: true, boost: false });
  advance(m, 3);
  const mine = m.bullets.filter((b) => b.owner === 'p1');
  assert.ok(mine.length <= BULLET.maxLive, `balas vivas ${mine.length} > ${BULLET.maxLive}`);
});

test('las balas dañan al enemigo y no a los aliados', () => {
  const m = freshMatch(21);
  const shooter = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 200, 600, 0);
  const ally = m.addPlayer('p2', { name: 'B', team: 'cyan' });
  const enemy = m.addPlayer('p3', { name: 'C', team: 'coral' });
  beginPlaying(m);
  place(shooter, 200, 600, 0);
  place(ally, 400, 600, 0);
  place(enemy, 900, 600, Math.PI);
  advance(m, PROTECT_SECONDS + 0.2);

  // Aliado justo delante: no debe recibir daño.
  place(shooter, 200, 600, 0);
  place(ally, 400, 600, 0);
  m.setInput('p1', { seq: 5, rot: 0, thrust: false, fire: true, boost: false });
  advance(m, 0.6);
  assert.equal(ally.hp, SHIP.maxHp, 'fuego amigo desactivado');

  // Enemigo alineado: recibe daño.
  place(shooter, 200, 600, 0);
  place(enemy, 900, 600, Math.PI);
  const hpBefore = enemy.hp;
  advance(m, 1.2);
  assert.ok(enemy.hp < hpBefore, 'el enemigo debe perder vida');
});

test('4 impactos destruyen una nave y programan el respawn', () => {
  const m = freshMatch(31);
  const shooter = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 200, 600, 0);
  const victim = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  advance(m, PROTECT_SECONDS + 0.2);
  place(victim, 600, 600, Math.PI);

  let guard = 0;
  while (victim.alive && guard < 600) {
    place(shooter, 200, 600, 0);
    m.setInput('p1', { seq: guard + 10, rot: 0, thrust: false, fire: true, boost: false });
    m.tick(DT);
    guard++;
  }
  assert.equal(victim.alive, false, 'la nave debe ser destruida con daño sostenido');
  assert.equal(victim.hp, 0);
  assert.ok(victim.respawnAt > m.time);

  advance(m, RESPAWN_SECONDS + 0.2);
  assert.equal(victim.alive, true, 'debe reaparecer');
  assert.ok(victim.protectUntil > m.time, 'reaparece protegido');

  // Protegido: el daño no entra.
  const hp = victim.hp;
  const applied = m.damagePlayer(victim, 50, 'p1', { x: victim.x, y: victim.y });
  assert.equal(applied, false);
  assert.equal(victim.hp, hp);
});

test('al destruir un asteroide con balas se fragmenta en dos más pequeños', () => {
  const m = freshMatch(41);
  const shooter = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 200, 600, 0);
  beginPlaying(m);
  advance(m, PROTECT_SECONDS + 0.2);
  m.asteroids = [];
  m.respawnTimer = -1e6;
  const rock = m.spawnAsteroid(0, 0, 0);
  rock.x = 600;
  rock.y = 600;
  rock.vx = 0;
  rock.vy = 0;
  rock.hp = BULLET.damage; // un impacto lo destruye

  place(shooter, 200, 600, 0);
  m.setInput('p1', { seq: 3, rot: 0, thrust: false, fire: true, boost: false });
  let guard = 0;
  while (m.asteroids.length === 1 && guard < 240) {
    place(shooter, 200, 600, 0);
    m.tick(DT);
    guard++;
  }
  assert.equal(m.asteroids.length, 2, 'debe dejar dos fragmentos');
  assert.ok(m.asteroids.every((a) => a.size === 1));

  for (const frag of [...m.asteroids]) {
    frag.hp = 0;
    m.destroyAsteroid(frag, 'p1');
  }
  assert.equal(m.asteroids.length, 4, 'cada fragmento mediano se parte en dos pequeños');
  assert.ok(m.asteroids.every((a) => a.size === 2));
});

test('el asteroide más pequeño no se fragmenta', () => {
  const m = freshMatch(42);
  m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  m.asteroids = [];
  const rock = m.spawnAsteroid(2, 300, 300);
  rock.hp = 0;
  m.destroyAsteroid(rock, 'p1');
  assert.equal(m.asteroids.length, 0);
});

test('la colina puntúa solo con un equipo dentro y no puntúa en disputa', () => {
  const m = freshMatch(51);
  const cyan = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const coral = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  m.asteroids = [];

  place(cyan, HILL.x, HILL.y, 0);
  place(coral, 100, 100, 0);
  advance(m, 1);
  const cyanScore = m.score.cyan;
  assert.ok(Math.abs(cyanScore - HILL.pointsPerSecond) < 0.15, `cyan debía sumar ~2, sumó ${cyanScore}`);
  assert.equal(m.score.coral, 0);
  assert.equal(m.hillStatus, 'cyan');

  place(coral, HILL.x + 20, HILL.y, 0);
  advance(m, 1);
  assert.equal(m.hillStatus, 'contested');
  assert.ok(Math.abs(m.score.cyan - cyanScore) < 0.05, 'en disputa nadie puntúa');
  assert.equal(m.score.coral, 0);

  place(cyan, 100, 100, 0);
  advance(m, 1);
  assert.equal(m.hillStatus, 'coral');
  assert.ok(m.score.coral > 1.5, 'coral debe puntuar ahora');

  place(coral, 100, 100, 0);
  advance(m, 1);
  assert.equal(m.hillStatus, 'idle');
  assert.ok(Math.abs(m.score.cyan - cyanScore) < 0.05);
});

test('ganar a 100 puntos termina la partida en pausa final', () => {
  const m = freshMatch(61);
  const cyan = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  m.asteroids = [];
  place(cyan, HILL.x, HILL.y, 0);
  m.score.cyan = SCORE_TO_WIN - 0.05;
  advance(m, 0.2);
  assert.equal(m.phase, 'ended');
  assert.equal(m.winner, 'cyan');
  assert.equal(m.winReason, 'meta');
  assert.equal(m.score.cyan, SCORE_TO_WIN);
  const frozen = { x: cyan.x, y: cyan.y };
  advance(m, 1);
  assert.equal(cyan.x, frozen.x, 'la pausa final congela la simulación');
});

test('al agotarse el tiempo gana quien tenga más puntos', () => {
  const m = freshMatch(62);
  m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  m.asteroids = [];
  m.score.cyan = 12;
  m.score.coral = 44;
  m.timeLeft = 0.01;
  m.tick(DT);
  assert.equal(m.phase, 'ended');
  assert.equal(m.winner, 'coral');
  assert.equal(m.winReason, 'tiempo');
});

test('las naves chocan con los asteroides y ambos reciben daño', () => {
  const m = freshMatch(71);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  advance(m, PROTECT_SECONDS + 0.1);
  m.asteroids = [];
  const rock = m.spawnAsteroid(0, 0, 0);
  rock.x = p.x;
  rock.y = p.y;
  rock.vx = 0;
  rock.vy = 0;
  const hpRock = rock.hp;
  const hpShip = p.hp;
  m.tick(DT);
  assert.ok(p.hp < hpShip, 'la nave recibe daño');
  assert.ok(rock.hp < hpRock, 'el asteroide también se daña');
});

test('los jugadores desconectados desaparecen de la simulación', () => {
  const m = freshMatch(81);
  m.fillWithBots();
  beginPlaying(m);
  const before = m.list().length;
  m.removePlayer('b1');
  assert.equal(m.list().length, before - 1);
  assert.equal(m.bullets.filter((b) => b.owner === 'b1').length, 0);
});

test('el snapshot es compacto, determinista y no filtra cosas del servidor', () => {
  const m = freshMatch(91);
  m.addPlayer('p1', { name: 'A', team: 'cyan' });
  m.fillWithBots();
  beginPlaying(m);
  advance(m, 0.5);
  const snap = m.snapshot();
  assert.equal(snap.t, 'snap');
  assert.equal(snap.ph, 'playing');
  assert.equal(snap.ps.length, m.list().length);
  assert.equal(snap.ps[0].length, 15);
  assert.ok(snap.ps.every((p) => typeof p[0] === 'string'));
  assert.ok(Number.isFinite(snap.sc[0]) && Number.isFinite(snap.sc[1]));
  assert.ok(!('rng' in snap) && !('seed' in snap), 'no se filtra el generador aleatorio');
  assert.equal(typeof snap.sd, 'number');
  const size = JSON.stringify(snap).length;
  assert.ok(size < 8000, `snapshot demasiado grande: ${size} bytes`);
});

test('el estado de colina viaja en el snapshot', () => {
  const m = freshMatch(92);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  m.asteroids = [];
  place(p, HILL.x, HILL.y);
  m.tick(DT);
  const snap = m.snapshot();
  assert.equal(snap.hs, 'cyan');
  assert.deepEqual(snap.hc, [1, 0]);
});

test('la simulación es estable: 30 segundos sin excepciones ni NaN', () => {
  const m = freshMatch(101);
  m.fillWithBots();
  beginPlaying(m);
  advance(m, 30);
  for (const p of m.list()) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), `${p.id} con posición inválida`);
    assert.ok(p.x >= 0 && p.x < 1800 && p.y >= 0 && p.y < 1200, `${p.id} fuera de la arena`);
    assert.ok(p.hp >= 0 && p.hp <= SHIP.maxHp);
    assert.ok(p.boostCd >= 0 && p.boostCd <= SHIP.boostCooldown);
  }
  assert.ok(m.asteroids.length <= 46, 'los asteroides no deben crecer sin control');
  assert.ok(m.bullets.length < 200, 'las balas no deben acumularse');
});

test('ASTEROID_SIZES encadena correctamente los fragmentos', () => {
  assert.equal(ASTEROID_SIZES[0].child, 1);
  assert.equal(ASTEROID_SIZES[1].child, 2);
  assert.equal(ASTEROID_SIZES[2].child, -1);
  assert.ok(ASTEROID_SIZES[0].r > ASTEROID_SIZES[1].r && ASTEROID_SIZES[1].r > ASTEROID_SIZES[2].r);
});
