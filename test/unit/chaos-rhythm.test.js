// Caos Orbital v0.4: cápsulas ponderadas y doradas, Pico de Energía, rachas,
// recompensa, Rebotador y Agujero negro.
import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { mulberry32 } from '../../shared/physics.js';
import { CHAOS, CHAOS_DROP_WEIGHTS, CHAOS_HAZARDS, POWERUP_TYPES, pickChaosPowerup, powerupInfo } from '../../shared/constants.js';

function playing(opts = {}) {
  const m = new Match({ rng: mulberry32(opts.seed ?? 21), mode: 'chaos', battlefield: opts.battlefield ?? 'orbit', tactical: opts.tactical ?? false });
  for (const id of opts.ids ?? ['a', 'b', 'c']) m.addPlayer(id, { name: id.toUpperCase() });
  m.startMatch();
  for (let i = 0; i < 400 && m.phase !== 'playing'; i++) m.tick(1 / 30);
  for (const p of m.list()) { p.protectUntil = 0; p.buffs.shield = 0; }
  return m;
}

test('las cápsulas nuevas están en el catálogo y tienen ficha visual', () => {
  for (const type of ['ricochet', 'vortex']) {
    assert.ok(POWERUP_TYPES.includes(type));
    assert.notEqual(powerupInfo(type).short, '?');
  }
  // Los índices de red de las cápsulas antiguas no se mueven.
  assert.equal(POWERUP_TYPES.indexOf('repair'), 0);
  assert.equal(POWERUP_TYPES.indexOf('volatile'), 15);
  for (const type of Object.keys(CHAOS_DROP_WEIGHTS)) assert.ok(POWERUP_TYPES.includes(type), type);
});

test('el sorteo ponderado hace raras las trampas y la reparación', () => {
  const rng = mulberry32(4);
  const count = {};
  for (let i = 0; i < 20000; i++) { const t = pickChaosPowerup(rng); count[t] = (count[t] ?? 0) + 1; }
  assert.ok(count.rapid > count.repair * 1.5, 'lo divertido sale más que la reparación');
  assert.ok(count.ricochet > count.jam * 3, 'las trampas son raras');
  for (let i = 0; i < 2000; i++) assert.ok(!CHAOS_HAZARDS.includes(pickChaosPowerup(rng, { noHazards: true })));
});

test('una cápsula dorada duplica la duración y repara casco', () => {
  const m = playing();
  const a = m.getPlayer('a');
  a.hp = 40;
  m.applyPickup(a, { type: 'rapid', golden: true, x: a.x, y: a.y });
  assert.equal(a.buffs.rapid, 8 * CHAOS.goldenFactor);
  assert.equal(a.hp, 40 + CHAOS.goldenRepair);
  const ev = m.events.find((e) => e.k === 'pickup' && e.id === 'a');
  assert.equal(ev?.gold, 1, 'el evento avisa de que era dorada');
  assert.equal(m.events.filter((e) => e.k === 'pickup' && e.id === 'a').length, 1, 'un solo evento de recogida');
});

test('las trampas nunca salen doradas', () => {
  const m = playing();
  m.chaosSurge = 5;
  assert.ok(!m.spawnPickup(10, 10, 'jam').golden);
  assert.ok(m.spawnPickup(10, 10, 'laser').golden, 'durante el Pico lo demás sale dorado');
});

test('el Pico de Energía llega cada minuto, dora el mapa y dura lo previsto', () => {
  const m = playing();
  m.spawnPickup(100, 100, 'shield');
  m.spawnPickup(140, 100, 'volatile');
  const dt = 1 / 30;
  for (let t = 0; t < CHAOS.surgeEvery - 0.5; t += dt) m.tick(dt);
  assert.equal(m.chaosSurge, 0, 'todavía no');
  for (let t = 0; t < 1; t += dt) m.tick(dt);
  assert.ok(m.chaosSurge > 0, 'empieza el Pico');
  const snap = m.snapshot();
  assert.ok(snap.cx[0] > 0);
  for (const pu of m.pickups) assert.equal(!!pu.golden, !CHAOS_HAZARDS.includes(pu.type), pu.type);
  for (let t = 0; t < CHAOS.surgeSeconds + 0.5; t += dt) m.tick(dt);
  assert.equal(m.chaosSurge, 0, 'y se acaba');
});

