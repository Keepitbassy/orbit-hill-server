import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameServer } from '../../server/server.js';
import { TestClient, sleep } from '../helpers/client.js';
import { readPad } from '../../public/js/gamepad.js';
import { resolveFlightIntent } from '../../public/js/citadel-client.js';
import { inputWireIntent } from '../../public/js/tactical-client.js';
import { DT } from '../../shared/constants.js';

test('Assteroids controller intent survives WebSocket sanitation and moves the authoritative ship independently', async () => {
  const server = createGameServer({ port: 0, autoTick: false });
  const { port } = await server.listen();
  const client = await new TestClient(`ws://127.0.0.1:${port}`, 'Profile').open();
  try {
    client.send({ t: 'create', name: 'Profile', mode: 'tdm', battlefield: 'citadel' });
    const welcome = await client.waitFor('welcome');
    const room = server.manager.getRoom(welcome.code);
    room.startMatch();
    const m = room.match;
    m.phase = 'playing'; m.countdown = 0; m.asteroids = []; m.covers = []; m.pads = [];
    const p = m.getPlayer(welcome.id);
    Object.assign(p, { x: 600, y: 600, angle: -Math.PI / 2, vx: 0, vy: 0, alive: true, downed: false });
    const physical = { index: 0, id: 'DualSense', connected: true, mapping: 'standard', axes: [1, 0, 0, -1],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    const { intent } = resolveFlightIntent({ pad: readPad(physical, 'assteroids-aim'), tacticalProfile: true, lastAimAngle: 0 });
    client.send(inputWireIntent(intent, 1));
    await sleep(30);
    assert.equal(p.input.flight, 'omni-aim');
    assert.equal(p.input.aim, false);
    assert.equal(p.input.moveX, 1);
    assert.equal(p.input.thrust, false);
    for (let i = 0; i < 30; i++) m.stepPlayers(DT);
    assert.ok(p.x > 620, 'left stick moves right even with the nose pointing up');
    assert.ok(Math.abs(p.y - 600) < 1e-6);
    assert.ok(Math.abs(p.angle + Math.PI / 2) < 1e-6);
    client.send(inputWireIntent({}, 2));
    await sleep(30);
    assert.equal(p.input.flight, undefined, 'omission returns to the original flight profile');
    assert.equal(p.input.moveX, 0);
    assert.equal(p.input.fire, false);
  } finally {
    await client.close();
    await server.close();
  }
});
