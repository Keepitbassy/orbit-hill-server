import test from 'node:test';
import assert from 'node:assert/strict';
import { SnapshotBuffer } from '../../public/js/motion.js';

// Snapshot cada 3 ticks (20 Hz) de una nave que avanza 1 px por ms de servidor.
const snap = (tk) => ({ tk, x: tk * 1000 / 60 });
const xAt = (buf, now) => {
  const s = buf.sample(now);
  return s.a.data.x + (s.b.data.x - s.a.data.x) * s.t;
};

test('con llegadas irregulares el dibujo nunca va hacia atrás', () => {
  const buf = new SnapshotBuffer({ tickRate: 60, baseDelay: 95 });
  let rand = 7;
  const rnd = () => ((rand = (rand * 16807) % 2147483647) / 2147483647);
  // Llegadas: 30 ms de base + hasta 200 ms de retraso, sin desordenarse.
  const arrivals = [];
  let last = 0;
  for (let k = 0; k < 200; k++) {
    const sent = k * 50;
    last = Math.max(last, sent + 30 + rnd() * 200);
    arrivals.push([last, snap(k * 3)]);
  }
  let i = 0, prev = -Infinity, backward = 0;
  for (let now = 0; now < 10000; now += 16) {
    while (i < arrivals.length && arrivals[i][0] <= now) buf.push(arrivals[i][1], arrivals[i++][0]);
    if (!buf.latest) continue;
    const x = xAt(buf, now);
    if (x < prev - 1e-6) backward++;
    prev = Math.max(prev, x);
  }
  assert.equal(backward, 0);
  assert.ok(buf.delay > 95, 'el colchón crece con la red irregular');
  assert.ok(buf.delay <= 260);
});

test('con red estable el movimiento es continuo y el colchón se queda en la base', () => {
  const buf = new SnapshotBuffer({ tickRate: 60, baseDelay: 95 });
  let k = 0, prev = null, maxStep = 0, minStep = Infinity;
  for (let now = 0; now < 4000; now += 16) {
    while (k * 50 + 40 <= now) { buf.push(snap(k * 3), k * 50 + 40); k++; }
    if (!buf.latest || now < 500) continue;
    const x = xAt(buf, now);
    if (prev !== null) { maxStep = Math.max(maxStep, x - prev); minStep = Math.min(minStep, x - prev); }
    prev = x;
  }
  assert.ok(minStep > 10 && maxStep < 22, `paso por cuadro estable (16 px): ${minStep}..${maxStep}`);
  assert.equal(Math.round(buf.delay), 95);
});

test('partida nueva (tick reiniciado), duplicados y snapshots sin tk', () => {
  const buf = new SnapshotBuffer();
  assert.equal(buf.push({ x: 1 }, 0), false, 'sin tk no entra');
  assert.equal(buf.sample(0), null);
  assert.ok(buf.push(snap(3000), 100));
  assert.equal(buf.push(snap(3000), 120), false, 'duplicado');
  assert.ok(buf.push(snap(3), 200), 'tick reiniciado = partida nueva');
  assert.equal(buf.snaps.length, 1);
  assert.equal(buf.sample(250).t, 0);
});
