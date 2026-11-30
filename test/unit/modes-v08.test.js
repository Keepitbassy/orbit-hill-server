// v0.8: Francotiradores (antes Asteroids clásico), Knockout (antes 3 impactos),
// Stocks individual sin reaparición y Arcade de oleadas con enemigos nuevos.
import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { mulberry32 } from '../../shared/physics.js';
import { KNOCKOUT, MODE_LABEL, MODE_RULES, SHIP, SNIPER_DUEL } from '../../shared/constants.js';
import { ARSENAL, AIM, SNIPER_SIGHT, sniperSight } from '../../shared/arsenal.js';
import { stepShip } from '../../shared/physics.js';
import { parseTactical } from '../../public/js/tactical-client.js';
import { ENEMIES, unlockedEnemies } from '../../shared/arcade2.js';

function playing(mode, n = 2, { teams = true } = {}) {
  // Como en las salas reales (perfil táctico siempre pedido).
  const m = new Match({ rng: mulberry32(5), mode, tactical: true });
  for (let i = 0; i < n; i++) m.addPlayer(`p${i}`, { name: `P${i}` });
  m.startMatch();
  for (let i = 0; i < 600 && m.phase !== 'playing'; i++) m.tick(1 / 60);
  const ps = m.list();
  if (teams) ps.forEach((p, i) => { p.team = i % 2 ? 'coral' : 'cyan'; });
  for (const p of ps) p.protectUntil = 0;
  m.asteroids = [];
  m.pickups = [];
  m.drainEvents();
  return m;
}
const place = (p, x, y, angle = 0) => Object.assign(p, { x, y, vx: 0, vy: 0, angle, alive: true });
const run = (m, s) => { for (let t = 0; t < s; t += 1 / 60) m.tick(1 / 60); };

test('nombres nuevos de los modos', () => {
  assert.equal(MODE_LABEL.asteroids, 'Francotiradores');
  assert.equal(MODE_LABEL.asteroids3, 'Knockout');
  assert.equal(MODE_RULES.stocks.teamBased, false, 'Stocks es individual');
});

test('Knockout: un impacto empuja fuerte y da un respiro; la ráfaga ya no mata en 1 s', () => {
  const m = playing('asteroids3');
  const [a, b] = m.list();
  place(a, 400, 600, 0);
  place(b, 700, 600, Math.PI);
  m.damagePlayer(b, 25, a.id, { x: b.x, y: b.y });
  assert.equal(b.hits, KNOCKOUT.hits - 1);
  assert.ok(b.vx > KNOCKOUT.push * 0.9, 'lanzado lejos del tirador');
  assert.equal(m.damagePlayer(b, 25, a.id, { x: b.x, y: b.y }), false, 'invulnerable en el respiro');
  assert.equal(b.hits, KNOCKOUT.hits - 1);
  m.time += KNOCKOUT.grace + 0.01;
  m.damagePlayer(b, 25, a.id, { x: b.x, y: b.y });
  m.time += KNOCKOUT.grace + 0.01;
  m.damagePlayer(b, 25, a.id, { x: b.x, y: b.y });
  assert.equal(b.alive, false);
  assert.equal(b.lives, KNOCKOUT.lives - 1);
  run(m, 6);
  assert.equal(b.alive, true, 'con vidas reaparece');
  assert.equal(b.hits, KNOCKOUT.hits, 'con los 3 puntos de nuevo');
  b.lives = 1;
  b.hits = 1;
  b.protectUntil = 0;
  m.damagePlayer(b, 25, a.id, { x: b.x, y: b.y });
  run(m, 6);
  assert.equal(b.alive, false, 'sin vidas queda fuera: no reaparece');
});

test('Francotiradores: solo rifle instantáneo, sin cápsulas y fuera al agotar vidas', () => {
  const m = playing('asteroids', 3);
  const [a, b] = m.list();
  m.asteroids = [];
  place(a, 400, 600, 0);
  place(b, 700, 600);
  b.protectUntil = 0;
  m.drainEvents();
  a.aiming = true;
  a.aimTime = SNIPER_SIGHT.growSeconds;
  assert.equal(m.firePlayer(a), 1);
  assert.equal(m.bullets.filter((x) => x.owner === a.id).length, 0, 'sin balas en vuelo');
  assert.equal(a.fireCd, ARSENAL.sniper.cooldown);
  assert.ok(m.drainEvents().some((e) => e.k === 'rail' && e.sn), 'tiro dibujado como línea');
  assert.equal(b.lives, SNIPER_DUEL.lives - 1, 'one shot, one kill: un tiro quita una vida');
  assert.equal(m.maybeDrop({ x: 1, y: 1 }), null, 'sin cápsulas');
  for (let i = 1; i < SNIPER_DUEL.lives; i++) {
    run(m, 4);
    b.protectUntil = 0;
    m.damagePlayer(b, 9999, a.id, { x: b.x, y: b.y });
  }
  assert.equal(b.lives, 0);
  run(m, 6);
  assert.equal(b.alive, false, 'sin vidas: no reaparece');
});

