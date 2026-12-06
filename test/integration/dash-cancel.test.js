import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameServer } from '../../server/server.js';
import { TestClient, sleep } from '../helpers/client.js';
import { inputWireIntent } from '../../public/js/tactical-client.js';
import { DT } from '../../shared/constants.js';
test('WebSocket: pulsaciones rápidas cancelan el dash activo sin perder dirección', async () => {
  const server = createGameServer({ port: 0, autoTick: false });
  const { port } = await server.listen();
  const client = await new TestClient(`ws://127.0.0.1:${port}`, 'Dash').open();
  try {
    client.send({ t: 'create', name: 'Dash', mode: 'koth', battlefield: 'citadel' });
    const welcome = await client.waitFor('welcome');
    const room = server.manager.getRoom(welcome.code);
    room.startMatch(); const m = room.match;
    m.dashCooldown = 0; // la cancelación aplica cuando la sala no tiene espera
    m.phase = 'playing'; m.covers = []; m.asteroids = []; m.pads = [];
    const p = m.getPlayer(welcome.id);
    Object.assign(p, { x: 600, y: 600, vx: 0, vy: 0, alive: true, downed: false });
    client.send(inputWireIntent({ dash: 1, dashId: 1, flight: 'omni-aim', moveX: 1 }, 1));
    await sleep(30); m.stepPlayers(DT); m.drainEvents();
    assert.equal(p.dashVx, 416);
    client.send(inputWireIntent({ dash: 0 }, 2));
    client.send(inputWireIntent({ dash: 1, dashId: 2, flight: 'omni-aim', moveY: -1 }, 3));
    client.send(inputWireIntent({ dash: 0 }, 4));
    await sleep(30); m.stepPlayers(DT);
    assert.equal(p.dashVy, -416);
    assert.ok(Math.abs(p.dashVx) < 1e-8);
    assert.equal(m.drainEvents().filter(e => e.k === 'dash').length, 1);
  } finally { await client.close(); await server.close(); }
});