test('rachas, multibajas y recompensa con baja extra', () => {
  const m = playing({ ids: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] });
  const a = m.getPlayer('a');
  const kill = (victimId, killerId) => {
    const v = m.getPlayer(victimId);
    Object.assign(v, { alive: true, hp: 1, protectUntil: 0 });
    v.buffs.shield = 0;
    m.damagePlayer(v, 50, killerId, { x: v.x, y: v.y });
  };
  m.events = [];
  for (const v of ['b', 'c', 'd', 'e', 'f']) kill(v, 'a');
  assert.equal(a.streak, 5);
  assert.ok(m.events.some((e) => e.k === 'multi' && e.n === 2), 'doble');
  assert.ok(m.events.some((e) => e.k === 'streak' && e.id === 'a'), 'en racha a las 3');
  assert.ok(m.events.some((e) => e.k === 'bounty' && e.id === 'a'), 'recompensa a las 5');
  assert.equal(m.snapshot().cx[2], 'a', 'el snapshot publica la recompensa');
  const g = m.getPlayer('g');
  const before = g.kills;
  Object.assign(a, { alive: true, hp: 1, protectUntil: 0 });
  a.buffs.shield = 0;
  m.damagePlayer(a, 50, 'g', { x: a.x, y: a.y });
  assert.equal(g.kills, before + 1 + CHAOS.bountyBonus, 'cobrar la recompensa suma una baja extra');
  assert.equal(a.streak, 0, 'morir corta la racha');
  assert.equal(m.chaosBountyId(), null);
  assert.ok(m.events.some((e) => e.k === 'bounty_claimed' && e.id === 'g'));
});

test('el rebotador se refleja en una cobertura sin dañarla', () => {
  const m = playing({ battlefield: 'citadel', tactical: true });
  const cover = m.covers.find((c) => (c.w ?? 0) > 40 && (c.h ?? 0) > 40);
  assert.ok(cover, 'la Ciudadela tiene bloques rectangulares');
  const hp = cover.hp;
  const startX = cover.x - cover.w / 2 - 30;
  const b = { id: 999, x: startX, y: cover.y, vx: CHAOS.ricochet.speed, vy: 0, life: 1, owner: 'a', team: 'cyan', kind: 'ricochet', damage: 20, bounces: 3 };
  m.bullets = [b];
  for (let i = 0; i < 6; i++) m.tick(1 / 30);
  assert.ok(b.vx < 0, 'sale rebotado hacia atrás');
  assert.equal(b.bounces, 2);
  assert.equal(cover.hp, hp, 'la cobertura no recibe daño');
});

test('el agujero negro atrae rivales, no al dueño, y colapsa con daño en área', () => {
  const m = playing();
  const [a, b] = [m.getPlayer('a'), m.getPlayer('b')];
  Object.assign(a, { x: 500, y: 500, vx: 0, vy: 0 });
  Object.assign(b, { x: 640, y: 500, vx: 0, vy: 0, hp: 100 });
  m.getPlayer('c').x = 1500;
  m.asteroids = [];
  m.openVortex({ x: 520, y: 500, owner: 'a', team: a.team });
  m.stepVortices(1 / 30);
  assert.ok(b.vx < 0, 'el rival es atraído hacia el centro');
  assert.equal(a.vx, 0, 'el dueño no');
  b.x = 530; b.vx = 0;
  const hp = b.hp;
  for (let t = 0; t < CHAOS.vortex.duration + 0.1; t += 1 / 30) { b.x = 530; b.vx = 0; m.stepVortices(1 / 30); }
  assert.equal(m.vortices.length, 0, 'se cierra al acabar');
  assert.ok(b.hp < hp - CHAOS.vortex.collapseDamage, 'pulsos + colapso hacen daño');
  assert.ok(m.events.some((e) => e.k === 'vortex_end'));
});

test('disparar con el agujero negro lanza un proyectil que abre un vórtice', () => {
  const m = playing();
  const a = m.getPlayer('a');
  m.asteroids = [];
  for (const p of m.list()) if (p.id !== 'a') p.x = (a.x + 1200) % m.world.w;
  m.applyPickup(a, { type: 'vortex', x: a.x, y: a.y });
  assert.ok(a.buffs.vortex > 0);
  assert.equal(m.fireAuto(a), 1);
  assert.equal(m.bullets.at(-1).kind, 'vortex');
  for (let t = 0; t < CHAOS.vortex.life + 0.2; t += 1 / 30) m.tick(1 / 30);
  assert.ok(m.events.some((e) => e.k === 'vortex') || m.vortices.length > 0, 'se abrió el vórtice');
});
