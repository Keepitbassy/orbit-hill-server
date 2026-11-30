import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../../server/match.js';
import { computeAwards, emptyStats, mvpScore } from '../../server/awards.js';

const P = (id, extra = {}) => ({ id, name: id.toUpperCase(), team: 'cyan', bot: false, color: '#3ff2ff', ...extra });

test('MVP y premios a partir de estadísticas', () => {
  const stats = new Map([
    ['a', { ...emptyStats(), kills: 9, deaths: 2, damage: 900, longShot: 1200, bestMulti: 3 }],
    ['b', { ...emptyStats(), kills: 3, deaths: 7, damage: 300, rescues: 2, hill: 40 }],
  ]);
  const aw = computeAwards([P('a'), P('b', { team: 'coral' })], stats, { mode: 'koth' });
  assert.equal(aw.mvp.id, 'a');
  assert.equal(aw.mvp.score, mvpScore(stats.get('a')));
  const by = Object.fromEntries(aw.list.map((x) => [x.k, x.id]));
  assert.equal(by.sniper, 'a');
  assert.equal(by.multi, 'a');
  assert.equal(by.rescue, 'b');
  assert.equal(by.hill, 'b');
  assert.equal(by.deaths, 'b');
  assert.equal(aw.play.k, 'multi', 'triple baja = jugada de la partida');
});

test('sin juego no hay MVP', () => {
  const aw = computeAwards([P('a')], new Map([['a', emptyStats()]]), { mode: 'ffa' });
  assert.equal(aw.mvp, null);
  assert.deepEqual(aw.list, []);
});

test('la partida cuenta bajas, multibajas y rachas y publica el resumen al terminar', () => {
  const m = new Match({ mode: 'ffa', seed: 5 });
  const a = m.addPlayer('a', { name: 'A', team: 'f0', slot: 1 });
  const b = m.addPlayer('b', { name: 'B', team: 'f1', slot: 2 });
  m.startMatch();
  while (m.phase !== 'playing') m.tick(1 / 60);
  for (let i = 0; i < 3; i++) {
    b.alive = true; b.downed = false; b.protectUntil = 0;
    m.finalDeath(b, a.id);
    m.time += 1;
  }
  const s = m.stats.get('a');
  assert.equal(s.kills, 3);
  assert.equal(s.bestMulti, 3, 'tres bajas en menos de 4 s');
  assert.equal(m.stats.get('b').deaths, 3);
  assert.ok(m.drainEvents().some((e) => e.k === 'multi' && e.n === 3));
  m.endMatch(null, 'test', 'a');
  assert.equal(m.awards.mvp.id, 'a');
  assert.ok(m.snapshot().aw, 'el resumen viaja en el snapshot de la pausa final');
});
