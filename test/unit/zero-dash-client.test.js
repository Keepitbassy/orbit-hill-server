// Evasión sin espera (0 s) — pruebas de la capa cliente.
//
// Cubren SOLO lo que decide este prototipo en PC/mando:
//   · parser ADITIVO de tac.dashCooldown (0 válido, legacy = 2,6 s);
//   · HUD/dial sin NaN/Infinity y con progreso al 100 % cuando el cooldown es 0;
//   · el renderer usa el cooldown AUTORITATIVO de la vista, no la constante;
//   · LB de Assteroids sigue siendo un único flanco al soltar, dirección del
//     stick y ningún disparo regalado.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

import {
  DASH_COOLDOWN_FALLBACK,
  dashState,
  emptyTactical,
  parseTactical,
  parseTacticalPlayer,
  sanitizeDashCooldown,
} from '../../public/js/tactical-client.js';
import { Controller, readPad } from '../../public/js/gamepad.js';
import { resolveFlightIntent } from '../../public/js/citadel-client.js';
import { SHIP } from '../../shared/constants.js';
import { TACTICAL } from '../../shared/tactical.js';

// render.js importa '/shared/…' (el servidor lo resuelve en el navegador).
const ROOT_URL = pathToFileURL(`${process.cwd()}/`).href;
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('/shared/')) {
    return next(new URL('shared/' + specifier.slice('/shared/'.length), '${ROOT_URL}').href, context);
  }
  return next(specifier, context);
}`)}`);
const { Renderer } = await import('../../public/js/render.js');

const ROOT = `${process.cwd()}`;

// ───────────────────────────────────────────── parser legacy / cero
test('parser legacy sin dashCooldown conserva el 2,6 s y las filas viejas', () => {
  const raw = { on: true, ps: [['p1', 'plasma', 1.25, 0, 0, 0]], cs: [] };
  const tac = parseTactical(raw, { mode: 'koth' });
  assert.equal(DASH_COOLDOWN_FALLBACK, 2.6);
  assert.equal(tac.dashCooldown, 2.6);
  assert.equal(tac.dashCooldown, TACTICAL.dash.cooldown);
  assert.deepEqual(parseTacticalPlayer(raw.ps[0]), {
    id: 'p1', weapon: 'plasma', dashCd: 1.25,
    downedRemaining: 0, downed: false, reviveProgress: 0, downedHp: 0,
  });
  assert.equal(emptyTactical().dashCooldown, 2.6, 'vista vacía también legacy-safe');
});

test('dashCooldown 0 viaja como número y no se confunde con ausencia', () => {
  const tac = parseTactical({ on: true, dashCooldown: 0, ps: [], cs: [] }, { mode: 'tdm' });
  assert.equal(tac.dashCooldown, 0);
  assert.ok(Number.isFinite(tac.dashCooldown));
  // También cuando tac.on es false (es un dato de sala, no de perfil).
  assert.equal(parseTactical({ on: false, dashCooldown: 0 }, { mode: 'ffa' }).dashCooldown, 0);
});

test('sanear [0,10]: cero es válido, fuera de rango se acota y basura cae al respaldo', () => {
  assert.equal(sanitizeDashCooldown(0), 0);
  assert.equal(sanitizeDashCooldown(-2), 0);
  assert.equal(sanitizeDashCooldown(10), 10);
  assert.equal(sanitizeDashCooldown(10.5), 10);
  assert.equal(sanitizeDashCooldown('0'), 0);
  assert.equal(sanitizeDashCooldown(NaN), 2.6);
  assert.equal(sanitizeDashCooldown(Infinity), 2.6);
  assert.equal(sanitizeDashCooldown(null), 2.6);
  assert.equal(parseTactical({ on: true, dashCooldown: NaN }, { mode: 'koth' }).dashCooldown, 2.6);
  assert.equal(parseTactical({ on: true, dashCooldown: 99 }, { mode: 'koth' }).dashCooldown, 10);
});

