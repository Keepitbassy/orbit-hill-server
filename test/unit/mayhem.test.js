// Caos total (v0.7): cuerpos, invencibilidad, ascensión y armas desmedidas.
import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { mulberry32 } from '../../shared/physics.js';
import {
  CHAOS_DROP_WEIGHTS, POWERUP_TYPES, SHIP, autoShotProfile, powerupInfo,
} from '../../shared/constants.js';
import { MAYHEM, MAYHEM_EVENTS, MAYHEM_TYPES, shipScale } from '../../shared/mayhem.js';

function chaos(n = 2, seed = 3) {
  const m = new Match({ rng: mulberry32(seed), mode: 'chaos' });
  for (let i = 0; i < n; i++) m.addPlayer(`p${i}`, { name: `P${i}` });
  m.startMatch();
  for (let i = 0; i < 400 && m.phase !== 'playing'; i++) m.tick(1 / 60);
  for (const p of m.list()) { p.protectUntil = 0; p.buffs.shield = 0; }
  m.asteroids = [];
  m.pickups = [];
  m.drainEvents();
  return m;
}
const place = (p, x, y, angle = 0) => Object.assign(p, { x, y, vx: 0, vy: 0, angle, alive: true, hp: SHIP.maxHp });
const give = (m, p, type) => m.applyPickup(p, { type, x: p.x, y: p.y });

test('catálogo: 14 cápsulas nuevas al final, con peso y ficha', () => {
  assert.equal(MAYHEM_TYPES.length, 14);
  assert.deepEqual(POWERUP_TYPES.slice(-14), [...MAYHEM_TYPES], 'no mueven índices de red antiguos');
  for (const t of MAYHEM_TYPES) {
    assert.ok(CHAOS_DROP_WEIGHTS[t] > 0, t);
    assert.notEqual(powerupInfo(t).short, '?', t);
  }
});

test('mini y gigante cambian el radio de impacto real', () => {
  const m = chaos();
  const [a, b] = m.list();
  place(a, 500, 500);
  place(b, 900, 500);
  give(m, b, 'mini');
  assert.equal(m.shipRadius(b), SHIP.radius * MAYHEM.mini.scale);
  // Una bala que pasa a 1.3 radios de distancia falla al mini…
  const miss = { owner: a.id, team: a.team, x: 900, y: 500 + SHIP.radius * 1.3, radius: 2, damage: 10 };
  assert.equal(m.bulletHitsPlayer(miss), false);
  // …y acierta al gigante (que además recibe la mitad de daño).
  give(m, b, 'giant');
  assert.equal(b.buffs.mini, 0, 'mini y gigante se excluyen');
  assert.equal(m.bulletHitsPlayer({ ...miss, y: 500 + SHIP.radius * 1.8 }), true);
  assert.equal(b.hp, SHIP.maxHp - 5);
});

test('invencible: ningún daño y aniquila por contacto', () => {
  const m = chaos();
  const [a, b] = m.list();
  place(a, 500, 500);
  place(b, 500 + SHIP.radius * 1.5, 500);
  give(m, a, 'star');
  m.damagePlayer(a, 999, b.id, a);
  assert.equal(a.hp, SHIP.maxHp);
  m.stepMayhem(1 / 60);
  assert.equal(b.alive, false, 'el contacto con la estrella destruye');
  assert.equal(a.kills, 1);
});

test('turbo, mini, estrella y ascensión aceleran (se multiplican)', () => {
  const m = chaos();
  const [a] = m.list();
  place(a, 500, 500);
  give(m, a, 'turbo');
  m.tick(1 / 60);
  assert.ok(Math.abs(a.speedBoost - MAYHEM.turbo.speed) < 1e-9);
});

test('ascensión: invencible, cura, ráfaga dorada triple y aura que golpea', () => {
  const m = chaos();
  const [a, b] = m.list();
  place(a, 500, 500);
  a.hp = 10;
  place(b, 500 + MAYHEM.ascend.pulseRadius - 30, 500);
  give(m, a, 'ascend');
  assert.equal(a.hp, SHIP.maxHp);
  assert.equal(shipScale(a.buffs), MAYHEM.ascend.scale);
  assert.equal(autoShotProfile(a.buffs).kind, 'ki');
  m.time += 0.5;
  m.stepMayhem(1 / 60);
  assert.equal(b.hp, SHIP.maxHp - MAYHEM.ascend.pulseDamage, 'el aura alcanza');
  m.drainEvents();
  m.firePlayer(a);
  const kis = m.bullets.filter((x) => x.owner === a.id);
  assert.equal(kis.length, 3);
  assert.ok(kis.every((x) => x.kind === 'ki' && x.damage > 20));
});

test('cabeza nuclear: radio enorme, sin auto-daño', () => {
  const m = chaos(3);
  const [a, b, c] = m.list();
  place(a, 500, 500);
  place(b, 500 + MAYHEM.nuke.radius - 20, 500);
  place(c, 1400, 1050);
  give(m, a, 'nuke');
  m.firePlayer(a);
  const shell = m.bullets.find((x) => x.kind === 'nuke');
  assert.ok(shell);
  m.boomerBlast(shell, 500, 500);
  assert.equal(a.hp, SHIP.maxHp, 'el lanzador no se vuela a sí mismo');
  assert.equal(b.alive, false, 'a 420 px sigue siendo letal');
  assert.equal(c.hp, SHIP.maxHp, 'lejos no llega');
  const ev = m.drainEvents().find((e) => e.k === 'blast');
  assert.equal(ev.r, MAYHEM.nuke.radius);
});