test('Stocks: combate normal, sin reaparición al agotar vidas y gana el último en pie', () => {
  const m = playing('stocks', 3, { teams: false });
  m.stocks = 2;
  const [a, b, c] = m.list();
  for (const p of [b, c]) p.lives = 2;
  // Combate normal: un disparo no quita vida entera.
  place(b, 900, 600);
  m.damagePlayer(b, 25, a.id, { x: b.x, y: b.y });
  assert.equal(b.alive, true);
  assert.equal(b.lives, 2);
  const kill = (p) => { p.protectUntil = 0; p.buffs.shield = 0; m.damagePlayer(p, 999, a.id, { x: p.x, y: p.y }); };
  kill(b);
  assert.equal(b.lives, 1);
  run(m, 5);
  assert.equal(b.alive, true, 'con vidas reaparece');
  kill(b);
  run(m, 5);
  assert.equal(b.alive, false, 'sin vidas, fuera');
  assert.equal(m.phase, 'playing', 'quedan dos en pie');
  c.lives = 1;
  kill(c);
  m.tick(1 / 60);
  assert.equal(m.phase, 'ended');
  assert.equal(m.winnerId, a.id, 'gana el último piloto en pie');
});

test('Arcade: enemigos nuevos desbloqueados y el enjambre entra en grupo', () => {
  for (const t of ['swarm', 'lancer', 'blinker']) assert.ok(ENEMIES[t], t);
  assert.ok(unlockedEnemies(8).includes('blinker'));
  const m = new Match({ rng: mulberry32(2), mode: 'arcade' });
  m.addPlayer('h', { name: 'H' });
  m.startMatch();
  for (let i = 0; i < 600 && m.phase !== 'playing'; i++) m.tick(1 / 60);
  m.enemies = [];
  m.spawnQueue = ['swarm'];
  m.spawnTimer = 0;
  m.stepSpawnQueue(1 / 60);
  assert.equal(m.enemies.filter((e) => e.type === 'swarm').length, ENEMIES.swarm.group);
});

test('Arcade: lancero avisa antes de disparar y el saltador se teletransporta', () => {
  const m = new Match({ rng: mulberry32(4), mode: 'arcade' });
  m.addPlayer('h', { name: 'H' });
  m.startMatch();
  for (let i = 0; i < 600 && m.phase !== 'playing'; i++) m.tick(1 / 60);
  const [h] = m.list();
  Object.assign(h, { x: 900, y: 600, vx: 0, vy: 0, alive: true });
  m.enemies = [];
  m.spawnQueue = [];
  m.enemyShots = [];
  const l = m.spawnEnemy('lancer', 900 + 500, 600);
  l.reload = 0;
  m.stepEnemy(l, 1 / 60);
  assert.equal(l.state, 'windup');
  assert.ok(m.arcadeSnapshot().en.find((e) => e[0] === l.id)[6] & 2, 'aviso visible');
  for (let t = 0; t < ENEMIES.lancer.aim + 0.05; t += 1 / 60) m.stepEnemy(l, 1 / 60);
  assert.ok(m.enemyShots.some((s) => s.kind === 'lance'));
  const b = m.spawnEnemy('blinker', 300, 300);
  b.reload = 0;
  m.stepEnemy(b, 1 / 60);
  assert.equal(b.state, 'warn');
  const dest = { ...b.dest };
  for (let t = 0; t < ENEMIES.blinker.warn + 0.05; t += 1 / 60) m.stepEnemy(b, 1 / 60);
  assert.ok(Math.hypot(b.x - dest.x, b.y - dest.y) < 2, 'aparece en el destino avisado');
});

test('partidas completas con bots en los cuatro modos: estables', () => {
  for (const mode of ['asteroids', 'asteroids3', 'stocks', 'arcade']) {
    const m = new Match({ rng: mulberry32(9), mode });
    m.addPlayer('h', { name: 'H' });
    m.fillWithBots();
    m.startMatch();
    for (let i = 0; i < 60 * 120 && m.phase !== 'ended'; i++) m.tick(1 / 60);
    for (const p of m.list()) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.hp), mode);
    assert.ok(JSON.stringify(m.snapshot()).length < 200000, mode);
  }
});

