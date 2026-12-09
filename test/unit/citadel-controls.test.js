// Orbit Hill — LAB CIUDADELA v0.2: pruebas de las reglas nuevas del cliente.
//
// Todo lo que se prueba aquí es PURO (sin DOM, sin red): mando → intención,
// retención de flancos, planificador de envío, parser del snapshot v2 y
// compatibilidad estricta con los modos clásicos (ffa/arcade).
//
// Se ejecuta con: node --test test/unit/citadel-controls.test.js

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readPad, Controller, AIM_TRIGGER } from '../../public/js/gamepad.js';
import {
  FLANK_ACTIONS,
  FLANK_KEYS,
  INPUT_MAX_PER_SECOND,
  INPUT_INTERVAL_MS,
  aimAngleFromPoint,
  battlefieldMeta,
  createActionLatch,
  createInputSender,
  intentDigest,
  keyFlankAction,
  modelMeta,
  modelPreviewSvg,
  resolveFlightIntent,
  sanitizeBattlefieldChoice,
  sanitizeModelChoice,
} from '../../public/js/citadel-client.js';
import {
  ALL_WEAPONS,
  WEAPONS,
  cycleAvailableWeapon,
  inputWireIntent,
  normalizeWeapon,
  parseSmoke,
  parseTactical,
  parseTacticalCover,
  parseTacticalPlayer,
  parseWeaponPad,
  sanitizeAimAngle,
  sanitizeInputIntent,
  INPUT_INTENT_KEYS,
  weaponAvailable,
  weaponHudRows,
} from '../../public/js/tactical-client.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const mainSrc = readFileSync(join(ROOT, 'public/js/main.js'), 'utf8');

const BUTTONS = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, L3: 10, R3: 11 };
const AXIS = { LX: 0, LY: 1, RX: 2, RY: 3, LT: 6, RT: 7 };

/**
 * Gamepad falso con el mapa estándar: gatillos analógicos en los ejes 6/7 y
 * botones booleanos. `readPad` lo lee igual que el navegador.
 *
 * En el mapa estándar un gatillo analógico viaja en su eje Y ADEMÁS como botón
 * con el mismo valor, así que el falso gamepad replica ambas cosas (si no,
 * `input.brake`/`input.thrust` del contrato clásico no verían LT/RT).
 */
function fakePad({ axes = {}, buttons = {} } = {}) {
  const list = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  for (const [index, value] of Object.entries(buttons)) {
    if (value === true) list[index] = { pressed: true, value: 1 };
    else if (typeof value === 'number') list[index] = { pressed: value > 0.25, value };
  }
  for (const trigger of [6, 7]) {
    const value = Number(axes[trigger]);
    if (Number.isFinite(value) && value > 0) list[trigger] = { pressed: value > 0.25, value };
  }
  const sticks = Array.from({ length: 8 }, (_, i) => axes[i] ?? 0);
  return { index: 0, id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c)', connected: true, mapping: 'standard', axes: sticks, buttons: list };
}

const padWith = (spec) => readPad(fakePad(spec));
const keysOf = (...codes) => new Set(codes);

// ─────────────────────────────────────────────── mando: LT, RT, A y stick derecho

test('el mando v0.2 lee LT (apuntar), RT (acelerar), R1 (disparar) y A (rebote)', () => {
  const pad = padWith({
    axes: { [AXIS.LT]: 0.9, [AXIS.RT]: 0.8, [AXIS.LX]: 0.5 },
    buttons: { [BUTTONS.RB]: true, [BUTTONS.A]: true, [BUTTONS.R3]: true },
  });
  assert.equal(pad.v2.aim, true, 'LT apunta');
  assert.equal(pad.v2.brake, true, 'LT sigue frenando fuera del modo táctico');
  assert.equal(pad.v2.thrust, true, 'RT acelera');
  assert.equal(pad.v2.fire, true, 'R1/RB dispara');
  assert.equal(pad.buttons.bounce, true, 'A/✕ es el flanco de rebote');
  assert.equal(pad.buttons.smoke, true, 'R3 es el flanco de humo');
  // El contrato histórico no crece: `input` (5 claves); `tactical` suma la
  // dirección libre de la esquiva (dashX/dashY) a sus tres claves.
  assert.deepEqual(Object.keys(pad.input), ['rot', 'thrust', 'brake', 'fire', 'boost']);
  assert.deepEqual(Object.keys(pad.tactical), ['weaponToggle', 'interact', 'dash', 'dashX', 'dashY']);
  assert.equal(pad.input.brake, true);
  assert.equal(pad.input.fire, true, 'el disparo legacy del mando sigue ahí (A/R1)');
});

