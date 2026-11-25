// Tests unitarios de las reglas puras de juego.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  sanitizeName,
  sanitizeRoomCode,
  sanitizeChat,
  sanitizeInput,
  countInHill,
  hillState,
  applyHillScore,
  teamCounts,
  canChooseTeam,
  suggestedTeam,
  checkWin,
  chooseSpawn,
} from '../../shared/rules.js';
import { HILL, SCORE_TO_WIN, TEAM_SIZE, WORLD, NET } from '../../shared/constants.js';

const ship = (team, x, y, alive = true) => ({ team, x, y, alive });

test('sanitizeName limpia y limita el nombre', () => {
  assert.equal(sanitizeName('  Vega  '), 'Vega');
  assert.equal(sanitizeName('<script>x</script>'), 'scriptx/script');
  assert.equal(sanitizeName(''), null);
  assert.equal(sanitizeName(42), null);
  assert.equal(sanitizeName('a'.repeat(60)).length, NET.maxNameLength);
});

test('sanitizeRoomCode acepta solo A-Z0-9 de largo razonable', () => {
  assert.equal(sanitizeRoomCode(' ab12 '), 'AB12');
  assert.equal(sanitizeRoomCode('a1-b2c3!'), 'A1B2C3');
  assert.equal(sanitizeRoomCode('ab'), null);
  assert.equal(sanitizeRoomCode('ABCDEFGH'), null);
  assert.equal(sanitizeRoomCode(null), null);
});

test('sanitizeChat elimina control y limita longitud', () => {
  assert.equal(sanitizeChat('hola\u0000  mundo'), 'hola mundo');
  assert.equal(sanitizeChat('   '), null);
  assert.equal(sanitizeChat('x'.repeat(400)).length, NET.maxChatLength);
});

test('sanitizeInput normaliza y rechaza basura', () => {
  assert.deepEqual(sanitizeInput({ seq: 4.9, rot: 9, thrust: 1, fire: 'si', boost: 0 }), {
    seq: 4,
    rot: 1,
    thrust: false,
    brake: false,
    fire: false,
    boost: false,
  });
  assert.deepEqual(sanitizeInput({ seq: -3, rot: -5, thrust: true, brake: true, fire: true, boost: true }), {
    seq: 0,
    rot: -1,
    thrust: true,
    brake: true,
    fire: true,
    boost: true,
  });
  assert.equal(sanitizeInput(null), null);
  assert.equal(sanitizeInput('texto'), null);
});

test('countInHill cuenta solo naves vivas dentro del radio', () => {
  const inside = { x: HILL.x + 10, y: HILL.y };
  const edge = { x: HILL.x + HILL.radius - 1, y: HILL.y };
  const outside = { x: HILL.x + HILL.radius + 40, y: HILL.y };
  const players = [ship('cyan', inside.x, inside.y), ship('cyan', edge.x, edge.y), ship('coral', outside.x, outside.y), ship('coral', inside.x, inside.y, false)];
  const counts = countInHill(players);
  assert.equal(counts.cyan, 2);
  assert.equal(counts.coral, 0, 'la nave muerta no cuenta');
});

test('hillState distingue libre, dominada y disputada', () => {
  assert.equal(hillState({ cyan: 0, coral: 0 }), 'idle');
  assert.equal(hillState({ cyan: 2, coral: 0 }), 'cyan');
  assert.equal(hillState({ cyan: 0, coral: 1 }), 'coral');
  assert.equal(hillState({ cyan: 1, coral: 1 }), 'contested');
  assert.equal(hillState({ cyan: 3, coral: 2 }), 'contested');
});

