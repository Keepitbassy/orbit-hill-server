import test from 'node:test';
import assert from 'node:assert/strict';
import { Controller, readPad } from '../../public/js/gamepad.js';
import { resolveFlightIntent } from '../../public/js/citadel-client.js';
import { inputWireIntent } from '../../public/js/tactical-client.js';
import { loadGamepadProfile, saveGamepadProfile, normalizeGamepadProfile } from '../../public/js/gamepad-profiles.js';
import { sanitizeInput } from '../../shared/rules.js';
import { stepShip } from '../../shared/physics.js';
import { SHIP, DT } from '../../shared/constants.js';
import { AIM } from '../../shared/arsenal.js';
import { Match } from '../../server/match.js';

function pad(axes = [0, 0, 0, 0], held = []) {
  return { index: 0, mapping: 'standard', connected: true, id: 'Xbox', axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: held.includes(i), value: held.includes(i) ? 1 : 0 })) };
}
const ship = () => ({ x: 500, y: 500, angle: Math.PI / 2, vx: 0, vy: 0 });
const resolve = (physical, profile = 'assteroids-aim', extra = {}) => resolveFlightIntent({
  pad: readPad(physical, profile), tacticalProfile: true, lastAimAngle: Math.PI / 2, ...extra,
});

test('profiles default safely, persist and tolerate private storage', () => {
  const values = new Map();
  const storage = { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) };
  assert.equal(loadGamepadProfile(storage), 'citadel');
  saveGamepadProfile(storage, 'assteroids-aim');
  assert.equal(loadGamepadProfile(storage), 'assteroids-aim');
  assert.equal(normalizeGamepadProfile('unknown'), 'citadel');
  assert.equal(loadGamepadProfile({ getItem() { throw Error(); } }), 'citadel');
  assert.equal(saveGamepadProfile(null, 'assteroids-turn'), 'assteroids-turn');
});

test('Assteroids left stick moves independently without aiming or changing the nose', () => {
  for (const profile of ['assteroids-turn', 'assteroids-aim']) {
    const { intent } = resolve(pad([1, 0, 0, 0]), profile);
    assert.equal(intent.aim, false);
    assert.equal(intent.thrust, false);
    const s = ship();
    for (let i = 0; i < 60; i++) stepShip(s, sanitizeInput(inputWireIntent(intent)), DT);
    assert.ok(s.x > 550);
    assert.ok(Math.abs(s.y - 500) < 1e-9);
    assert.equal(s.angle, Math.PI / 2);
  }
});

test('right stick turns in Giro and tracks all four cardinal directions in Apuntar', () => {
  const turn = resolve(pad([0, 0, 1, 0]), 'assteroids-turn');
  const s = ship(); stepShip(s, turn.intent, DT);
  assert.ok(s.angle > Math.PI / 2);
  for (const [x, y, angle] of [[1, 0, 0], [0, 1, Math.PI / 2], [-1, 0, Math.PI], [0, -1, -Math.PI / 2]]) {
    const result = resolve(pad([0, 0, x, y]));
    const vessel = ship();
    for (let i = 0; i < 120; i++) stepShip(vessel, result.intent, DT);
    assert.ok(Math.abs(Math.sin((vessel.angle - angle) / 2)) < 1e-7);
    const idle = resolve(pad(), 'assteroids-aim', { lastAimAngle: result.aimAngle });
    stepShip(vessel, idle.intent, DT);
    assert.ok(Math.abs(Math.sin((vessel.angle - angle) / 2)) < 1e-7, 'release retains last direction');
  }
});

test('Arena buttons: RT always fires, RB thrusts, LT/R3 precision, A is smoke and B bounce', () => {
  assert.equal(resolve(pad([], [7])).intent.fire, true);
  assert.equal(resolve(pad([], [7])).intent.thrust, false);
  assert.equal(resolve(pad([], [5])).intent.thrust, true);
  assert.equal(resolve(pad([], [4])).intent.fire, false);
  for (const button of [6, 11]) assert.equal(resolve(pad([], [button])).intent.precision, true);
  const p = readPad(pad([], [0]), 'assteroids-aim');
  assert.equal(p.buttons.smoke, true);
  assert.equal(p.buttons.bounce, false);
  assert.equal(p.assteroids.fire, false);
  assert.equal(readPad(pad([], [1]), 'assteroids-aim').buttons.bounce, true);
  assert.equal(resolve(pad([], [5]), 'assteroids-aim', { weapon: 'auto' }).intent.fire, false);
  assert.equal(resolve(pad([], [7]), 'assteroids-aim', { weapon: 'sniper' }).intent.sniperCharge, true);
});