test('el stick derecho tiene zona muerta: no apunta ni esquiva con ruido', () => {
  const quiet = padWith({ axes: { [AXIS.RX]: 0.2, [AXIS.RY]: 0.1 } });
  assert.equal(quiet.v2.aimAngle, null, 'sin deflexión real no hay ángulo');
  assert.equal(quiet.tactical.dash, 0);

  const right = padWith({ axes: { [AXIS.RX]: 0.7 } });
  assert.equal(right.tactical.dash, 1, 'sin apuntar, el stick derecho esquiva');
  assert.ok(Math.abs(right.v2.aimAngle) < 1e-9, 'y hacia la derecha apunta a 0 rad');
});

// ─────────────────────────────── intención del perfil táctico (koth/tdm)

test('apuntando (LT): la nave apunta, se desplaza en lateral y RT dispara', () => {
  const pad = padWith({
    axes: { [AXIS.LT]: 0.9, [AXIS.RT]: 0.9, [AXIS.LX]: 1, [AXIS.LY]: -1, [AXIS.RX]: 0, [AXIS.RY]: -0.8 },
    buttons: { [BUTTONS.RB]: false },
  });
  const { intent, aiming, aimSource } = resolveFlightIntent({ pad, tacticalProfile: true, lastAimAngle: 0 });
  assert.equal(aiming, true);
  assert.equal(aimSource, 'pad');
  assert.equal(intent.aim, true);
  assert.ok(Math.abs(intent.aimAngle - Math.atan2(-0.8, 0)) < 1e-9, 'el ángulo sale del stick derecho');
  assert.equal(intent.fire, true, 'con LT pulsado, RT dispara');
  assert.equal(intent.thrust, false);
  assert.equal(intent.dash, 0, 'apuntando no hay esquiva');
  assert.ok(intent.moveX > 0.6 && intent.moveY < -0.6, 'el stick izquierdo desplaza en lateral');
});

test('sin apuntar: RT acelera (no dispara) y el stick derecho esquiva', () => {
  const pad = padWith({ axes: { [AXIS.RT]: 0.9, [AXIS.RX]: 0.8 } });
  const { intent, aiming } = resolveFlightIntent({ pad, tacticalProfile: true, lastAimAngle: 0.5 });
  assert.equal(aiming, false);
  assert.equal(intent.aim, false);
  assert.equal(intent.fire, false, 'RT acelera cuando no se apunta');
  assert.equal(intent.thrust, true);
  assert.equal(intent.dash, 1);
  assert.equal(intent.moveX, 0);
  assert.equal(intent.moveY, 0);
  assert.equal(intent.aimAngle, 0.5, 'sin apuntar se conserva el último ángulo');
});

test('A/✕ rebota y NUNCA dispara en el perfil táctico', () => {
  const pad = padWith({ buttons: { [BUTTONS.A]: true } });
  assert.equal(pad.input.fire, true, 'readPad conserva el disparo legacy de A');
  const { intent } = resolveFlightIntent({ pad, tacticalProfile: true, bounce: true, aiming: false });
  assert.equal(intent.fire, false, 'en táctico A rebota: no dispara');
  assert.equal(intent.bounce, true);
  const aimed = resolveFlightIntent({ pad, tacticalProfile: true, aiming: true, bounce: true });
  assert.equal(aimed.intent.fire, false, 'ni apuntando dispara A');
  assert.equal(aimed.intent.bounce, true, 'rebotar mientras se apunta es válido');
});

