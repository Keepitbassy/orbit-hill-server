import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveFlightIntent } from '../../public/js/citadel-client.js';
import { TouchState } from '../../public/js/touch.js';

const padTurn = {
  assteroids: { flight: 'omni-turn', moveX: 0, moveY: 0, rot: 0, aimAngle: null, aim: false, thrust: false, fire: false, sniper: false, dashReleased: false },
  tactical: { interact: false }, v2: {}, input: { rot: 0 },
};

test('barrel roll: Q/E esquivan en Francotiradores, Knockout y Stocks (no tácticos)', () => {
  const r = resolveFlightIntent({ keys: new Set(), tacticalProfile: false, aimProfile: true, dashProfile: true, dashKeys: 1 });
  assert.equal(r.intent.dash, 1);
  const off = resolveFlightIntent({ keys: new Set(), tacticalProfile: false, dashKeys: 1 });
  assert.equal(off.intent.dash, 0, 'en FFA/arcade no hay esquiva');
});

test('con un mando conectado, el teclado conserva las teclas 1-4 y el táctil dispara y gira', () => {
  const r = resolveFlightIntent({ keys: new Set(['Digit2']), pad: padTurn, tacticalProfile: true, weapon: 'auto' });
  assert.equal(r.intent.weapon, 'plasma');
  const t = resolveFlightIntent({ keys: new Set(), pad: padTurn, tacticalProfile: true, touch: { rot: -1, fire: true, brake: true, interact: true } });
  assert.equal(t.intent.rot, -1);
  assert.equal(t.intent.fire, true);
  assert.equal(t.intent.brake, true);
  assert.equal(t.intent.interact, true);
});

test('táctil: ESQUIVA sigue a la palanca, HUMO y RESCATE se piden como botones', () => {
  const s = new TouchState();
  s.press('dash', 1);
  assert.equal(s.readTactical().dash, 1, 'palanca al centro: a la derecha');
  s.beginStick(2, -0.8, 0);
  assert.equal(s.readTactical().dash, -1, 'palanca a la izquierda: esquiva a la izquierda');
  s.press('smoke', 3);
  s.press('interact', 4);
  const r = s.readTactical();
  assert.deepEqual(Object.keys(s.read()).sort(), ['boost', 'brake', 'fire', 'rot', 'thrust'], 'read() no cambia');
  assert.equal(r.smoke, true);
  assert.equal(r.interact, true);
  s.clear();
  assert.deepEqual(s.readTactical(), { dash: 0, smoke: false, interact: false });
});