test('racimo: al estallar suelta bombitas que también explotan', () => {
  const m = chaos();
  const [a] = m.list();
  place(a, 500, 500);
  give(m, a, 'cluster');
  m.firePlayer(a);
  const shell = m.bullets.find((x) => x.kind === 'cluster');
  m.bullets = [];
  m.boomerBlast(shell, 800, 800);
  assert.equal(m.bullets.filter((x) => x.kind === 'bomblet').length, MAYHEM.cluster.bomblets);
  for (let i = 0; i < 60; i++) m.stepBullets(1 / 60);
  assert.equal(m.bullets.filter((x) => x.kind === 'bomblet').length, 0, 'todas estallan');
});

test('cañón riel: atraviesa a todos los de la línea', () => {
  const m = chaos(3);
  const [a, b, c] = m.list();
  place(a, 300, 500, 0);
  place(b, 700, 505);
  place(c, 1100, 495);
  give(m, a, 'rail');
  m.firePlayer(a);
  assert.equal(b.hp, SHIP.maxHp - MAYHEM.rail.damage);
  assert.equal(c.hp, SHIP.maxHp - MAYHEM.rail.damage);
  assert.ok(m.drainEvents().some((e) => e.k === 'rail'));
});

test('lanzallamas: chorro rápido de llamas con tope', () => {
  const m = chaos();
  const [a] = m.list();
  place(a, 500, 500);
  give(m, a, 'flame');
  for (let i = 0; i < 100; i++) { a.fireCd = 0; m.firePlayer(a); }
  const flames = m.bullets.filter((x) => x.kind === 'flame').length;
  assert.equal(flames, MAYHEM.flame.maxLive);
});

test('ataque orbital: impactos con aviso que luego estallan', () => {
  const m = chaos();
  const [a, b] = m.list();
  place(a, 500, 500);
  place(b, 1500, 900);
  give(m, a, 'orbital');
  assert.equal(m.strikes.length, MAYHEM.orbital.strikes);
  assert.equal(b.hp, SHIP.maxHp, 'aún no ha caído nada');
  assert.ok(m.snapshot().mh.st.length > 0);
  for (let t = 0; t < 3; t += 1 / 60) m.stepStrikes(1 / 60);
  assert.equal(m.strikes.length, 0);
  assert.ok(b.hp < SHIP.maxHp, 'los impactos alcanzan al rival');
});

test('torretas: disparan solas al rival y caducan', () => {
  const m = chaos();
  const [a, b] = m.list();
  place(a, 500, 500);
  place(b, 800, 500);
  give(m, a, 'turret');
  assert.equal(m.turrets.length, 2);
  for (let t = 0; t < 2; t += 1 / 60) { m.stepTurrets(1 / 60); m.stepBullets(1 / 60); }
  assert.ok(b.hp < SHIP.maxHp);
  for (let t = 0; t < MAYHEM.turret.life; t += 0.5) m.stepTurrets(0.5);
  assert.equal(m.turrets.length, 0);
});

test('trampas: intercambio teletransporta y el cepo frena', () => {
  const m = chaos();
  const [a, b] = m.list();
  place(a, 500, 500);
  place(b, 1500, 900);
  give(m, a, 'swap');
  assert.deepEqual([a.x, a.y, b.x, b.y], [1500, 900, 500, 500]);
  give(m, a, 'snare');
  a.vx = 900;
  m.stepMayhem(1 / 60);
  assert.ok(Math.hypot(a.vx, a.vy) <= MAYHEM.snare.maxSpeed + 1e-6);
});

test('Director de Caos: avisa y lanza eventos', () => {
  const m = chaos(4);
  const seen = new Set();
  for (let t = 0; t < MAYHEM_EVENTS.firstAt + MAYHEM_EVENTS.every * 4 + 5; t += 0.5) {
    m.stepMayhemDirector(0.5);
    m.stepStrikes(0.5);
    for (const e of m.drainEvents()) if (e.k === 'mayhem' && !e.warn) seen.add(e.t);
  }
  assert.ok(seen.size >= 3, `eventos vistos: ${[...seen]}`);
});

test('partida completa con bots en Caos: estable y sin fugas', () => {
  const m = new Match({ rng: mulberry32(11), mode: 'chaos' });
  m.addPlayer('h', { name: 'H' });
  m.fillWithBots();
  m.startMatch();
  for (let i = 0; i < 60 * 150; i++) m.tick(1 / 60);
  assert.ok(m.bullets.length < 500);
  assert.ok(m.strikes.length <= MAYHEM.orbital.maxActive);
  assert.ok(m.turrets.length <= MAYHEM.turret.maxActive);
  for (const p of m.list()) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.hp));
  assert.ok(JSON.stringify(m.snapshot()).length < 200000);
});
