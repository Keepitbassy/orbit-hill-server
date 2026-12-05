// Nebulosa: mapa único de Francotiradores (niebla que oculta + paneles de cristal).
import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { mulberry32, torusDistance } from '../../shared/physics.js';
import { ARENAS, FLAG, SHIP, SNIPER_DUEL } from '../../shared/constants.js';
import { coverContact, inFog, pushOutOfGlass, sniperMap, SNIPER_FOG } from '../../shared/battlefield.js';
import { spawnArea } from '../../shared/rules.js';

function playing(n = 2) {
  const m = new Match({ rng: mulberry32(7), mode: 'asteroids', tactical: true });
  for (let i = 0; i < n; i++) m.addPlayer(`p${i}`, { name: `P${i}` });
  m.startMatch();
  for (let i = 0; i < 600 && m.phase !== 'playing'; i++) m.tick(1 / 60);
  m.list().forEach((p, i) => { p.team = i % 2 ? 'coral' : 'cyan'; p.protectUntil = 0; });
  m.asteroids = [];
  m.pickups = [];
  m.drainEvents();
  return m;
}
const place = (p, x, y, angle = 0) => Object.assign(p, { x, y, vx: 0, vy: 0, angle, alive: true });

test('Nebulosa: en todas las arenas, ninguna nube cruza el borde y nada toca las zonas de aparición', () => {
  for (const world of Object.values(ARENAS)) {
    const map = sniperMap(world);
    for (const f of map.fog) {
      assert.ok(f.x - f.r * 1.12 > 0 && f.x + f.r * 1.12 < world.w && f.y - f.r * 1.12 > 0 && f.y + f.r * 1.12 < world.h, 'nube dentro del mundo');
    }
    for (const team of ['cyan', 'coral']) {
      const s = spawnArea(team, world);
      // Aparición: hasta 210 de la base (chooseSpawn) + radio de nave.
      for (const g of map.glass) assert.equal(coverContact(s.x, s.y, 210 + SHIP.radius, g, world), null, `cristal lejos del spawn ${team}`);
      assert.equal(inFog(s.x, s.y, map.fog, world), false, 'el spawn no está en la niebla');
    }
  }
});

test('Nebulosa: solo en Francotiradores; los paneles frenan la nave', () => {
  const m = playing();
  assert.ok(m.mapFeatures.sniper, 'Francotiradores usa la Nebulosa');
  const [a] = m.list();
  const g = m.mapFeatures.sniper.glass[0];
  place(a, g.x - 40, g.y, 0);
  a.vx = 400;
  for (let i = 0; i < 60; i++) m.tick(1 / 60);
  assert.ok(a.x < g.x, 'no atraviesa el cristal');
  const k = new Match({ rng: mulberry32(7), mode: 'asteroids3', tactical: true });
  assert.equal(k.mapFeatures.sniper, undefined, 'otros modos no la usan');
  const ship = { x: g.x, y: g.y, vx: 0, vy: 0 };
  pushOutOfGlass(ship, [g], SHIP.radius, m.world);
  assert.equal(coverContact(ship.x, ship.y, SHIP.radius, g, m.world), null, 'la predicción sale del panel');
});

test('Nebulosa: el rayo atraviesa el cristal; dentro de la niebla los bots no te ven hasta que disparas', () => {
  const m = playing();
  const [a, b] = m.list();
  const g = m.mapFeatures.sniper.glass[0];
  place(a, g.x - 120, g.y, 0);
  place(b, g.x + 120, g.y, Math.PI);
  m.firePlayer(a);
  assert.equal(b.lives, SNIPER_DUEL.lives - 1, 'el tiro cruzó el panel');

  const fog = m.mapFeatures.sniper.fog[0];
  const m2 = playing();
  const [c, d] = m2.list();
  place(d, fog.x, fog.y);
  place(c, fog.x - fog.r - 300, fog.y);
  assert.equal(m2.hiddenInFog(c, d), true, 'escondido en la niebla');
  assert.ok(!(m2.snapshot().ps.find((r) => r[0] === d.id)[8] & FLAG.REVEALED));
  m2.firePlayer(d);
  assert.equal(m2.hiddenInFog(c, d), false, 'disparar lo delata');
  assert.ok(m2.snapshot().ps.find((r) => r[0] === d.id)[8] & FLAG.REVEALED);
  m2.time += SNIPER_FOG.reveal + 0.01;
  assert.equal(m2.hiddenInFog(c, d), true, 'y vuelve a desaparecer');
  place(c, fog.x - SNIPER_FOG.near + 10, fog.y);
  assert.ok(torusDistance(c.x, c.y, d.x, d.y, m2.world) < SNIPER_FOG.near);
  assert.equal(m2.hiddenInFog(c, d), false, 'pegado a él sí lo ve');
});
