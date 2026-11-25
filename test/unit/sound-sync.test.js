// Sonido del disparo sincronizado: el cliente usa el MISMO perfil que el
// servidor y cada ráfaga llega como un único evento con su dueño.
import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { mulberry32 } from '../../shared/physics.js';
import { autoShotProfile, BULLET, POWERUP, CHAOS } from '../../shared/constants.js';

function chaos() {
  const m = new Match({ rng: mulberry32(9), mode: 'chaos' });
  m.addPlayer('a', { name: 'A' });
  m.startMatch();
  for (let i = 0; i < 400 && m.phase !== 'playing'; i++) m.tick(1 / 60);
  m.drainEvents();
  return m;
}

function countShots(m, p, seconds, buffs = {}) {
  Object.assign(p.buffs, buffs);
  p.input = { ...(p.input ?? {}), fire: true };
  let events = 0;
  for (let t = 0; t < seconds; t += 1 / 60) {
    for (const [k, v] of Object.entries(buffs)) p.buffs[k] = v;
    m.stepPlayers(1 / 60);
    m.bullets = [];
    for (const e of m.drainEvents()) if (e.k === 'shoot') {
      assert.equal(e.id, p.id, 'el evento dice quién disparó');
      events += 1;
    }
  }
  return events;
}

test('perfil compartido: tipo y cadencia según buffs', () => {
  assert.deepEqual([autoShotProfile({}).kind, autoShotProfile({}).cooldown], ['auto', BULLET.cooldown]);
  assert.equal(autoShotProfile({ rapid: 3 }).cooldown, POWERUP.rapidCooldown);
  assert.equal(autoShotProfile({ laser: 2 }).kind, 'laser');
  assert.equal(autoShotProfile({ ricochet: 2, rapid: 1 }).cooldown, POWERUP.rapidCooldown);
  assert.equal(autoShotProfile({ vortex: 1, laser: 1 }).kind, 'vortex', 'misma prioridad que el servidor');
  assert.equal(autoShotProfile({ spread: 1 }).shots, POWERUP.spreadCount);
  assert.equal(autoShotProfile({ chain: 1 }).cooldown, CHAOS.chain.cooldown);
});

test('el servidor dispara al ritmo del perfil (lo que oye el cliente)', () => {
  for (const buffs of [{}, { rapid: 9 }, { heavy: 9 }, { laser: 9 }, { chain: 9 }]) {
    const m = chaos();
    const p = m.getPlayer('a');
    const expected = 2 / autoShotProfile(buffs).cooldown;
    const got = countShots(m, p, 2, buffs);
    assert.ok(Math.abs(got - expected) <= 1.5, `${JSON.stringify(buffs)}: ${got} disparos, perfil ${expected.toFixed(1)}`);
  }
});

test('triple disparo: un solo evento por ráfaga con n balas', () => {
  const m = chaos();
  const p = m.getPlayer('a');
  p.buffs.spread = 5;
  m.firePlayer(p);
  const shots = m.drainEvents().filter((e) => e.k === 'shoot');
  assert.equal(shots.length, 1);
  assert.equal(shots[0].n, POWERUP.spreadCount);
  assert.equal(m.bullets.filter((b) => b.owner === p.id).length, POWERUP.spreadCount);
});
