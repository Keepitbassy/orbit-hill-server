import test from 'node:test';
import assert from 'node:assert/strict';
import { ServerProfiler, TICK_BUDGET_MS } from '../../server/profiler.js';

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
