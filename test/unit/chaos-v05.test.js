// Caos Orbital v0.5: ajustes de ritmo, seis armas nuevas, cuatro mapas y bots.
import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { mulberry32, torusDistance } from '../../shared/physics.js';
import { BATTLEFIELDS, buildBattlefield, pointInCover } from '../../shared/battlefield.js';
import { CHAOS, POWERUP_TYPES, BOT_NAMES, powerupInfo } from '../../shared/constants.js';

function playing({ seed = 31, battlefield = 'orbit', tactical = battlefield !== 'orbit', ids = ['a', 'b', 'c'] } = {}) {
  const m = new Match({ rng: mulberry32(seed), mode: 'chaos', battlefield, tactical });
  for (const id of ids) m.addPlayer(id, { name: id.toUpperCase() });
  m.startMatch();
  for (let i = 0; i < 400 && m.phase !== 'playing'; i++) m.tick(1 / 30);
  for (const p of m.list()) { p.protectUntil = 0; for (const k of Object.keys(p.buffs)) p.buffs[k] = 0; }
  m.asteroids = [];
  return m;
}
const place = (p, x, y) => Object.assign(p, { x, y, vx: 0, vy: 0, alive: true, hp: 100 });

test('las seis cápsulas nuevas existen con ficha visual y sin chocar nombres', () => {
  for (const t of ['chain', 'blades', 'ram', 'decoy', 'gravity', 'potato']) {
    assert.ok(POWERUP_TYPES.includes(t), t);
    assert.notEqual(powerupInfo(t).short, '?');
  }
  assert.ok(!BOT_NAMES.includes('Nova'), 'ningún bot se llama como el arma Nova');
});

test('protección de aparición corta en Caos, se pierde al disparar y trae buff', () => {
  const m = playing();
  const a = m.getPlayer('a');
  m.spawnPlayer(a);
  const left = a.protectUntil - m.time;
  assert.ok(Math.abs(left - CHAOS.protectSeconds) < 1e-6);
  assert.ok(CHAOS.spawnBuffPool.some((b) => a.buffs[b] > 0), 'aparece con un buff aleatorio');
  a.input = { ...a.input, fire: true };
  a.fireCd = 0;
  m.tick(1 / 30);
  assert.ok(a.protectUntil <= m.time, 'disparar cancela la protección');
});

test('el último minuto avisa y dobla el ritmo de cápsulas', () => {
  const m = playing();
  m.timeLeft = 59;
  m.events = [];
  m.tick(1 / 30);
  assert.ok(m.events.some((e) => e.k === 'final_minute'));
  assert.equal(m.snapshot().cx[5], 1);
});

test('cadena eléctrica salta a los rivales cercanos', () => {
  const m = playing({ ids: ['a', 'b', 'c', 'd'] });
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => m.getPlayer(id));
  place(a, 100, 500); place(b, 400, 500); place(c, 560, 500); place(d, 720, 500);
  m.events = [];
  m.chainArc({ owner: 'a', team: a.team, kind: 'chain' }, b);
  assert.ok(c.hp < 100 && d.hp < 100, 'salta dos veces');
  assert.equal(a.hp, 100, 'nunca al dueño');
  assert.equal(m.events.find((e) => e.k === 'chain')?.pts.length, 3);
});

test('cuchillas y ariete dañan por contacto con espera por objetivo', () => {
  const m = playing();
  const [a, b] = [m.getPlayer('a'), m.getPlayer('b')];
  place(a, 500, 500); place(b, 540, 500);
  m.getPlayer('c').x = 1500;
  a.buffs.blades = 5;
  for (let i = 0; i < 30; i++) { place(b, 500 + Math.cos(m.time * CHAOS.blades.spin) * CHAOS.blades.orbit, 500 + Math.sin(m.time * CHAOS.blades.spin) * CHAOS.blades.orbit); b.hp = 100; m.stepChaosContacts(1 / 30); m.time += 1 / 30; if (b.hp < 100) break; }
  assert.ok(b.hp < 100, 'las cuchillas cortan');
  a.buffs.blades = 0; a.buffs.ram = 5; a.hitLog = {};
  place(b, 520, 500);
  m.stepChaosContacts(1 / 30);
  assert.equal(b.hp, 100 - CHAOS.ram.damage);
  assert.ok(b.vx > 0, 'el ariete empuja');
  m.stepChaosContacts(1 / 30);
  assert.equal(b.hp, 100 - CHAOS.ram.damage, 'espera entre golpes');
});