test('el botón derecho del ratón dispara también SIN apuntar (LMB)', () => {
  const mouse = { inside: true, aiming: false, fire: true, angle: 0 };
  const pad = padWith({});
  const free = resolveFlightIntent({ pad, mouse, tacticalProfile: true });
  assert.equal(free.intent.fire, true, 'LMB dispara sin mantener RMB');
  assert.equal(free.aiming, false);

  const both = resolveFlightIntent({ pad, mouse: { ...mouse, aiming: true, angle: 0.7 }, tacticalProfile: true });
  assert.equal(both.intent.fire, true);
  assert.ok(Math.abs(both.intent.aimAngle - 0.7) < 1e-9, 'con RMB el ratón manda el ángulo');

  // Y en los modos clásicos el LMB tampoco se pierde.
  const classic = resolveFlightIntent({ pad, mouse, tacticalProfile: false });
  assert.equal(classic.intent.fire, true);
});

// ─────────────────────── compatibilidad: ffa/arcade se quedan como estaban

test('ffa/arcade: el perfil apagado ignora aim, lateral, humo, rebote y esquiva', () => {
  const pad = padWith({
    axes: { [AXIS.LT]: 0.9, [AXIS.RT]: 0.9, [AXIS.LX]: 1, [AXIS.RX]: 0.9 },
    buttons: { [BUTTONS.R3]: true, [BUTTONS.A]: true, [BUTTONS.B]: true },
  });
  const mouse = { inside: true, aiming: true, fire: false, angle: 1.2 };
  const { intent, aiming } = resolveFlightIntent({
    pad, mouse, tacticalProfile: false,
    weapon: 'sniper', smoke: true, bounce: true, dashKeys: 1, lastAimAngle: 1.2,
  });
  assert.equal(aiming, false);
  assert.equal(intent.aim, false, 'nunca se manda aim fuera del perfil táctico');
  assert.equal(intent.aimAngle, 0);
  assert.equal(intent.moveX, 0, 'ni desplazamiento lateral');
  assert.equal(intent.moveY, 0);
  assert.equal(intent.smoke, false);
  assert.equal(intent.bounce, false);
  assert.equal(intent.dash, 0, 'ni esquiva');
  assert.equal(intent.interact, false);
  assert.equal(intent.weapon, 'auto', 'las especiales no existen fuera de koth/tdm');
  // El vuelo clásico sigue intacto, incluido el disparo legacy de A/R1.
  assert.equal(intent.brake, true, 'LT frena como siempre');
  assert.equal(intent.thrust, true, 'RT acelera como siempre');
  assert.equal(intent.fire, true);
  // El casco sí viaja: es cosmético y no cambia ninguna regla.
  assert.equal(intent.model, 'viper');
});

test('derribado: sin arma, sin humo, sin rebote y sin apuntado (arrastre lento)', () => {
  const pad = padWith({
    axes: { [AXIS.LT]: 0.9, [AXIS.RT]: 0.9, [AXIS.LX]: 1 },
    buttons: { [BUTTONS.A]: true, [BUTTONS.R3]: true, [BUTTONS.Y]: true },
  });
  const { intent, aiming } = resolveFlightIntent({
    pad, keys: keysOf('KeyW', 'KeyD'), tacticalProfile: true,
    smoke: true, bounce: true, dashKeys: 1, downed: true,
  });
  assert.equal(aiming, false);
  assert.equal(intent.aim, false);
  assert.equal(intent.fire, false);
  assert.equal(intent.smoke, false);
  assert.equal(intent.bounce, false);
  assert.equal(intent.interact, true, 'Y permite rendición sin habilitar combate');
  assert.equal(intent.dash, 0);
  assert.equal(intent.rot, 1, 'se puede girar');
  assert.equal(intent.thrust, true, 'y arrastrarse hacia delante');
});

// ───────────────────────────── flancos: auto-repeat y retención (latch)

test('el auto-repeat del teclado no repite humo ni rebote', () => {
  assert.equal(keyFlankAction('KeyG', { repeat: false }), 'smoke');
  assert.equal(keyFlankAction('KeyG', { repeat: true }), null);
  assert.equal(keyFlankAction('AltLeft', { repeat: false }), 'bounce');
  assert.equal(keyFlankAction('AltRight', { repeat: true }), null);
  assert.equal(keyFlankAction('KeyW', { repeat: false }), null);
  assert.deepEqual(Object.keys(FLANK_KEYS).sort(), ['AltLeft', 'AltRight', 'KeyG']);
  assert.deepEqual([...FLANK_ACTIONS], ['smoke', 'bounce']);
});

