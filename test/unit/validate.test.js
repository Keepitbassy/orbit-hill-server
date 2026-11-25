// Tests unitarios de validación de entrada y límites de mensajes.
import test from 'node:test';
import assert from 'node:assert/strict';

import { RateLimiter, parseClientFrame, isKnownMessage, CLIENT_MESSAGE_TYPES } from '../../server/validate.js';
import { NET } from '../../shared/constants.js';

test('el limitador de ritmo permite la ráfaga y luego corta', () => {
  const rl = new RateLimiter({ rate: 10, burst: 5 });
  let allowed = 0;
  for (let i = 0; i < 20; i++) if (rl.take(1000)) allowed++;
  assert.equal(allowed, 5, 'solo la ráfaga inicial pasa');
  assert.equal(rl.rejected, 15);

  // Pasado un segundo se recargan tokens, pero nunca por encima de la ráfaga.
  let second = 0;
  for (let i = 0; i < 20; i++) if (rl.take(2000)) second++;
  assert.equal(second, 5, 'la recarga está limitada por la ráfaga');
  assert.ok(rl.rejected > 15);
});

test('el limitador de ritmo es estable con saltos de tiempo grandes', () => {
  const rl = new RateLimiter({ rate: 90, burst: 140 });
  assert.equal(rl.take(0), true);
  let n = 0;
  for (let i = 0; i < 200; i++) if (rl.take(60000)) n++;
  assert.ok(n <= 140, `no debe exceder la ráfaga, obtuvo ${n}`);
});

test('parseClientFrame acepta JSON válido y rechaza basura', () => {
  assert.deepEqual(parseClientFrame('{"t":"input","rot":1}'), { t: 'input', rot: 1 });
  assert.equal(parseClientFrame('no es json'), null);
  assert.equal(parseClientFrame(''), null);
  assert.equal(parseClientFrame('[]'), null, 'los arrays no son mensajes');
  assert.equal(parseClientFrame('"texto"'), null);
  assert.equal(parseClientFrame('{"rot":1}'), null, 'sin tipo no es válido');
  assert.equal(parseClientFrame(Buffer.from('{"t":"input"}'), true), null, 'binario rechazado');
  assert.deepEqual(parseClientFrame(Buffer.from('{"t":"input"}'), false), { t: 'input' });
});

test('parseClientFrame rechaza mensajes gigantes (límite de tamaño)', () => {
  const big = JSON.stringify({ t: 'chat', text: 'x'.repeat(NET.maxMessageBytes + 50) });
  assert.equal(parseClientFrame(big), null);
  const ok = JSON.stringify({ t: 'chat', text: 'x'.repeat(10) });
  assert.ok(parseClientFrame(ok));
});

test('solo pasan los tipos de mensaje conocidos', () => {
  for (const t of CLIENT_MESSAGE_TYPES) assert.equal(isKnownMessage({ t }), true, `${t} debería ser válido`);
  assert.equal(isKnownMessage({ t: 'hackear' }), false);
  assert.equal(isKnownMessage({ t: 42 }), false);
  assert.equal(isKnownMessage(null), false);
  assert.equal(isKnownMessage('input'), false);
});

test('un mensaje con campos extra no rompe la validación', () => {
  const msg = parseClientFrame(JSON.stringify({ t: 'input', rot: 1, x: 99999, hp: 9999, score: 9999 }));
  assert.ok(msg);
  assert.equal(msg.t, 'input');
  // El saneado posterior descarta todo lo que no sea control.
  assert.equal(typeof msg.hp, 'number');
});