test('Knockout: el golpe rompe el tope de velocidad y crece con cada punto perdido', () => {
  const m = playing('asteroids3');
  const [a, b] = m.list();
  place(a, 400, 600, 0);
  place(b, 700, 600, Math.PI);
  m.damagePlayer(b, 25, a.id, { x: b.x, y: b.y });
  const first = b.vx;
  assert.ok(first > SHIP.boostMaxSpeed, `vuela por encima del tope: ${first}`);
  // Un tick de física no lo recorta al tope normal…
  m.tick(1 / 60);
  assert.ok(Math.hypot(b.vx, b.vy) > SHIP.maxSpeed * 1.4, 'sigue lanzado');
  // …y recorre mucho más que una nave a toda máquina.
  const x0 = b.x;
  let travelled = 0;
  for (let i = 0; i < 60; i++) { const px = b.x; m.tick(1 / 60); travelled += Math.abs(((b.x - px + 2700) % 1800) - 900); }
  assert.ok(travelled > 640, `recorrido en 1 s: ${Math.round(travelled)}`);
  void x0;
  // El segundo golpe lanza más fuerte.
  place(b, 700, 600, Math.PI);
  b.knockSpeed = 0;
  m.time += KNOCKOUT.grace + 0.01;
  m.damagePlayer(b, 25, a.id, { x: b.x, y: b.y });
  assert.ok(b.vx > first * 1.3, `segundo golpe: ${b.vx} vs ${first}`);
  // Al frenarse, el tope se cierra.
  for (let i = 0; i < 60 * 4; i++) m.tick(1 / 60);
  assert.equal(b.knockSpeed, 0);
});

test('física: knockSpeed abre el tope, sin él se recorta como siempre', () => {
  const ship = { x: 0, y: 0, vx: 1500, vy: 0, angle: 0 };
  stepShip(ship, {}, 1 / 60);
  assert.ok(Math.abs(ship.vx - SHIP.maxSpeed) < 1e-6);
  const flung = { x: 0, y: 0, vx: 1500, vy: 0, angle: 0, knockSpeed: 1500 };
  stepShip(flung, {}, 1 / 60);
  assert.ok(flung.vx > 1400);
});

test('Francotiradores: al apuntar la mira se aleja y el tiro llega hasta ella', () => {
  const m = playing('asteroids');
  const [a] = m.list();
  m.asteroids = [];
  for (const p of m.list()) if (p !== a) place(p, 100, 100);
  place(a, 400, 600, 0);
  a.input = { seq: 1, aim: true, aimAngle: Math.PI / 2, moveX: 1, moveY: 0, thrust: true, boost: true };
  for (let t = 0; t < 0.6; t += 1 / 60) m.tick(1 / 60);
  assert.equal(a.aiming, true);
  assert.ok(Math.hypot(a.vx, a.vy) <= AIM.maxSpeed + 1e-6, 'apuntando se va lento');
  assert.ok(a.angle > 0.3 && a.angle <= Math.PI / 2 + 1e-6, `apuntando el morro sigue la mira, sin pasarse (${a.angle})`);
  assert.ok(AIM.turnSpeed < 6.5 && AIM.preciseTurn < AIM.turnSpeed, 'apuntando se gira más lento (y con stick, aún más)');
  const reach = sniperSight(a.aimTime, true);
  assert.ok(reach > SNIPER_SIGHT.min + 100, 'la mira ya se alejó');
  // Las filas de apuntado (con el tiempo apuntando) llegan al cliente.
  const tac = parseTactical(m.snapshot().tac, { mode: 'asteroids' });
  assert.equal(tac.players.get(a.id)?.aiming, true);
  assert.ok(tac.players.get(a.id)?.aimTime > 0.4);
  a.fireCd = 0;
  m.drainEvents();
  m.firePlayer(a);
  const rail = m.drainEvents().find((e) => e.k === 'rail' && e.sn);
  const len = Math.hypot(rail.bx - rail.ax, rail.by - rail.ay);
  assert.ok(Math.abs(len - reach) < 8, `el tiro llega hasta la mira (${len} vs ${reach})`);
});

test('Francotiradores: a la cadera hacen falta dos tiros; con la mira fija, uno', () => {
  const m = playing('asteroids');
  const [a, b] = m.list();
  place(b, 900, 600);
  m.damagePlayer(b, ARSENAL.sniper.damageHip, a.id, { x: b.x, y: b.y });
  assert.equal(b.alive, true);
  assert.equal(b.lives, SNIPER_DUEL.lives);
  m.damagePlayer(b, ARSENAL.sniper.damageHip, a.id, { x: b.x, y: b.y });
  assert.equal(b.alive, false);
  assert.equal(b.lives, SNIPER_DUEL.lives - 1);
  run(m, 5);
  b.protectUntil = 0;
  m.damagePlayer(b, ARSENAL.sniper.damageAimed, a.id, { x: b.x, y: b.y });
  assert.equal(b.alive, false, 'la mira fija derriba de un tiro');
});