test('mantener G o Alt pide la acción UNA vez por pulsación', () => {
  // Espejo del handler real de main.js (abajo se comprueba que existe igual).
  const requests = [];
  const onKeydown = (event) => {
    const flank = keyFlankAction(event.code, { repeat: event.repeat });
    if (flank !== null || FLANK_KEYS[event.code]) {
      if (flank === 'smoke') requests.push('smoke');
      if (flank === 'bounce') requests.push('bounce');
      return;
    }
    requests.push(`hold:${event.code}`);
  };
  onKeydown({ code: 'KeyG', repeat: false });
  for (let i = 0; i < 60; i++) onKeydown({ code: 'KeyG', repeat: true });
  onKeydown({ code: 'AltLeft', repeat: false });
  for (let i = 0; i < 60; i++) onKeydown({ code: 'AltLeft', repeat: true });
  onKeydown({ code: 'KeyW', repeat: true });
  assert.deepEqual(requests, ['smoke', 'bounce', 'hold:KeyW']);
});

test('latch: un flanco vive hasta que viaja de verdad en un mensaje', () => {
  const latch = createActionLatch();
  assert.equal(latch.value('smoke'), false);
  latch.request('smoke');
  latch.request('smoke');
  assert.equal(latch.value('smoke'), true);
  assert.equal(latch.value('bounce'), false);
  // Un mensaje que NO lleva el flanco no lo consume (jamás se pierde).
  latch.commitWire({ smoke: false, bounce: false });
  assert.equal(latch.value('smoke'), true);
  // El mensaje que sí lo lleva lo suelta: el siguiente frame va a `false`.
  latch.commitWire({ smoke: true, bounce: false });
  assert.equal(latch.value('smoke'), false);
  // Nombres fuera del catálogo se ignoran.
  latch.request('nuke');
  assert.equal(latch.has('nuke'), false);
  latch.request('bounce');
  assert.equal(latch.value('bounce'), true);
  latch.clear();
  assert.equal(latch.value('bounce'), false);
});

test('un socket cerrado no consume el flanco: se reintenta hasta que sale', () => {
  // Espejo mínimo de `sendInput`: si `net.send` devuelve false, ni huellas ni
  // latch se dan por enviados.
  const latch = createActionLatch();
  const sender = createInputSender({});
  const sent = [];
  let open = false;
  const net = { send: (wire) => { if (!open) return false; sent.push(wire); return true; } };
  const wireNow = () => ({ smoke: latch.value('smoke'), bounce: latch.value('bounce') });
  const trySend = (now) => {
    const wire = wireNow();
    const instant = wire.smoke === true || wire.bounce === true;
    if (!sender.due(now, { instant, changed: instant })) return false;
    if (!net.send(wire)) return false;
    latch.commitWire(wire);
    return true;
  };

  latch.request('smoke');
  assert.equal(trySend(0), false, 'socket cerrado: el mensaje no sale');
  assert.equal(latch.value('smoke'), true, 'el flanco sigue pendiente');
  assert.equal(wireNow().smoke, true);

  open = true;
  assert.equal(trySend(10), true);
  assert.equal(latch.value('smoke'), false, 'ya viajó');
  assert.equal(wireNow().smoke, false, 'el frame siguiente va neutro');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].smoke, true);
});

test('soltar el vuelo (blur, menú, ayuda) manda acciones NEUTRAS', () => {
  const release = mainSrc.slice(
    mainSrc.indexOf('function releaseFlight'),
    mainSrc.indexOf("window.addEventListener('blur'"),
  );
  assert.ok(release.length > 0, 'releaseFlight debe existir');
  assert.ok(release.indexOf('actions.clear()') < release.indexOf('const wire'),
    'los flancos retenidos se cancelan ANTES de construir el mensaje neutro');
  assert.ok(!/actions\.commitWire/.test(release), 'soltar el vuelo nunca dispara un flanco pendiente');
  assert.ok(!/actions\.value\('smoke'\)/.test(release), 'el humo pendiente no viaja al abrir un menú');
  assert.match(release, /smoke: false, bounce: false/);
  assert.match(release, /aim: false/);
});

