// LAB TÁCTICO — pruebas reales de la capa cliente de mi alcance:
//   · saneado de la intención de control (weapon / dash / interact)
//   · parser tolerante del snapshot `tac` (gracefully missing)
//   · mapeo de mando (□/X arma por flanco, stick derecho esquiva, △/Y rescate)
//   · base táctil intacta (sin claves tácticas nuevas en read())
//
// No son espejos del código: se ejercitan comportamientos y contratos cerrados.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_WEAPON,
  WEAPONS,
  combineDash,
  combineInteract,
  dashFromAxis,
  downedStatusText,
  emptyTactical,
  nearestReviveTarget,
  neutralTactical,
  normalizeWeapon,
  parseBulletKind,
  parseTactical,
  parseTacticalCover,
  parseTacticalPlayer,
  reviveStatusText,
  sanitizeTacticalIntent,
  tacticalOf,
  tacticalWireIntent,
  toggleWeapon,
  weaponInfo,
} from '../../public/js/tactical-client.js';
import { Controller, DASH_DEADZONE, readPad } from '../../public/js/gamepad.js';
import { TouchState } from '../../public/js/touch.js';

// ─────────────────────────────────────────────────────── armas e intención
test('el armamento es absoluto y cae a automático con datos basura', () => {
  assert.deepEqual(WEAPONS, ['auto', 'plasma']);
  assert.equal(normalizeWeapon('plasma'), 'plasma');
  assert.equal(normalizeWeapon('PLASMA'), DEFAULT_WEAPON);
  assert.equal(normalizeWeapon(undefined), 'auto');
  assert.equal(normalizeWeapon({}), 'auto');
  assert.equal(toggleWeapon('auto'), 'plasma');
  assert.equal(toggleWeapon('plasma'), 'auto');
  assert.equal(toggleWeapon('nope'), 'plasma');
  assert.equal(weaponInfo('plasma').short, 'PLASMA');
  assert.equal(weaponInfo('misterio').short, 'AUTO');
});

test('sanitizeTacticalIntent solo deja campos del contrato y valores válidos', () => {
  assert.deepEqual(sanitizeTacticalIntent(), { weapon: 'auto', dash: 0, interact: false });
  assert.deepEqual(sanitizeTacticalIntent({ weapon: 'plasma', dash: 1, interact: true }),
    { weapon: 'plasma', dash: 1, interact: true });
  assert.deepEqual(sanitizeTacticalIntent({ dash: -1 }), { weapon: 'auto', dash: -1, interact: false });
  // Valores fuera de rango, NaN o tipos raros → neutro.
  assert.equal(sanitizeTacticalIntent({ dash: 7 }).dash, 0);
  assert.equal(sanitizeTacticalIntent({ dash: NaN }).dash, 0);
  assert.equal(sanitizeTacticalIntent({ dash: '-1' }).dash, 0, 'dash es numérico, no texto');
  assert.equal(sanitizeTacticalIntent({ interact: 'sí' }).interact, false);
  assert.equal(sanitizeTacticalIntent({ weapon: 'láser' }).weapon, 'auto');
  // Nunca arrastra campos desconocidos.
  assert.deepEqual(Object.keys(sanitizeTacticalIntent({ x: 9, hp: 1, weapon: 'auto' })).sort(),
    ['dash', 'interact', 'weapon']);
});

test('tacticalWireIntent manda neutro explícito si el perfil está apagado', () => {
  assert.deepEqual(tacticalWireIntent({ tactical: false, weapon: 'plasma', dash: 1, interact: true }),
    { weapon: 'auto', dash: 0, interact: false });
  assert.deepEqual(tacticalWireIntent({ tactical: true, weapon: 'plasma', dash: -1, interact: true }),
    { weapon: 'plasma', dash: -1, interact: true });
  assert.deepEqual(tacticalWireIntent(), { weapon: 'auto', dash: 0, interact: false });
});