// ───────────────────────────────────────────── HUD/dial sin NaN
test('HUD con cooldown 0: barra al 100 %, texto SIN ESPERA y valores finitos', () => {
  const zero = dashState({ dashCd: 0 }, 0);
  assert.equal(zero.zero, true);
  assert.equal(zero.ready, true);
  assert.equal(zero.fraction, 1);
  assert.equal(zero.text, 'SIN ESPERA');
  for (const value of [zero.fraction, zero.remaining, zero.cooldown]) {
    assert.ok(Number.isFinite(value));
  }
  // Aunque un servidor viejo dejara un dashCd residual, con sala 0 no hay espera.
  const busy = dashState({ dashCd: 1.8 }, 0);
  assert.equal(busy.fraction, 1);
  assert.equal(busy.text, 'SIN ESPERA');
});

test('HUD legacy conserva la fracción 0..1 y los textos de siempre', () => {
  const half = dashState({ dashCd: 1.3 }, TACTICAL.dash.cooldown);
  assert.equal(half.text, '1.3s');
  assert.ok(Math.abs(half.fraction - 0.5) < 1e-9);
  assert.ok(half.fraction >= 0 && half.fraction <= 1);
  assert.equal(dashState({ dashCd: 0 }, 2.6).text, 'LISTO');
  // Basura nunca pinta NaN/Infinity.
  const junk = dashState({ dashCd: NaN }, NaN);
  for (const value of [junk.fraction, junk.remaining, junk.cooldown]) {
    assert.ok(Number.isFinite(value));
  }
  assert.equal(junk.cooldown, 2.6);
  assert.ok(junk.fraction >= 0 && junk.fraction <= 1);
});

// ─────────────────────────────────────── renderer: dial con cooldown 0
function makeCtx() {
  const ops = [];
  const check = (name, args) => {
    for (const a of args) {
      if (typeof a === 'number' && !Number.isFinite(a)) {
        throw new Error(`${name} recibió un número no finito`);
      }
    }
  };
  const rec = (name, ...args) => {
    check(name, args);
    ops.push([name, ...args]);
  };
  const ctx = {
    ops,
    fillStyle: '#000',
    strokeStyle: '#000',
    globalAlpha: 1,
    lineWidth: 1,
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    save: () => rec('save'),
    restore: () => rec('restore'),
    beginPath: () => rec('beginPath'),
    closePath: () => rec('closePath'),
    moveTo: (x, y) => rec('moveTo', x, y),
    lineTo: (x, y) => rec('lineTo', x, y),
    arc: (x, y, r, a0, a1) => {
      if (!(r >= 0)) throw new Error('radio de arco inválido');
      return rec('arc', x, y, r, a0, a1);
    },
    roundRect: (x, y, w, h, r) => rec('roundRect', x, y, w, h, r),
    fill: () => ops.push(['fill', ctx.fillStyle]),
    stroke: () => ops.push(['stroke', ctx.strokeStyle]),
    fillText: (text, x, y) => rec('fillText', String(text), x, y),
    measureText: (text) => ({ width: String(text).length * 6 }),
  };
  return ctx;
}

function makeCanvas() {
  const ctx = makeCtx();
  return {
    ctx, width: 1280, height: 720, clientWidth: 1280, clientHeight: 720,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
  };
}

const DIAL_PLAYER = {
  x: 100, y: 100, angle: 0, hp: 100, alive: true, downed: false,
  dashCd: 1.2, weapon: 'auto', aiming: false, badge: null,
  downedRemaining: 0, reviveProgress: 0, downedHp: 0,
};

test('el dial usa el cooldown autoritativo 0 de la vista (arco completo, sin NaN)', () => {
  const canvas = makeCanvas();
  const renderer = new Renderer(canvas, { world: { w: 1800, h: 1200 } });
  renderer.scale = 1;
  renderer.time = 0.2;
  renderer.dashCooldown = 0;
  renderer.drawTacticalSelf(canvas.ctx, { ...DIAL_PLAYER });
  const arcs = canvas.ctx.ops.filter((o) => o[0] === 'arc');
  assert.ok(arcs.length >= 2, 'debe pintar fondo y progreso del anillo');
  const ring = arcs.filter((o) => Math.abs(o[3] - (SHIP.radius + 19)) < 1e-9);
  assert.equal(ring.length, 2);
  const end = -Math.PI / 2 + Math.PI * 2;
  assert.ok(Math.abs(ring[1][5] - end) < 1e-9, 'con 0 la evasión se muestra llena');
});