// ─────────────────────────────────────── ritmo de envío (120 fps de entrada)

test('a 120 fps el planificador no pasa del contrato de input (30 Hz) y respeta el tope de 60/s', () => {
  const sender = createInputSender({});
  assert.ok(Math.abs(INPUT_INTERVAL_MS - 1000 / 30) < 1e-9, 'el contrato pide 30 Hz');
  assert.equal(INPUT_MAX_PER_SECOND, 60);

  // Solo campos continuos (mira/lateral cambiando cada frame). El planificador
  // tolera el error de coma flotante: a 120 fps salen 30 envíos por segundo.
  let continuous = 0;
  for (let i = 0; i < 120; i++) if (sender.due(i * (1000 / 120), { instant: false, changed: true })) continuous += 1;
  assert.ok(continuous <= 31, `30 Hz como máximo, se enviaron ${continuous}`);
  assert.ok(continuous >= 29, `se esperaban ~30 envíos, hubo ${continuous}`);

  // Peor caso: todos los frames traen un flanco de acción.
  const burst = createInputSender({});
  let instant = 0;
  for (let i = 0; i < 120; i++) if (burst.due(i * (1000 / 120), { instant: true, changed: true })) instant += 1;
  assert.equal(instant, INPUT_MAX_PER_SECOND, 'el presupuesto duro corta en 60 mensajes/s');
});

test('un flanco no espera al ritmo del apuntado y sin cambios hay latido lento', () => {
  const sender = createInputSender({});
  assert.equal(sender.due(0, { instant: false, changed: true }), true);
  assert.equal(sender.due(5, { instant: false, changed: true }), false, 'el continuo espera su turno');
  assert.equal(sender.due(6, { instant: true, changed: true }), true, 'el flanco sale ya');
  assert.equal(INPUT_MAX_PER_SECOND > 0, true);
  // Sin cambios la intención se repite como latido (2 × intervalo).
  const idle = createInputSender({});
  assert.equal(idle.due(0, { instant: false, changed: true }), true);
  assert.equal(idle.due(INPUT_INTERVAL_MS * 1.2, { instant: false, changed: false }), false);
  assert.equal(idle.due(INPUT_INTERVAL_MS * 2.5, { instant: false, changed: false }), true);
  assert.equal(typeof intentDigest({ rot: 1 }, ['rot']), 'string');
});

// ───────────────────────────────── saneado del mensaje `input` (v2 aditivo)

test('la intención enviada tiene EXACTAMENTE las 15 claves del contrato y descarta estado forjado', () => {
  const intent = sanitizeInputIntent({
    rot: 9, thrust: true, brake: 0, fire: 'sí', boost: 1,
    weapon: 'nuke', dash: 7, interact: true,
    aim: true, aimAngle: Math.PI * 3, moveX: -9, moveY: 0.5,
    smoke: true, bounce: 'nope', model: 'ovni',
    // Estado del juego: jamás debe viajar desde el cliente.
    x: 500, y: 900, vx: 40, hp: 999, score: 12, ammoSniper: 99, team: 'cyan', id: 'hack',
  });
  assert.deepEqual(Object.keys(intent), [...INPUT_INTENT_KEYS]);
  assert.equal(Object.keys(intent).length, 15);
  assert.equal(intent.rot, 1);
  assert.equal(intent.brake, false);
  assert.equal(intent.fire, false);
  assert.equal(intent.boost, false);
  assert.equal(intent.weapon, 'auto');
  assert.equal(intent.dash, 0);
  assert.equal(intent.aim, true);
  assert.ok(Math.abs(intent.aimAngle - Math.PI) < 1e-9, 'el ángulo se envuelve a (-π, π]');
  assert.equal(intent.moveX, -1);
  assert.equal(intent.moveY, 0.5);
  assert.equal(intent.bounce, false);
  assert.equal(intent.model, 'viper');
  assert.equal('x' in intent, false);
  assert.equal('hp' in intent, false);

  const wire = inputWireIntent(intent, 7.9);
  assert.equal(wire.t, 'input');
  assert.equal(wire.seq, 7);
  assert.equal(Object.keys(wire).length, 17, 'seq + t + las 15 del contrato');
});