test('la esquiva combina eje, teclado y mando con zona muerta', () => {
  assert.equal(dashFromAxis(DASH_DEADZONE + 0.01), 1);
  assert.equal(dashFromAxis(-DASH_DEADZONE - 0.01), -1);
  assert.equal(dashFromAxis(DASH_DEADZONE - 0.01), 0);
  assert.equal(dashFromAxis(NaN), 0);
  assert.equal(combineDash(0, 1), 1, 'si el teclado va neutro, manda el mando');
  assert.equal(combineDash(-1, 1), -1, 'el teclado tiene prioridad');
  assert.equal(combineDash(0, 0), 0);
  assert.equal(combineInteract(false, false, true), true);
  assert.equal(combineInteract(false, false), false);
});

// ─────────────────────────────────────────────────────── parser del snapshot
test('parseTactical es tolerante: sin tac.on todo queda apagado y vacío', () => {
  for (const raw of [undefined, null, {}, { on: false, ps: [['p1', 'plasma', 0, 5, 0, 10]], cs: [[1, 2, 3, 4, 5, 6]] }, 'basura', 42]) {
    const tac = parseTactical(raw, { mode: 'koth' });
    assert.equal(tac.on, false);
    assert.equal(tac.players.size, 0);
    assert.deepEqual(tac.covers, []);
  }
  assert.deepEqual(emptyTactical().players.size, 0);
});

test('tac.on exige perfil táctico Y modo koth/tdm (aunque el servidor diga on)', () => {
  const raw = { on: true, ps: [['p1', 'plasma', 1.5, 0, 0, 0]], cs: [[7, 10, 20, 62, 300, 320]] };
  for (const mode of ['koth', 'tdm']) {
    const tac = parseTactical(raw, { mode });
    assert.equal(tac.on, true, `debe activarse en ${mode}`);
    assert.equal(tac.players.size, 1);
    assert.equal(tac.covers.length, 1);
  }
  for (const mode of ['ffa', 'arcade', undefined, 'desconocido']) {
    const tac = parseTactical(raw, { mode });
    assert.equal(tac.on, false, `no debe activarse en ${mode}`);
    assert.equal(tac.players.size, 0, 'sin filas tácticas cuando el perfil está off');
    assert.deepEqual(tac.covers, []);
  }
});

test('fila de jugador: derribo se deduce de downedRemaining>0, con progreso 0..1', () => {
  const downed = parseTacticalPlayer(['p2', 'plasma', 2.5, 6.2, 0.4, 31]);
  assert.deepEqual(downed, {
    id: 'p2', weapon: 'plasma', dashCd: 2.5,
    downedRemaining: 6.2, downed: true, reviveProgress: 0.4, downedHp: 31,
  });
  const alive = parseTacticalPlayer(['p3', 'auto', 0, 0, 0, 0]);
  assert.equal(alive.downed, false, 'downedRemaining 0 = vivo, no derribado');
  assert.equal(alive.downedRemaining, 0);
  // Clamps y respaldos.
  const weird = parseTacticalPlayer(['p4', 'cañón', -3, -1, 3.2, -8]);
  assert.equal(weird.weapon, 'auto');
  assert.equal(weird.dashCd, 0);
  assert.equal(weird.downedRemaining, 0);
  assert.equal(weird.downed, false);
  assert.equal(weird.reviveProgress, 1, 'el progreso se acota a 1');
  assert.equal(weird.downedHp, 0);
  // Filas inservibles.
  assert.equal(parseTacticalPlayer([123, 'auto']), null, 'el id debe ser texto');
  assert.equal(parseTacticalPlayer(['']), null);
  assert.equal(parseTacticalPlayer([]), null);
  assert.equal(parseTacticalPlayer(null), null);
});

test('cobertura: radio mínimo 1 y maxHp con respaldo del contrato', () => {
  assert.deepEqual(parseTacticalCover([3, 100, 200, 62, 120, 320]),
    { id: 3, x: 100, y: 200, r: 62, hp: 120, maxHp: 320 });
  const incomplete = parseTacticalCover([4, 10, 20, 0, 50]);
  assert.equal(incomplete.r, 1);
  assert.equal(incomplete.hp, 50);
  assert.ok(incomplete.maxHp >= incomplete.hp, 'maxHp nunca menor que hp');
  assert.equal(parseTacticalCover([5, 1, 2]), null);
  assert.equal(parseTacticalCover(null), null);
  assert.equal(parseTacticalCover([null, 1, 2, 3]), null);
});

