import test from 'node:test';
import assert from 'node:assert/strict';
import { serverGuideAngle } from '../../public/js/motion.js';

test('mira usa el ángulo confirmado y admite latencia de 130 ms', () => {
  const row = ['p1', 'cyan', 0, 0, 0, 0, 1.2, 100, 1];
  assert.equal(serverGuideAngle(row, 130, 1), 1.2);
  assert.equal(serverGuideAngle(row, 350, 1), 1.2);
});

test('mira se oculta si la muestra es obsoleta, inválida o la nave no vive', () => {
  assert.equal(serverGuideAngle(['p1', 0, 0, 0, 0, 0, 1, 0, 1], 351, 1), null);
  assert.equal(serverGuideAngle(['p1', 0, 0, 0, 0, 0, 1, 0, 0], 20, 1), null);
  assert.equal(serverGuideAngle(null, 20, 1), null);
  assert.equal(serverGuideAngle(['p1', 0, 0, 0, 0, 0, NaN, 0, 1], 20, 1), null);
});