test('sanitizeAimAngle y el apuntado por el toro dan el camino corto', () => {
  assert.equal(sanitizeAimAngle(Math.PI * 3), Math.PI);
  assert.equal(sanitizeAimAngle(-Math.PI * 3), Math.PI);
  assert.equal(sanitizeAimAngle(NaN), 0);
  const world = { w: 1800, h: 1200 };
  // Cruzando el borde del toro: 10 → 1790 es un salto de -20, no de +1780.
  const angle = aimAngleFromPoint({ x: 10, y: 600 }, { x: 1790, y: 600 }, world);
  assert.ok(Math.abs(Math.abs(angle) - Math.PI) < 1e-9, `ángulo ${angle}`);
  assert.equal(aimAngleFromPoint({ x: 5, y: 5 }, { x: 5, y: 5 }, world), 0);
});

// ─────────────────────────────────────── parser del snapshot v2 (aditivo)

test('el parser v2 lee mapa, pads, humo y las columnas nuevas del contrato', () => {
  const tac = parseTactical({
    on: true,
    map: 'citadel',
    ps: [['p1', 'sniper', 1.2, 0, 0, 0, 'spectre', true, 3, 1, 2, 0.4, 0.75]],
    cs: [[1, 100, 200, 60, 320, 320, 240, 40, 'wall']],
    wp: [['padSniper', 900, 150, 'sniper', 12], ['basura', 0, 0, 'nuke', 1]],
    sm: [[5, 400, 400, 145, 6.5, 'cyan']],
  }, { mode: 'koth' });

  assert.equal(tac.on, true);
  assert.equal(tac.map, 'citadel');
  const player = tac.players.get('p1');
  assert.equal(player.weapon, 'sniper');
  assert.equal(player.model, 'spectre');
  assert.equal(player.aiming, true);
  assert.equal(player.ammoSniper, 3);
  assert.equal(player.ammoBoomer, 1);
  assert.equal(player.smokeAmmo, 2);
  assert.equal(player.bounceCd, 0.4);
  assert.equal(player.aimCharge01, 0.75);

  const cover = tac.covers[0];
  assert.equal(cover.kind, 'wall');
  assert.equal(cover.w, 240);
  assert.equal(cover.h, 40);
  assert.equal(tac.weaponPads.length, 1, 'un pad de tipo desconocido se ignora');
  assert.equal(tac.weaponPads[0].type, 'sniper');
  assert.equal(tac.weaponPads[0].remaining, 12);
  assert.equal(tac.smokes.length, 1);
  assert.equal(tac.smokes[0].team, 'cyan');
  assert.equal(tac.smokes[0].r, 145);
});

test('una fila de 6 campos conserva EXACTAMENTE la forma v1 (compatibilidad)', () => {
  const player = parseTacticalPlayer(['p1', 'plasma', 0.5, 0, 0.5, 30]);
  assert.deepEqual(player, {
    id: 'p1', weapon: 'plasma', dashCd: 0.5,
    downedRemaining: 0, downed: false, reviveProgress: 0.5, downedHp: 30,
  });
  const cover = parseTacticalCover([1, 100, 200, 60, 320, 320]);
  assert.deepEqual(cover, { id: 1, x: 100, y: 200, r: 60, hp: 320, maxHp: 320 });

  // Filas basura: se ignoran sin lanzar y nunca inventan datos.
  assert.equal(parseTacticalPlayer(null), null);
  assert.equal(parseTacticalPlayer([12]), null);
  assert.equal(parseTacticalCover([1, 2]), null);
  assert.equal(parseWeaponPad([1, 2, 3, 'nuke', 0]), null);
  assert.equal(parseSmoke([1, 2, 3]), null);
  const off = parseTactical({ on: true, map: 'orbit' }, { mode: 'ffa' });
  assert.equal(off.on, false, 'ffa/arcade no encienden el perfil táctico');
  assert.equal(off.map, 'orbit', 'pero el mapa se lee igualmente');
});