test('L3 activates the authoritative boost in both Double Stick profiles', () => {
  for (const profile of ['assteroids-turn', 'assteroids-aim']) {
    const { intent } = resolve(pad([], [10]), profile);
    assert.equal(intent.boost, true);
    assert.equal(intent.thrust, false);
    assert.equal(intent.fire, false);
    assert.equal(intent.dash, 0);
    assert.equal(resolve(pad([], [5]), profile).intent.boost, false, 'RB only thrusts');
    assert.equal(resolve(pad([], [10]), profile, { mouse: { inside: true, aiming: true } }).intent.boost, false);

    const m = new Match({ mode: 'tdm', tactical: true });
    const p = m.addPlayer('p', { name: 'P', team: 'cyan' });
    m.startMatch(); m.phase = 'playing'; m.asteroids = []; m.covers = [];
    Object.assign(p, ship(), { alive: true, downed: false });
    m.setInput(p.id, sanitizeInput(inputWireIntent(intent, 1)));
    m.stepPlayers(DT);
    assert.equal(p.boostCd, SHIP.boostCooldown);
    assert.ok(p.boostTimer > 0 && Math.hypot(p.vx, p.vy) > 0, 'server applies the boost');
  }
});

test('LB press produces one directional dash, never on connect or switching profiles', () => {
  let physical = pad([1, 0, 0, 0], [4]);
  const c = new Controller(() => [physical]); c.setProfile('assteroids-aim');
  assert.equal(c.poll(0).assteroids.dashReleased, false);
  physical = pad([1, 0, 0, 0]);
  assert.equal(c.poll(16).assteroids.dashReleased, false);
  physical = pad([1, 0, 0, 0], [4]);
  assert.equal(c.poll(32).assteroids.dashReleased, true);
  assert.equal(c.poll(40).assteroids.dashReleased, false);
  c.setProfile('assteroids-turn');
  assert.equal(c.poll(48).assteroids.dashReleased, false);
  const m = new Match({ tactical: true });
  const p = m.addPlayer('p', { name: 'P', team: 'cyan' });
  p.angle = Math.PI / 2; p.input = { flight: 'omni-aim', moveX: 1, moveY: 0 };
  m.startDash(p, 1);
  assert.ok(p.dashVx > 0);
  assert.ok(Math.abs(p.dashVy) < 1e-8);
});

test('menu confirmation never leaks into smoke, firing, boost or an LB dash', () => {
  let physical = pad([1, 0, 0, 0], [0, 4, 7, 10]);
  const c = new Controller(() => [physical]); c.setProfile('assteroids-aim');
  const menu = c.poll(0); c.suppressGameplay();
  assert.equal(menu.buttons.confirm, true, 'navigation still works');
  assert.equal(menu.v2.smoke, false);
  assert.equal(menu.assteroids.fire, false);
  const held = c.poll(16);
  assert.equal(held.v2.smoke, false);
  assert.equal(held.input.boost, false);
  physical = pad(); c.poll(32);
  physical = pad([], [0]);
  assert.equal(c.poll(48).pressed.smoke, true, 'new press rearms after release');
  physical = pad();
  assert.equal(c.poll(64).assteroids.dashReleased, false);
});

test('diagonals, deadzones, malformed flight and aimed speed remain bounded', () => {
  assert.equal(resolve(pad([.1, .1, .1, .1])).intent.moveX, 0);
  assert.equal(Object.hasOwn(sanitizeInput({ flight: 'teleport', moveX: 1 }), 'flight'), false);
  assert.equal(Object.hasOwn(inputWireIntent({ flight: 'teleport' }), 'flight'), false);
  for (const aiming of [false, true]) {
    const s = ship();
    const raw = inputWireIntent({ flight: 'omni-aim', moveX: 99, moveY: 99, aim: aiming, aimAngle: 0, thrust: true, x: 99999 });
    const input = sanitizeInput(raw);
    assert.equal(input.moveX, 1);
    assert.equal(Object.hasOwn(input, 'x'), false);
    for (let i = 0; i < 600; i++) stepShip(s, input, DT);
    assert.ok(Math.hypot(s.vx, s.vy) <= (aiming ? AIM.maxSpeed : SHIP.maxSpeed) + 1e-6);
  }
});

test('downed Assteroids pilot can crawl toward the left stick without enabling combat or fast flight', () => {
  const { intent } = resolve(pad([1, 0, 0, 0], [0, 5, 6, 7, 10]), 'assteroids-aim', {
    downed: true, shipAngle: Math.PI / 2, weapon: 'sniper', smoke: true, bounce: true,
  });
  assert.equal(intent.rot, -1);
  assert.equal(intent.thrust, true);
  for (const key of ['aim', 'fire', 'smoke', 'bounce', 'boost', 'interact']) assert.equal(intent[key], false, key);
  assert.equal(intent.dash, 0);
  assert.equal(intent.flight, undefined);
  assert.equal(intent.moveX, 0);
});

test('all combat modes accept explicit omnidirectional flight; old forged aim stays inactive', () => {
  for (const mode of ['koth', 'tdm', 'ffa', 'arcade']) {
    const m = new Match({ mode, tactical: true });
    const p = m.addPlayer('p', { name: 'P', team: 'cyan' });
    m.startMatch(); m.phase = 'playing'; m.asteroids = []; m.covers = []; m.pads = [];
    Object.assign(p, ship(), { alive: true, downed: false });
    m.setInput('p', sanitizeInput({ seq: 1, flight: 'omni-aim', aimAngle: Math.PI / 2, moveX: 1, moveY: 0 }));
    for (let i = 0; i < 30; i++) m.stepPlayers(DT);
    assert.ok(p.vx > 0, mode);
    assert.ok(Math.abs(p.vy) < 1e-7, mode);
  }
});
