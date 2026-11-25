import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../../server/match.js';
import { Room } from '../../server/room.js';
import { createDashLatch } from '../../public/js/citadel-client.js';
import { inputWireIntent } from '../../public/js/tactical-client.js';
import { sanitizeInput } from '../../shared/rules.js';
import { DT } from '../../shared/constants.js';
function fixture() {
  const m = new Match({ mode: 'koth', tactical: true, dashCooldown: 0, dashSpeed: 416 });
  const p = m.addPlayer('p', { name: 'Pilot', team: 'cyan' });
  m.startMatch(); m.phase = 'playing'; m.covers = []; m.asteroids = []; m.pads = [];
  Object.assign(p, { x: 600, y: 600, vx: 0, vy: 0, angle: 0 });
  m.drainEvents();
  const send = raw => m.setInput('p', sanitizeInput(raw));
  return { m, p, send };
}
const events = m => m.drainEvents().filter(e => e.k === 'dash');
test('un nuevo dash cancela el activo y reemplaza su dirección antes de .22s', () => {
  const { m, p, send } = fixture();
  send({ dash: 1, dashId: 1, flight: 'omni-aim', moveX: 1 });
  m.stepPlayers(DT); assert.equal(events(m).length, 1);
  send({ dash: 0 }); // Ambos paquetes entre ticks.
  send({ dash: 1, dashId: 2, flight: 'omni-aim', moveY: -1 });
  send({ dash: 0, flight: 'omni-aim', moveX: 1 });
  m.stepPlayers(DT);
  assert.equal(events(m).length, 1);
  assert.ok(Math.abs(p.dashVx) < 1e-8);
  assert.equal(p.dashVy, -416, 'la dirección capturada no se pierde con el paquete neutro');
  assert.ok(p.dashTimer > .19);
  assert.equal(p.dashCd, 0);
});
test('un mismo identificador no se ejecuta dos veces ni revive al llegar atrasado', () => {
  const { m, p, send } = fixture();
  send({ dash: 1, dashId: 2 }); m.stepPlayers(DT); events(m);
  send({ dash: 0 }); m.stepPlayers(DT);
  send({ dash: 1, dashId: 2 }); m.stepPlayers(DT);
  send({ dash: -1, dashId: 1 }); m.stepPlayers(DT);
  assert.equal(events(m).length, 0);
  assert.ok(p.dashTimer < .20);
});
test('blur o menú cancela la activación retenida', () => {
  const { m, send } = fixture();
  send({ dash: 1, dashId: 1 }); send({ dash: 0, dashId: 0 });
  m.stepPlayers(DT); assert.equal(events(m).length, 0);
});
test('derribado, muerto y lobby no almacenan una evasión para después', () => {
  for (const state of ['downed', 'dead', 'lobby']) {
    const { m, p, send } = fixture();
    if (state === 'downed') p.downed = true;
    if (state === 'dead') p.alive = false;
    if (state === 'lobby') m.phase = 'lobby';
    send({ dash: 1, dashId: 1 });
    p.downed = false; p.alive = true; m.phase = 'playing';
    m.stepPlayers(DT); assert.equal(events(m).length, 0, state);
  }
});
test('muchos comandos entre ticks conservan el último sin acumular velocidades', () => {
  const { m, p, send } = fixture();
  for (let id = 1; id <= 20; id++) send({ dash: 1, dashId: id, flight: 'omni-aim', moveX: -1 });
  m.stepPlayers(DT);
  assert.equal(events(m).length, 1);
  assert.equal(Math.hypot(p.dashVx, p.dashVy), 416);
});
test('las salas usan 20% menos impulso; Match conserva su default histórico', () => {
  assert.equal(new Match().dashSpeed, 520);
  const room = new Room({ code: 'TEST', hostId: 'p' });
  assert.equal(room.match.dashSpeed, 416);
});
test('latch conserva pulsación y dirección hasta envío exitoso, sin repetir al mantener', () => {
  const l = createDashLatch();
  const first = l.sample({ dash: 1, moveX: 1, moveY: 0, flight: 'omni-aim' }, true);
  assert.equal(first.dashId, 1);
  const delayed = l.sample({ dash: 0, moveX: 0, moveY: -1 });
  assert.equal(delayed.dashId, 1); assert.equal(delayed.moveX, 1);
  const packet = sanitizeInput(inputWireIntent(delayed, 1));
  assert.equal(packet.dashId, 1); assert.equal(packet.flight, 'omni-aim');
  l.commitWire({ dashId: 99 }); assert.equal(l.sample({ dash: 0 }).dashId, 1);
  l.commitWire(packet); assert.equal(l.sample({ dash: 0 }).dashId, undefined);
  const next = l.sample({ dash: 1, moveY: -1 }, true);
  assert.equal(next.dashId, 2); l.commitWire(next);
  assert.equal(l.sample({ dash: 1 }).dashId, undefined);
  const pulse = l.sample({ dash: 1 }, true);
  assert.equal(pulse.dashId, 3, 'soltar LB dos frames seguidos también cancela');
  l.clear(); assert.equal(l.sample({ dash: 0 }).dashId, undefined);
  assert.equal(l.sample({ dash: 1 }).dashId, 4, 'clear no reutiliza identificadores');
});
test('el token opcional rechaza valores inválidos y el cliente no puede cambiar fuerza', () => {
  for (const id of [NaN, Infinity, -1, 2.5, '3', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(sanitizeInput({ dashId: id }).dashId, undefined);
    assert.equal(inputWireIntent({ dashId: id }).dashId, undefined);
  }
  assert.equal(sanitizeInput({ dashId: 0 }).dashId, 0);
  const { m, p, send } = fixture();
  send({ dashId: 1, dash: 1, dashSpeed: 9999 }); m.stepPlayers(DT);
  assert.equal(Math.hypot(p.dashVx, p.dashVy), 416);
});
