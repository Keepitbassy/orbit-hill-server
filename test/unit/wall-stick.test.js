// Esquiva contra la pared: se pega, recarga la esquiva y se despega reflejada.
import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { mulberry32 } from '../../shared/physics.js';
import { DT } from '../../shared/constants.js';
import { TACTICAL } from '../../shared/tactical.js';
import { sanitizeInput } from '../../shared/rules.js';

function setup() {
  const m = new Match({ rng: mulberry32(5), seed: 5, mode: 'koth', tactical: true, dashCooldown: 1.5 });
  m.addPlayer('h1', { name: 'H', team: 'cyan' });
  m.startMatch();
  m.countdown = 0;
  m.tick(DT);
  m.asteroids = [];
  m.pickups = [];
  m.pads = [];
  m.respawnTimer = -1e6;
  const p = m.getPlayer('h1');
  p.protectUntil = 0;
  // Una pared vertical a la derecha de la nave.
  m.covers = [{ id: 'w', x: 700, y: 600, w: 40, h: 400, r: 205, hp: 1e9, kind: 'wall' }];
  Object.assign(p, { x: 640, y: 600, vx: 0, vy: 0, angle: 0, alive: true, downed: false });
  m.drainEvents();
  return { m, p };
}
const send = (m, seq, fields) => m.setInput('h1', sanitizeInput({ seq, rot: 0, thrust: false, fire: false, boost: false, ...fields }));

test('esquivar contra una pared pega la nave y reinicia la espera', () => {
  const { m, p } = setup();
  send(m, 1, { dash: 1, dashX: 1, dashY: 0, dashId: 1 });
  let stuck = false;
  for (let i = 0; i < 20 && !stuck; i++) { m.tick(DT); stuck = !!p.wallStick; }
  assert.ok(stuck, 'se pegó a la pared');
  assert.equal(p.dashCd, 0, 'la esquiva quedó lista otra vez');
  assert.ok(m.drainEvents().some((e) => e.k === 'wallstick'), 'evento para efectos');

  // Mientras está pegada no se desliza (aunque gire).
  send(m, 2, { rot: 1 });
  const x = p.x;
  const y = p.y;
  for (let i = 0; i < 10; i++) m.tick(DT);
  assert.ok(Math.hypot(p.x - x, p.y - y) < 0.5, 'quieta en la pared');

  // Esquivar otra vez hacia el muro la despega reflejada (rebote).
  send(m, 3, { dash: 1, dashX: 1, dashY: 0, dashId: 2 });
  m.tick(DT);
  assert.equal(p.wallStick, null);
  assert.ok(p.dashVx < 0, 'sale despedida hacia fuera del muro');
  assert.ok(p.dashCd > 0, 'la nueva esquiva sí gasta la espera');
});

test('la pared suelta la nave al acelerar o al agotarse el tiempo; rozarla de lado no pega', () => {
  const { m, p } = setup();
  send(m, 1, { dash: 1, dashX: 1, dashY: 0, dashId: 1 });
  for (let i = 0; i < 20 && !p.wallStick; i++) m.tick(DT);
  assert.ok(p.wallStick);
  send(m, 2, { thrust: true });
  m.tick(DT);
  assert.equal(p.wallStick, null, 'acelerar la suelta');

  const b = setup();
  send(b.m, 1, { dash: 1, dashX: 1, dashY: 0, dashId: 1 });
  for (let i = 0; i < 20 && !b.p.wallStick; i++) b.m.tick(DT);
  send(b.m, 2, {});
  for (let i = 0; i < Math.ceil(TACTICAL.wallStick.hold / DT) + 2; i++) b.m.tick(DT);
  assert.equal(b.p.wallStick, null, 'se suelta sola');

  const c = setup();
  Object.assign(c.p, { x: 668, y: 380 }); // junto a la esquina superior
  send(c.m, 1, { dash: 1, dashX: 0, dashY: 1, dashId: 1 });
  for (let i = 0; i < 20; i++) c.m.tick(DT);
  assert.equal(c.p.wallStick, null, 'deslizarse a lo largo del muro no pega');
});

test('una pulsación hecha justo antes de tocar la pared rebota al instante (no se pierde)', () => {
  const { m, p } = setup();
  send(m, 1, { dash: 1, dashX: 1, dashY: 0, dashId: 1 });
  m.tick(DT);
  // Segunda pulsación mientras la primera esquiva aún viaja (espera > 0).
  send(m, 2, { dash: 1, dashX: 1, dashY: 0, dashId: 2 });
  assert.ok(p.dashCd > 0, 'todavía en espera al pulsar');
  let stuckTicks = 0;
  let rebounded = false;
  for (let i = 0; i < 15 && !rebounded; i++) {
    m.tick(DT);
    if (p.wallStick) stuckTicks++;
    if (p.dashVx < 0) rebounded = true;
  }
  assert.ok(rebounded, 'salió rebotada de la pared');
  assert.ok(stuckTicks <= 1, `pegada solo un instante: ${stuckTicks} ticks`);
});

test('una pulsación vieja no dispara una esquiva sorpresa al acabar la espera', () => {
  const { m, p } = setup();
  m.covers = [];
  send(m, 1, { dash: 1, dashX: 0, dashY: 1, dashId: 1 });
  m.tick(DT);
  m.drainEvents();
  send(m, 2, { dash: 1, dashX: 0, dashY: 1, dashId: 2 });
  const dashes = [];
  for (let i = 0; i < 120; i++) { m.tick(DT); dashes.push(...m.drainEvents().filter((e) => e.k === 'dash')); }
  assert.equal(dashes.length, 0, 'la pulsación caducó durante la espera');
  assert.equal(p.pendingDash, null);
});