test('la bala lleva kind con respaldo automático', () => {
  assert.equal(parseBulletKind(['b1', 0, 0, 0, 0, 'p1', 'plasma']), 'plasma');
  assert.equal(parseBulletKind(['b1', 0, 0, 0, 0, 'p1', 'auto']), 'auto');
  assert.equal(parseBulletKind(['b1', 0, 0, 0, 0, 'p1']), 'auto', 'sin índice 6 → auto');
  assert.equal(parseBulletKind(['b1', 0, 0, 0, 0, 'p1', 'gordo']), 'auto');
  assert.equal(parseBulletKind(null), 'auto');
});

test('tacticalOf devuelve copia neutra sin compartir el objeto congelado', () => {
  const tac = parseTactical({ on: true, ps: [['p1', 'plasma', 1, 5, 0.5, 20]], cs: [] }, { mode: 'tdm' });
  const mine = tacticalOf(tac, 'p1');
  assert.equal(mine.weapon, 'plasma');
  assert.equal(mine.downed, true);
  mine.weapon = 'auto';
  assert.equal(tac.players.get('p1').weapon, 'plasma', 'la vista no debe mutar el parseo');
  const missing = tacticalOf(tac, 'fantasma');
  assert.deepEqual(missing, neutralTactical());
  assert.notEqual(missing, neutralTactical(), 'cada llamada devuelve su propio objeto');
});

// ─────────────────────────────────────────────── rescate: cercanía y textos
test('nearestReviveTarget respeta equipo, radio y cercanía (toro del mundo)', () => {
  const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
  const self = { id: 'me', team: 'cyan', x: 0, y: 0 };
  const players = [
    { id: 'me', team: 'cyan', downed: false, x: 0, y: 0 },
    { id: 'aliado-lejos', team: 'cyan', downed: true, x: 200, y: 0, reviveProgress: 0 },
    { id: 'aliado-cerca', team: 'cyan', downed: true, x: 60, y: 0, reviveProgress: 0.25 },
    { id: 'enemigo', team: 'coral', downed: true, x: 10, y: 0, reviveProgress: 0 },
    { id: 'compañero-vivo', team: 'cyan', downed: false, x: 5, y: 0 },
  ];
  const target = nearestReviveTarget(players, self, null, dist);
  assert.equal(target.id, 'aliado-cerca');
  assert.equal(target.progress, 0.25);
  // El de 200 px queda fuera del radio de rescate de 90.
  assert.ok(target.dist < 90);
  assert.equal(nearestReviveTarget(players, { ...self, x: 1000, y: 1000 }, null, dist), null);
  assert.equal(nearestReviveTarget(players, null, null, dist), null);
});

test('los textos del HUD nunca anuncian un respawn prematuro al derribado', () => {
  const downed = downedStatusText({ downedRemaining: 8.2, reviveProgress: 0 });
  assert.match(downed, /DERRIBADO/);
  assert.match(downed, /9s/);
  assert.doesNotMatch(downed, /respawn/i);
  assert.equal(downedStatusText({ downedRemaining: 3, reviveProgress: 0.5 }), 'RESCATANDO… 50%');
  assert.equal(reviveStatusText(), '');
  assert.equal(reviveStatusText({ progress: 0 }), 'MANTÉN F PARA RESCATAR');
  assert.equal(reviveStatusText({ progress: 1 }), 'RESCATE 100%');
});

// ─────────────────────────────────────────────────────────── mando estándar
function pad(id = 'Xbox Wireless Controller', pressed = [], axes = [0, 0, 0], index = 0) {
  return {
    id, index, connected: true, mapping: 'standard', axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })),
  };
}