test('el dial legacy sigue mostrando una fracción parcial', () => {
  const canvas = makeCanvas();
  const renderer = new Renderer(canvas, { world: { w: 1800, h: 1200 } });
  renderer.scale = 1;
  renderer.time = 0.2;
  renderer.dashCooldown = 2.6;
  renderer.drawTacticalSelf(canvas.ctx, { ...DIAL_PLAYER, dashCd: 1.3 });
  const arcs = canvas.ctx.ops.filter((o) => o[0] === 'arc');
  const ring = arcs.filter((o) => Math.abs(o[3] - (SHIP.radius + 19)) < 1e-9);
  const expected = -Math.PI / 2 + Math.PI * 2 * 0.5;
  assert.ok(Math.abs(ring[1][5] - expected) < 1e-9);
});

test('main/render propagan dashCooldown de la vista al HUD y al dial', () => {
  const mainSrc = readFileSync(`${ROOT}/public/js/main.js`, 'utf8');
  const renderSrc = readFileSync(`${ROOT}/public/js/render.js`, 'utf8');
  assert.match(mainSrc, /dashCooldown:\s*tactical\.dashCooldown/);
  assert.match(mainSrc, /state\.dashCooldown\s*=\s*tactical\.dashCooldown/);
  assert.match(mainSrc, /dashState\(info, state\.dashCooldown( \* classOfId\(state\.selfId\)\.dashCd)?\)/);
  assert.match(renderSrc, /this\.dashCooldown\s*=\s*view\?\.dashCooldown/);
  assert.match(renderSrc, /dashState\(info, this\.dashCooldown\)/);
});

// ─────────────────────────────── mandos: LB de Assteroids, un solo flanco
function makePad({ buttons = [], axes = [0, 0, 0, 0] } = {}) {
  return {
    id: 'Xbox Wireless Controller',
    index: 0,
    connected: true,
    mapping: 'standard',
    axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({
      pressed: buttons.includes(i),
      value: buttons.includes(i) ? 1 : 0,
    })),
  };
}

test('readPad/resolveFlightIntent: LB soltar sigue siendo UNA esquiva con dirección de stick', () => {
  const pad = makePad({ buttons: [4], axes: [0.8, 0, 0, 0] });
  const controller = new Controller(() => [pad]);
  controller.setProfile('assteroids-turn');

  const held = controller.poll(0);
  assert.equal(held.assteroids.thrust, true, 'LB propulsa mientras se mantiene');
  assert.equal(held.assteroids.dashReleased, false, 'mantener LB no dispara la evasión');
  assert.equal(held.assteroids.fire, false, 'LB no dispara');

  pad.buttons[4] = { pressed: false, value: 0 };
  const released = controller.poll(16);
  assert.equal(released.assteroids.dashReleased, true, 'soltar LB con dirección = una esquiva');
  const intent = resolveFlightIntent({
    pad: released,
    tacticalProfile: true,
    dashKeys: 0,
    model: 'viper',
  });
  assert.equal(intent.intent.dash, 1, 'la esquiva mantiene la dirección del stick');
  assert.ok(intent.intent.moveX > 0.3);
  assert.equal(intent.intent.fire, false);

  const next = controller.poll(32);
  assert.equal(next.assteroids.dashReleased, false, 'no se repite en frames posteriores');
  const after = resolveFlightIntent({
    pad: next,
    tacticalProfile: true,
    dashKeys: 0,
    model: 'viper',
  });
  assert.equal(after.intent.dash, 0, 'soltar una vez no deja la esquiva emitiéndose 60 Hz');
});

test('readPad conserva la esquiva clásica del stick derecho sin apuntar', () => {
  const classic = readPad(makePad({ axes: [0, 0, -0.9, 0] }), 'citadel');
  assert.equal(classic.tactical.dash, -1);
  const quiet = readPad(makePad({ axes: [0, 0, 0.2, 0] }), 'citadel');
  assert.equal(quiet.tactical.dash, 0);
});