test('applyHillScore suma solo cuando un equipo domina sin enemigos', () => {
  const score = { cyan: 0, coral: 0 };
  let r = applyHillScore(score, { cyan: 1, coral: 0 }, 0.5);
  assert.equal(r.team, 'cyan');
  assert.equal(score.cyan, HILL.pointsPerSecond * 0.5);
  assert.equal(score.coral, 0);

  const before = score.coral;
  r = applyHillScore(score, { cyan: 1, coral: 1 }, 1);
  assert.equal(r.state, 'contested');
  assert.equal(score.coral, before, 'disputada no puntúa para nadie');
  assert.equal(score.cyan, HILL.pointsPerSecond * 0.5, 'cyan tampoco suma en disputa');

  applyHillScore(score, { cyan: 0, coral: 2 }, 1);
  assert.equal(score.coral, HILL.pointsPerSecond, 'coral suma con la colina limpia');

  applyHillScore(score, { cyan: 0, coral: 0 }, 5);
  assert.equal(score.coral, HILL.pointsPerSecond, 'colina vacía no puntúa');
});

test('teamCounts separa humanos y bots', () => {
  const players = [
    { team: 'cyan', bot: false },
    { team: 'cyan', bot: true },
    { team: 'coral', bot: false },
    { team: 'coral', bot: true },
    { team: 'coral', bot: true },
  ];
  const c = teamCounts(players);
  assert.deepEqual(c.humans, { cyan: 1, coral: 1 });
  assert.deepEqual(c.bots, { cyan: 1, coral: 2 });
  assert.equal(c.humanTotal, 2);
});

test('canChooseTeam rechaza equipos llenos de humanos y equipos inválidos', () => {
  const full = Array.from({ length: TEAM_SIZE }, () => ({ team: 'cyan', bot: false }));
  assert.equal(canChooseTeam(full, 'cyan').ok, false);
  assert.equal(canChooseTeam(full, 'cyan').reason, 'equipo_lleno');
  assert.equal(canChooseTeam(full, 'coral').ok, true);
  assert.equal(canChooseTeam(full, 'verde').ok, false);
  // Un equipo lleno de bots sí admite humanos (los bots son reemplazables).
  const bots = Array.from({ length: TEAM_SIZE }, () => ({ team: 'cyan', bot: true }));
  assert.equal(canChooseTeam(bots, 'cyan').ok, true);
});

test('suggestedTeam elige el equipo con menos humanos', () => {
  assert.equal(suggestedTeam([], null), 'cyan');
  assert.equal(suggestedTeam([{ team: 'cyan', bot: false }], null), 'coral');
  assert.equal(suggestedTeam([{ team: 'coral', bot: false }], null), 'cyan');
  const lleno = [
    ...Array.from({ length: TEAM_SIZE }, () => ({ team: 'cyan', bot: false })),
    ...Array.from({ length: TEAM_SIZE }, () => ({ team: 'coral', bot: false })),
  ];
  assert.equal(suggestedTeam(lleno, null), null);
  assert.equal(suggestedTeam([], 'coral'), 'coral');
});

test('checkWin detecta meta, tiempo y empate', () => {
  assert.equal(checkWin({ cyan: 10, coral: 5 }, 100).over, false);
  const win = checkWin({ cyan: SCORE_TO_WIN, coral: 40 }, 90);
  assert.equal(win.over, true);
  assert.equal(win.winner, 'cyan');
  assert.equal(win.reason, 'meta');

  const timeCoral = checkWin({ cyan: 20, coral: 44 }, 0);
  assert.equal(timeCoral.winner, 'coral');
  assert.equal(timeCoral.reason, 'tiempo');

  const draw = checkWin({ cyan: 33, coral: 33 }, 0);
  assert.equal(draw.winner, 'draw');
});

test('chooseSpawn devuelve posiciones válidas y del lado esperado', () => {
  let seed = 1;
  const rng = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 50; i++) {
    const p = chooseSpawn('cyan', rng);
    assert.ok(p.x >= 0 && p.x < WORLD.w);
    assert.ok(p.y >= 0 && p.y < WORLD.h);
    assert.ok(p.x < WORLD.w / 2, 'cyan aparece en su mitad');
    const q = chooseSpawn('coral', rng);
    assert.ok(q.x > WORLD.w / 2, 'coral aparece en su mitad');
  }
});