test('el arsenal v2 no rompe el catálogo histórico y las especiales exigen munición', () => {
  assert.deepEqual([...WEAPONS], ['auto', 'plasma'], 'el catálogo v1 no crece');
  assert.deepEqual([...ALL_WEAPONS], ['auto', 'plasma', 'sniper', 'boomer']);
  assert.equal(normalizeWeapon('boomer'), 'boomer');
  assert.equal(normalizeWeapon('nuke'), 'auto');

  const empty = { ammoSniper: 0, ammoBoomer: 0 };
  assert.equal(weaponAvailable(empty, 'auto'), true);
  assert.equal(weaponAvailable(empty, 'plasma'), true, 'munición ilimitada');
  assert.equal(weaponAvailable(empty, 'sniper'), false);
  assert.equal(cycleAvailableWeapon('plasma', empty), 'auto', '□/X salta las especiales vacías');
  assert.equal(cycleAvailableWeapon('auto', { ammoSniper: 2, ammoBoomer: 0 }), 'plasma', 'cicla en orden de catálogo');
  assert.equal(cycleAvailableWeapon('plasma', { ammoSniper: 2, ammoBoomer: 0 }), 'sniper', 'y salta a la especial con munición');
  assert.equal(cycleAvailableWeapon('sniper', { ammoSniper: 2, ammoBoomer: 3 }), 'boomer');

  // Topes de munición del HUD: 6 del rifle y 3 del lanzador (nunca null).
  const full = { ammoSniper: 6, ammoBoomer: 3 };
  const rows = weaponHudRows(full);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.id), [...ALL_WEAPONS]);
  assert.equal(rows[0].ammo, null, 'las ilimitadas no muestran contador');
  assert.equal(rows[0].ammoMax, null);
  assert.equal(rows[2].ammoMax, 6, 'el rifle muestra 6');
  assert.equal(rows[3].ammoMax, 3, 'el lanzador muestra 3');
  assert.equal(rows[2].available, true);
  assert.equal(rows[3].available, true);
  for (const row of rows) {
    if (row.special) assert.equal(typeof row.ammoMax, 'number', `${row.id} debe tener tope numérico`);
  }
});

// ───────────────────────────────────────────── cosmético y mapas (saneado)