test('el mando conserva las cinco intenciones clásicas y añade el bloque táctico', () => {
  const result = readPad(pad('Xbox Wireless Controller', [7, 5, 4], [-0.8, 0, 0]));
  assert.deepEqual(result.input, { rot: -1, thrust: true, brake: false, fire: true, boost: true },
    'input no debe ganar claves nuevas');
  assert.deepEqual(result.tactical, { weaponToggle: false, interact: false, dash: 0, dashX: 0, dashY: 0 });
});

test('la esquiva del mando sigue la dirección del stick derecho (360°)', () => {
  const up = readPad(pad('', [], [0, 0, 0, -0.9]));
  assert.equal(up.tactical.dash, 1, 'stick derecho arriba también esquiva');
  assert.ok(Math.abs(up.tactical.dashX) < 1e-9 && Math.abs(up.tactical.dashY + 1) < 1e-9, 'dirección normalizada hacia arriba');
  const diag = readPad(pad('', [], [0, 0, -0.7, 0.7]));
  assert.equal(diag.tactical.dash, -1);
  assert.ok(Math.abs(Math.hypot(diag.tactical.dashX, diag.tactical.dashY) - 1) < 1e-9);
  const idle = readPad(pad('', [], [0, 0, DASH_DEADZONE * 0.5, 0]));
  assert.deepEqual([idle.tactical.dash, idle.tactical.dashX, idle.tactical.dashY], [0, 0, 0], 'zona muerta');
});

test('□/X cambia de arma, stick derecho esquiva y △/Y rescata (mute ya no vive ahí)', () => {
  const square = readPad(pad('', [2], [0, 0, 0.9]));
  assert.equal(square.tactical.weaponToggle, true);
  assert.equal(square.tactical.dash, 1, 'stick derecho a la derecha → esquiva +1');
  assert.equal(square.buttons.mute, undefined, '△/Y ya no es silencio');
  assert.equal(readPad(pad('', [3], [0, 0, -0.9])).tactical.interact, true);
  assert.equal(readPad(pad('', [3], [0, 0, -0.9])).tactical.dash, -1);
  assert.equal(readPad(pad('', [2], [0, 0, DASH_DEADZONE])).tactical.dash, 0, 'dentro de la zona muerta');
  const broken = readPad(pad('', [2], [NaN, Infinity, NaN]));
  assert.equal(broken.tactical.dash, 0);
  assert.equal(broken.supported, true);
});

test('mantener □/X no repite el cambio de arma: el flanco se consume', () => {
  let current = pad('', [2]);
  const controller = new Controller(() => [current]);
  assert.equal(controller.poll(0).pressed.weapon, true, 'primer flanco');
  assert.equal(controller.poll(16).pressed.weapon, false, 'mantener no repite');
  assert.equal(controller.poll(32).pressed.weapon, false);
  current = pad('', []);
  assert.equal(controller.poll(48).pressed.weapon, false, 'soltar tampoco dispara');
  current = pad('', [2]);
  assert.equal(controller.poll(64).pressed.weapon, true, 'volver a pulsar sí cambia de arma');
});

// ────────────────────────────────────────────────────────── base táctil
test('la base táctil no gana claves en read() (contrato histórico intacto)', () => {
  const state = new TouchState();
  assert.deepEqual(Object.keys(state.read()).sort(), ['boost', 'brake', 'fire', 'rot', 'thrust']);
  state.beginStick(1, -0.8, -0.8);
  state.press('thrust', 3);
  state.press('fire', 2);
  assert.deepEqual(state.read(), { rot: -1, thrust: true, brake: false, fire: true, boost: false });
  // v0.11: el táctil SÍ tiene esquiva/humo/rescate, pero por `readTactical()`;
  // `read()` sigue siendo el contrato clásico de 5 claves.
  assert.equal(state.press('dash', 4), true);
  assert.deepEqual(Object.keys(state.read()).sort(), ['boost', 'brake', 'fire', 'rot', 'thrust']);
  assert.equal(state.readTactical().dash, -1, 'esquiva hacia donde se inclina la palanca');
  state.release(4);
  state.release(1);
  state.release(2);
  state.release(3);
  assert.deepEqual(state.read(), { rot: 0, thrust: false, brake: false, fire: false, boost: false });
});