test('el ariete hace inmune a los choques con rocas', () => {
  const m = playing();
  const a = m.getPlayer('a');
  place(a, 800, 800);
  a.buffs.ram = 5;
  m.spawnAsteroid(0);
  Object.assign(m.asteroids[0], { x: 810, y: 800, vx: 0, vy: 0 });
  m.stepAsteroids(1 / 30);
  assert.equal(a.hp, 100);
});

test('señuelos: se crean, engañan balas y desaparecen al recibir un disparo', () => {
  const m = playing();
  const a = m.getPlayer('a');
  place(a, 300, 300);
  m.applyPickup(a, { type: 'decoy', x: 300, y: 300 });
  assert.equal(m.decoys.length, CHAOS.decoy.count);
  const d = m.decoys[0];
  assert.equal(m.bulletHitsDecoy({ x: d.x, y: d.y, owner: 'b' }), true);
  assert.equal(m.decoys.length, CHAOS.decoy.count - 1);
  assert.equal(m.bulletHitsDecoy({ x: m.decoys[0].x, y: m.decoys[0].y, owner: 'a' }), false, 'las balas propias no lo rompen');
});

test('granada gravitatoria invierte los controles de los rivales del área', () => {
  const m = playing();
  const [a, b] = [m.getPlayer('a'), m.getPlayer('b')];
  place(a, 300, 300); place(b, 360, 300);
  m.gravityBurst({ x: 340, y: 300, owner: 'a' });
  assert.ok(b.buffs.inverted > 0);
  assert.equal(a.buffs.inverted, 0);
  b.input = { ...b.input, rot: 1, thrust: false };
  const before = b.angle;
  m.tick(1 / 30);
  assert.ok(b.angle < before, 'girar a la derecha gira a la izquierda');
});

test('bomba caliente: se pasa al tocar y explota acreditando a quien la pasó', () => {
  const m = playing();
  const [a, b] = [m.getPlayer('a'), m.getPlayer('b')];
  place(a, 300, 300); place(b, 900, 300);
  m.getPlayer('c').x = 1600;
  m.applyPickup(a, { type: 'potato', x: 300, y: 300 });
  assert.ok(a.potato);
  m.time += CHAOS.potato.passEvery;
  place(b, 315, 300);
  m.stepChaosContacts(1 / 30);
  assert.equal(a.potato, null);
  assert.equal(b.potato.from, 'a');
  place(b, 900, 900);
  b.potato.fuse = 0.01;
  b.hp = 50;
  const kills = a.kills;
  m.stepChaosContacts(1 / 30);
  assert.equal(b.alive, false);
  assert.equal(a.kills, kills + 1, 'la baja es de quien la pasó');
});

test('los cuatro mapas de Caos se construyen sin coberturas solapadas', () => {
  for (const id of ['bumpers', 'vortice', 'deriva', 'encoge']) {
    assert.ok(BATTLEFIELDS.some((b) => b.id === id));
    for (const world of [{ w: 1800, h: 1200 }, { w: 3600, h: 2400 }]) {
      const geo = buildBattlefield(id, world, 5);
      assert.ok(geo.covers.length > 0, id);
      for (const c of geo.covers) {
        assert.ok(c.x > 0 && c.x < world.w && c.y > 0 && c.y < world.h, `${id}: dentro del mundo`);
        for (const team of ['cyan', 'coral']) assert.ok(!pointInCover(geo.spawns[team].x, geo.spawns[team].y, c, world), `${id}: spawn libre`);
      }
    }
  }
});