test('modelos y mapas sanean con respaldo y la vista previa nunca lanza', () => {
  assert.equal(sanitizeModelChoice('bastion'), 'bastion');
  assert.equal(sanitizeModelChoice('ovni'), 'viper');
  assert.equal(sanitizeModelChoice(undefined, 'spectre'), 'spectre');
  assert.equal(modelMeta('spectre').label, 'Espectro');
  assert.match(modelPreviewSvg('bastion'), /^<svg class="model-preview"/);
  assert.match(modelPreviewSvg('no-existe'), /<svg class="model-preview"/);
  assert.equal(sanitizeModelChoice('alastar'), 'alastar');
  assert.equal(modelMeta('interceptor').label, 'Interceptor Negro');
  assert.equal(modelMeta('flecha').label, 'Cazador Flecha');
  assert.equal(modelMeta('lobo').label, 'Lobo Eclipse');
  assert.equal(sanitizeModelChoice('prism-wing'), 'prism-wing');
  assert.equal(modelMeta('prism-wing').label, 'Prisma Alada');
  assert.match(modelMeta('prism-wing').blurb, /blancas/i);
  for (const id of ['alastar', 'interceptor', 'flecha', 'lobo', 'prism-wing']) {
    assert.match(modelPreviewSvg(id), /^<svg class="model-preview"/);
  }
  assert.match(modelPreviewSvg('prism-wing'), /#2f9dff/i);

  assert.equal(sanitizeBattlefieldChoice('orbit'), 'orbit');
  assert.equal(sanitizeBattlefieldChoice('marte'), 'citadel');
  assert.equal(battlefieldMeta('orbit').label, 'Órbita abierta');
  assert.equal(battlefieldMeta('basura').id, 'citadel');
});

// ─────────────── el cliente real: muestreo único, latch y envío verificado

test('main.js muestrea el input UNA vez por frame y no lo vuelve a consumir al predecir', () => {
  // `currentInput()` aparece dos veces en el texto: la definición y UNA llamada.
  const calls = mainSrc.match(/(?<!function )currentInput\(\)/g) ?? [];
  assert.equal(calls.length, 1,
    'currentInput() se llama exactamente una vez (los flancos no se consumen dos veces)');
  assert.match(mainSrc, /const input = live \? currentInput\(\)/);
  assert.match(mainSrc, /state\.frameInput = input;/);
  assert.match(mainSrc, /const view = buildView\(now, input\)/);
  assert.match(mainSrc, /predictSelf\(me, now, input\)/);
  assert.match(mainSrc, /function predictSelf\(serverMe, now, input = state\.frameInput\)/);
});

test('main.js retiene los flancos y solo los suelta cuando el mensaje sale de verdad', () => {
  assert.match(mainSrc, /const actions = createActionLatch\(\)/);
  assert.match(mainSrc, /if \(resolved\.intent\.smoke\) actions\.request\('smoke'\)/);
  assert.match(mainSrc, /intent\.smoke = actions\.value\('smoke'\)/);
  const send = mainSrc.slice(mainSrc.indexOf('function sendInput(now, input)'), mainSrc.indexOf('function updateController'));
  const sendAt = send.indexOf('if (!net.send(inputWireIntent(wire, ++state.seq))) return;');
  const commitAt = send.indexOf('actions.commitWire(wire)');
  assert.ok(sendAt > 0, 'el envío debe comprobar el resultado de net.send');
  assert.ok(commitAt > sendAt, 'el latch solo se suelta DESPUÉS de un envío real');
  assert.ok(send.indexOf('state.lastSentSig = digest') > sendAt, 'las huellas solo se marcan si salió');
});

test('main.js ignora el auto-repeat al pedir humo y rebote', () => {
  const keydown = mainSrc.slice(mainSrc.indexOf("const flank = keyFlankAction"), mainSrc.indexOf("const flank = keyFlankAction") + 400);
  assert.match(keydown, /keyFlankAction\(e\.code, \{ repeat: e\.repeat \}\)/);
  assert.match(keydown, /if \(flank === 'smoke' && state\.tactical\) requestSmoke\(\)/);
  assert.match(keydown, /if \(flank === 'bounce' && state\.tactical\) requestBounce\(\)/);
  assert.match(keydown, /return;/);
});

test('main.js solo pide el perfil táctico cuando el servidor lo confirma', () => {
  assert.match(mainSrc, /resolveFlightIntent\(\{[\s\S]{0,900}?tacticalProfile: state\.tactical/);
  assert.match(mainSrc, /if \(!tactical\.on && state\.weapon !== 'auto'\)/);
  // El mensaje `input` sigue saliendo del saneador del contrato v2.
  assert.match(mainSrc, /net\.send\(inputWireIntent\(wire, \+\+state\.seq\)\)/);
});

test('el Controller sigue entregando flancos de botón sin repetir al mantener', () => {
  const pressed = fakePad({ buttons: { [BUTTONS.R3]: true } });
  const controller = new Controller(() => [pressed]);
  const first = controller.poll(0);
  assert.equal(first.pressed.smoke, true, 'R3 pide humo una vez');
  assert.equal(first.v2.smoke, true, 'y el nivel sigue alto mientras se mantiene');
  const held = controller.poll(16);
  assert.equal(held.pressed.smoke, false, 'mantener R3 NO repite la petición');
  assert.equal(held.v2.smoke, true);
});

test('el gatillo analógico se considera pulsado por encima del umbral', () => {
  assert.ok(AIM_TRIGGER > 0.25 && AIM_TRIGGER <= 0.5);
  // Mando que SOLO informa del gatillo por el eje (sin botón espejo): así se
  // comprueba el umbral analógico puro de LT (`axis(6) > AIM_TRIGGER`).
  const axisOnly = (value) => {
    const base = fakePad({});
    return { ...base, axes: [0, 0, 0, 0, 0, 0, value, 0], buttons: base.buttons.map((b, i) => (i === 6 ? { pressed: false, value: 0 } : b)) };
  };
  assert.equal(readPad(axisOnly(AIM_TRIGGER - 0.05)).v2.aim, false);
  assert.equal(readPad(axisOnly(AIM_TRIGGER + 0.05)).v2.aim, true);
});
