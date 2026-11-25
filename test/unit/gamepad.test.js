import test from 'node:test';
import assert from 'node:assert/strict';
import { readPad, Controller, padFamily } from '../../public/js/gamepad.js';

function pad(id = 'Xbox Controller', pressed = [], axes = [0, 0], index = 0) {
  return { id, index, connected: true, mapping: 'standard', axes,
    buttons: Array.from({length: 17}, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })) };
}

test('DualSense y Xbox producen las mismas intenciones con botones estándar', () => {
  for (const id of ['Sony DualSense Wireless Controller', 'Xbox Wireless Controller']) {
    const result = readPad(pad(id, [7, 5, 4], [-0.8, 0]));
    assert.deepEqual(result.input, {rot:-1, thrust:true, brake:false, fire:true, boost:true});
    assert.equal(result.supported, true);
  }
  assert.equal(padFamily('Sony DualSense Wireless Controller'), 'PlayStation');
  assert.equal(padFamily('Xbox Wireless Controller'), 'Xbox');
});

test('la zona muerta ignora drift y los ejes inválidos quedan neutros', () => {
  assert.deepEqual(readPad(pad('', [], [0.12, -0.2])).input,
    {rot:0, thrust:false, brake:false, fire:false, boost:false});
  assert.equal(readPad(pad('', [], [NaN, Infinity])).input.rot, 0);
  assert.equal(readPad(pad('', [], [0, -0.8])).input.thrust, true);
  assert.equal(readPad(pad('', [6])).input.brake, true);
});

test('los botones de cara y la cruceta son alternativas de control', () => {
  assert.deepEqual(readPad(pad('', [0, 1, 13, 15])).input,
    {rot:1, thrust:false, brake:true, fire:true, boost:true});
});

test('los gatillos analógicos funcionan aunque pressed sea false', () => {
  const p = pad(); p.buttons[7] = {pressed:false, value:0.65};
  assert.equal(readPad(p).input.thrust, true);
});

test('mantener confirmar no repite acciones al pasar del menú a la sala', () => {
  let p = pad('', [0]);
  const c = new Controller(() => [null, p]);
  assert.equal(c.poll(0).pressed.confirm, true);
  assert.equal(c.poll(16).pressed.confirm, false);
  p = pad('', []); c.poll(32);
  p = pad('', [0]); assert.equal(c.poll(48).pressed.confirm, true);
});

test('desconectar elimina propulsión y disparo; otro mando puede tomar el control', () => {
  let pads = [pad('', [7, 5])];
  const c = new Controller(() => pads);
  assert.equal(c.poll(0).input.fire, true);
  pads = [];
  assert.deepEqual(c.poll(16).input, {rot:0, thrust:false, brake:false, fire:false, boost:false});
  pads = [null, pad('DualSense', [0], [0,0], 1)];
  assert.equal(c.poll(32).family, 'PlayStation');
  assert.equal(c.poll(48).input.fire, true);
});

test('las restricciones del navegador y mandos sin mapa no activan controles', () => {
  const c = new Controller(() => { throw new Error('SecurityError'); });
  assert.equal(c.poll(0).connected, false);
  const p = pad('', [0,7]); p.mapping = '';
  assert.equal(readPad(p).supported, false);
  assert.equal(readPad(p).input.fire, false);
});

test('la navegación tiene repetición limitada y prioriza un mando estándar', () => {
  const unknown = pad('Legacy', [], [0,0], 0); unknown.mapping = '';
  const c = new Controller(() => [unknown, pad('Xbox', [13], [0,0], 1)]);
  assert.equal(c.poll(0).family, 'Xbox');
  assert.equal(c.poll(16).move, 0);
  assert.equal(c.poll(360).move, 1);
  assert.equal(c.poll(370).move, 0);
});
