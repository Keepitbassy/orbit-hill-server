import test from 'node:test';
import assert from 'node:assert/strict';
import { ServerProfiler, TICK_BUDGET_MS } from '../../server/profiler.js';
import { nearbyIncidents } from '../../public/js/net.js';

test('el perfilador solo conserva incidentes durante una sesión de diagnóstico', () => {
  const profiler = new ServerProfiler();
  try {
    assert.equal(profiler.active, false);
    profiler.request();
    const timings = {};
    profiler.measure('physics', () => {}, timings);
    profiler.finishTick({ tickMs: TICK_BUDGET_MS + 1, timerDelayMs: 0, timings, rooms: 1, connections: 2 });
    const debug = profiler.snapshot({ tickMs: 1, timerDelayMs: 0, tickHz: 60, maxTickMs: 1, maxTimerDelayMs: 0, buffered: 0, connections: 2 });
    assert.equal(debug.budgetMs, 16.67);
    assert.equal(debug.incidents.length, 1);
    assert.equal(debug.incidents[0].rooms, 1);
    assert.ok(typeof debug.incidents[0].at === 'number');
  } finally { profiler.close(); }
});

test('la correlación usa el reloj del servidor y solo incluye incidentes dentro del RTT', () => {
  const debug = { serverTime: 10000, incidents: [{ at: 9899 }, { at: 9900 }, { at: 10000 }, { at: 10001 }] };
  assert.deepEqual(nearbyIncidents(debug, 100).map(i => i.at), [9900, 10000]);
  assert.deepEqual(nearbyIncidents({}, 100), []);
});

test('detener el perfilador desactiva el monitor y permite reactivarlo', () => {
  const profiler = new ServerProfiler();
  try {
    profiler.request();
    assert.equal(profiler.eventLoopEnabled, true);
    profiler.stop();
    assert.equal(profiler.active, false);
    assert.equal(profiler.eventLoopEnabled, false);
    profiler.request();
    assert.equal(profiler.eventLoopEnabled, true);
  } finally { profiler.close(); }
});

test('event loop publica una muestra tras una ventana de observación', async () => {
  const profiler = new ServerProfiler();
  try {
    profiler.request();
    await new Promise(resolve => setTimeout(resolve, 1100));
    profiler.finishTick({ tickMs: 0, timerDelayMs: 0, timings: {}, rooms: 0, connections: 0 });
    const sample = profiler.snapshot({}).eventLoop;
    assert.ok(sample.maxMs > 0);
    assert.ok(sample.meanMs > 0);
  } finally { profiler.close(); }
});