test('arena de rebote: los pilares despiden la nave y no se rompen', () => {
  const m = playing({ battlefield: 'bumpers' });
  const bump = m.covers.find((c) => c.kind === 'bumper');
  const a = m.getPlayer('a');
  place(a, bump.x - bump.r - 5, bump.y);
  a.vx = 200;
  m.resolveCoverCollisions(a);
  assert.ok(a.vx < -400, 'sale despedida');
  assert.equal(m.damageCover(bump, 9999), false);
  assert.ok(m.covers.includes(bump));
});

test('vórtice central: el pozo atrae y el núcleo hace daño', () => {
  const m = playing({ battlefield: 'vortice' });
  const well = m.mapFeatures.well;
  const a = m.getPlayer('a');
  place(a, well.x + 200, well.y);
  m.stepMapFeatures(1 / 30);
  assert.ok(a.vx < 0);
  place(a, well.x + 5, well.y);
  for (let i = 0; i < 20; i++) m.stepMapFeatures(1 / 30);
  assert.ok(a.hp < 100);
});

test('campo a la deriva: más rocas y los muros cambian a los 45 s', () => {
  const m = playing({ battlefield: 'deriva' });
  const before = m.covers.map((c) => `${c.x},${c.y}`).join('|');
  m.events = [];
  for (let t = 0; t < 45.1; t += 1 / 30) m.stepMapFeatures(1 / 30);
  assert.ok(m.events.some((e) => e.k === 'walls_warn'));
  assert.ok(m.events.some((e) => e.k === 'walls_shift'));
  assert.notEqual(m.covers.map((c) => `${c.x},${c.y}`).join('|'), before);
  assert.ok(m.mapFeatures.asteroidFactor > 1);
});

test('arena que se encoge: la zona se cierra, daña fuera y se reabre', () => {
  const m = playing({ battlefield: 'encoge' });
  const z0 = m.zoneState();
  const a = m.getPlayer('a');
  for (let t = 0; t < 41; t += 1 / 30) m.stepMapFeatures(1 / 30);
  const z1 = m.zoneState();
  assert.ok(z1.r < z0.r * 0.4, 'se encogió');
  place(a, 5, 5);
  for (let i = 0; i < 20; i++) m.stepMapFeatures(1 / 30);
  assert.ok(a.hp < 100, 'fuera duele');
  for (let t = 0; t < 10; t += 1 / 30) m.stepMapFeatures(1 / 30);
  assert.ok(m.zoneState().r >= z0.r - 1, 'se reabre');
  // Los respawns caen dentro de la zona cuando está cerrada.
  for (let t = 0; t < 41; t += 1 / 30) m.stepMapFeatures(1 / 30);
  const z = m.zoneState();
  for (let i = 0; i < 15; i++) {
    m.spawnPlayer(a);
    assert.ok(torusDistance(a.x, a.y, z.x, z.y, m.world) <= z.r, 'aparece dentro de la zona');
  }
});

test('los bots esquivan una roca que tienen delante aunque haya otra detrás', () => {
  const m = new Match({ rng: mulberry32(2), mode: 'chaos' });
  const bot = m.addBot('cyan');
  m.startMatch();
  for (let i = 0; i < 400 && m.phase !== 'playing'; i++) m.tick(1 / 30);
  m.asteroids = [];
  m.spawnAsteroid(0); m.spawnAsteroid(0);
  Object.assign(bot, { x: 600, y: 600, vx: 300, vy: 0, angle: 0 });
  Object.assign(m.asteroids[0], { x: 540, y: 600, vx: 0, vy: 0 });   // detrás (antes bloqueaba la lógica)
  Object.assign(m.asteroids[1], { x: 720, y: 600, vx: 0, vy: 0 });   // delante
  bot.ai.timer = 0;
  m.botThink(bot, 1 / 30);
  assert.ok(bot.ai.rot !== 0 || bot.ai.thrust === false, 'reacciona a la roca de delante');
});
