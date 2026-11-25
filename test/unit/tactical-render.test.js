// Pruebas de la capa visual táctica: public/js/tactical-render.js (dibujo puro)
// y public/js/render.js (pipeline toroidal, cámara y minimapa) con un contexto
// 2D falso.
//
// El stub del contexto aplica las MISMAS restricciones que un canvas real:
//  · save()/restore() deben quedar equilibrados (y nunca cerrar de más);
//  · ningún argumento numérico puede ser NaN/Infinity;
//  · radios y offsets de gradiente no negativos (IndexSizeError en el navegador);
//  · setLineDash exige un array.
// Además registra el fillStyle/strokeStyle vigente en cada fill()/stroke(), lo
// que permite afirmar QUÉ se pintó (perdigón de plasma, cobertura, cruz…).

import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import {
  TACTICAL_FALLBACK,
  TACTICAL_STYLE,
  collectCovers,
  downedBadgeLabel,
  drawCover,
  drawCovers,
  drawCross,
  drawDownedShip,
  drawPlasmaBullet,
  normalizeCover,
  panelPath,
  tacticalOn,
  tacticalPlayer,
  weaponOf,
} from '../../public/js/tactical-render.js';
import { TACTICAL } from '../../shared/tactical.js';

// render.js importa '/shared/…' (resuelto por el servidor estático en el
// navegador). Un hook de resolución mínimamente redirige esos especificadores
// al archivo real, para poder probar el renderer de verdad en Node.
const ROOT_URL = pathToFileURL(`${process.cwd()}/`).href;
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('/shared/')) {
    return next(new URL('shared/' + specifier.slice('/shared/'.length), '${ROOT_URL}').href, context);
  }
  return next(specifier, context);
}`)}`);
const { Renderer } = await import('../../public/js/render.js');

// ───────────────────────────────────────────────────────────── stub de canvas

function makeCtx() {
  const ops = [];
  let depth = 0;
  let maxDepth = 0;
  const props = [
    'fillStyle', 'strokeStyle', 'globalAlpha', 'lineWidth', 'lineCap', 'font',
    'textAlign', 'textBaseline', 'shadowColor', 'shadowBlur',
  ];
  const stack = [];

  const finite = (name, args) => {
    for (const a of args) {
      if (typeof a === 'number' && !Number.isFinite(a)) {
        throw new Error(`${name}: argumento no finito (${String(a)})`);
      }
    }
  };
  const rec = (name, ...args) => {
    finite(name, args);
    const op = [name, ...args];
    ops.push(op);
    return op;
  };

  const ctx = {
    ops,
    get depth() { return depth; },
    get maxDepth() { return maxDepth; },
    fillStyle: '#000',
    strokeStyle: '#000',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    shadowColor: 'rgba(0,0,0,0)',
    shadowBlur: 0,
    /** Instantánea de las propiedades que un canvas real restaura en restore(). */
    snapshot() {
      const out = {};
      for (const p of props) out[p] = ctx[p];
      return out;
    },
    save() {
      depth += 1;
      maxDepth = Math.max(maxDepth, depth);
      stack.push(ctx.snapshot());
      ops.push(['save']);
    },
    restore() {
      depth -= 1;
      ops.push(['restore']);
      if (depth < 0) throw new Error('restore() sin save()');
      const prev = stack.pop();
      for (const p of props) ctx[p] = prev[p];
    },
    translate: (x, y) => rec('translate', x, y),
    rotate: (a) => rec('rotate', a),
    setTransform: (...a) => rec('setTransform', ...a),
    beginPath: () => rec('beginPath'),
    closePath: () => rec('closePath'),
    moveTo: (x, y) => rec('moveTo', x, y),
    lineTo: (x, y) => rec('lineTo', x, y),
    arc: (x, y, r, a0, a1) => {
      if (!(r >= 0)) throw new Error(`arc(): radio negativo (${r})`);
      return rec('arc', x, y, r, a0, a1);
    },
    rect: (...a) => rec('rect', ...a),
    roundRect: (...a) => {
      if (a[2] < 0 || a[3] < 0) throw new Error('roundRect(): tamaño negativo');
      return rec('roundRect', ...a);
    },
    fillRect: (...a) => rec('fillRect', ...a),
    strokeRect: (...a) => rec('strokeRect', ...a),
    clip: () => rec('clip'),
    fill() { ops.push(['fill', ctx.fillStyle, ctx.globalAlpha]); },
    stroke() { ops.push(['stroke', ctx.strokeStyle, ctx.globalAlpha]); },
    setLineDash(dash) {
      if (!Array.isArray(dash)) throw new Error('setLineDash(): se esperaba un array');
      finite('setLineDash', dash);
      ops.push(['setLineDash', ...dash]);
    },
    measureText(text) { return { width: String(text).length * 6 }; },
    fillText(text, x, y) { return rec('fillText', String(text), x, y); },
    createRadialGradient(x0, y0, r0, x1, y1, r1) {
      if (r0 < 0 || r1 < 0) throw new Error('createRadialGradient(): radio negativo');
      finite('createRadialGradient', [x0, y0, r0, x1, y1, r1]);
      ops.push(['createRadialGradient', x0, y0, r0, x1, y1, r1]);
      return { addColorStop: (o, c) => checkStop(o, c) };
    },
    createLinearGradient(x0, y0, x1, y1) {
      finite('createLinearGradient', [x0, y0, x1, y1]);
      ops.push(['createLinearGradient', x0, y0, x1, y1]);
      return { addColorStop: (o, c) => checkStop(o, c) };
    },
  };
  return ctx;
}

function checkStop(offset, color) {
  if (!(offset >= 0 && offset <= 1)) throw new Error(`addColorStop(): offset fuera de rango (${offset})`);
  if (typeof color !== 'string' || !color) throw new Error('addColorStop(): color inválido');
}

function makeCanvas(w = 1280, h = 720) {
  const ctx = makeCtx();
  return {
    ctx,
    width: w,
    height: h,
    clientWidth: w,
    clientHeight: h,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h }),
  };
}

const alphaOf = (color) => {
  const m = /rgba?\(([^)]+)\)/.exec(String(color));
  if (!m) return null;
  const parts = m[1].split(',').map((v) => Number(v.trim()));
  return parts.length === 4 ? parts[3] : 1;
};

/** Centros de las cruces dibujadas (patrón moveTo/lineTo de drawCross). */
function crossCenters(ops) {
  const out = [];
  for (let i = 0; i + 3 < ops.length; i++) {
    const a = ops[i];
    const b = ops[i + 1];
    const c = ops[i + 2];
    const d = ops[i + 3];
    if (a[0] !== 'moveTo' || b[0] !== 'lineTo' || c[0] !== 'moveTo' || d[0] !== 'lineTo') continue;
    if (Math.abs(a[2] - b[2]) > 1e-9 || Math.abs(c[1] - d[1]) > 1e-9) continue;
    const cx = (a[1] + b[1]) / 2;
    const cy = a[2];
    const vx = c[1];
    const vy = (c[2] + d[2]) / 2;
    if (Math.abs(vx - cx) > 1e-9 || Math.abs(vy - cy) > 1e-9) continue;
    out.push({ x: cx, y: cy, size: Math.abs(b[1] - a[1]) / 2 });
  }
  return out;
}

// ─────────────────────────────────────────────────────────── unidad: estado

test('TACTICAL_FALLBACK es el contrato compartido, no una copia', () => {
  assert.equal(TACTICAL_FALLBACK, TACTICAL);
  assert.equal(TACTICAL.downed.reviveRadius, 90);
  assert.equal(TACTICAL.shotgun.pellets, 7);
});

test('tacticalOn solo se activa con una bandera explícita', () => {
  assert.equal(tacticalOn({ tactical: true }), true);
  assert.equal(tacticalOn({ tactical: { on: true } }), true);
  for (const view of [undefined, null, {}, { tactical: false }, { tactical: 'koth' }, { mode: 'koth' }]) {
    assert.equal(tacticalOn(view), false, `no debe asumir perfil táctico en ${JSON.stringify(view)}`);
  }
});

test('tacticalPlayer normaliza el contrato y distingue derribado de muerto', () => {
  const bare = tacticalPlayer({ downed: true });
  assert.equal(bare.downed, true);
  assert.equal(bare.revivable, true);
  assert.equal(bare.downedRemaining, TACTICAL.downed.seconds);
  assert.equal(bare.downedHp, TACTICAL.downed.hp);

  const doomed = tacticalPlayer({ downed: true, downedRemaining: 0 });
  assert.equal(doomed.revivable, false, 'downedRemaining 0 = muerto, no rescatable');

  const alive = tacticalPlayer({ alive: true, weapon: 'plasma', dashCd: 1.4, reviveProgress: 3 });
  assert.equal(alive.downed, false);
  assert.equal(alive.weapon, 'plasma');
  assert.equal(alive.dashCd, 1.4);
  assert.equal(alive.reviveProgress, 1, 'el progreso se acota a 0..1');
  assert.equal(alive.downedHp, 0);

  assert.equal(tacticalPlayer({ weapon: 'escopeta' }).weapon, 'auto');
  assert.equal(tacticalPlayer({ dashCd: -5 }).dashCd, 0);
  assert.equal(weaponOf(undefined), 'auto');
});

test('downedBadgeLabel usa la plaza estable y marca la nave propia', () => {
  assert.equal(downedBadgeLabel({ slot: 3 }, false), '3P');
  assert.equal(downedBadgeLabel({ slot: 1 }, true), '1P · TÚ');
  assert.equal(downedBadgeLabel({ slot: 1, badge: { label: '2P' } }, false), '2P');
  assert.equal(downedBadgeLabel({}, true), 'TÚ');
  assert.equal(downedBadgeLabel({ name: 'Vega' }, false), 'Vega');
});

test('las coberturas se normalizan y las destruidas desaparecen', () => {
  assert.equal(normalizeCover(null), null);
  assert.equal(normalizeCover({ x: 'x', y: 1 }), null, 'coordenadas inválidas fuera');
  const full = normalizeCover({ id: 7, x: 10, y: 20 });
  assert.deepEqual(full, { id: 7, x: 10, y: 20, r: TACTICAL.cover.radius, hp: TACTICAL.cover.hp, maxHp: TACTICAL.cover.hp });
  const hurt = normalizeCover({ id: 8, x: 0, y: 0, r: 40, hp: 900, maxHp: 320 });
  assert.equal(hurt.hp, 320, 'la vida nunca supera el máximo');
  assert.equal(normalizeCover({ id: 9, x: 0, y: 0, hp: 0 }), null, 'hp 0 no se pinta como bloque fantasma');

  const covers = collectCovers({ covers: [{ x: 1, y: 2 }, null, { x: 3, y: 4, hp: 0 }, { id: 'z', x: 5, y: 6 }] });
  assert.equal(covers.length, 2);
  assert.equal(covers[0].id, 'c0', 'sin id se genera uno estable por índice');
  assert.equal(covers[1].id, 'z');
  assert.deepEqual(collectCovers({}), []);
  assert.deepEqual(collectCovers(undefined), []);
});

// ────────────────────────────────────────────────── unidad: dibujo puro

test('drawCover pinta placa hexagonal, grietas y barra solo si está dañada', () => {
  const ctx = makeCtx();
  drawCover(ctx, normalizeCover({ id: 'a', x: 100, y: 100, hp: 320, maxHp: 320 }), { time: 1 });
  assert.equal(ctx.depth, 0, 'save/restore equilibrados');
  assert.equal(ctx.maxDepth, 1, 'un único nivel de ahorro por cobertura');
  assert.equal(ctx.ops.filter((o) => o[0] === 'roundRect').length, 0, 'sin daño no hay barra');

  const hurt = makeCtx();
  drawCover(hurt, normalizeCover({ id: 'a', x: 100, y: 100, hp: 90, maxHp: 320 }), { time: 1 });
  assert.equal(hurt.depth, 0);
  assert.ok(hurt.ops.some((o) => o[0] === 'roundRect'), 'la barra de vida aparece al dañarse');
  const dashed = hurt.ops.filter((o) => o[0] === 'fill' && alphaOf(o[1]) != null);
  assert.ok(dashed.length > 0);
  assert.ok(hurt.ops.some((o) => o[0] === 'stroke'), 'grietas/borde con trazo');
});

test('drawCovers acepta lista o vista y no se rompe con datos sucios', () => {
  const ctx = makeCtx();
  const drawn = drawCovers(ctx, { covers: [{ id: 1, x: 5, y: 5 }, null, { x: 9, y: 9, hp: 0 }] });
  assert.equal(drawn, 1);
  assert.equal(ctx.depth, 0);
  const ctx2 = makeCtx();
  assert.equal(drawCovers(ctx2, [{ id: 2, x: 1, y: 1 }]), 1);
  assert.equal(drawCovers(ctx2, null), 0);
  assert.equal(ctx2.depth, 0);
});

test('las coberturas comparten un único gradiente por contexto a 60 fps', () => {
  const view = { covers: Array.from({ length: 6 }, (_, i) => ({ id: i, x: i * 100, y: 50, r: 62, hp: 320, maxHp: 320 })) };
  const ctx = makeCtx();
  for (let frame = 0; frame < 30; frame++) drawCovers(ctx, view);
  const gradients = ctx.ops.filter((o) => o[0] === 'createRadialGradient').length;
  assert.equal(gradients, 1, `un gradiente por contexto y radio, obtuve ${gradients}`);

  // Otro contexto estrena su propia caché (nunca se comparten objetos entre canvas).
  const other = makeCtx();
  drawCovers(other, view);
  assert.equal(other.ops.filter((o) => o[0] === 'createRadialGradient').length, 1);
});

test('drawDownedShip dibuja el derribo con etiqueta, SOS y barra (alive=false)', () => {
  const ctx = makeCtx();
  const player = {
    id: 'me', x: 200, y: 150, angle: 0.4, alive: false, downed: true,
    downedRemaining: 8.4, reviveProgress: 0.25, downedHp: 20, slot: 1,
  };
  const info = tacticalPlayer(player);
  drawDownedShip(ctx, player, { time: 2, radius: 13, color: '#3ff2ff', scale: 1, isSelf: true, info, label: '1P · TÚ', seconds: TACTICAL.downed.seconds, downedMaxHp: TACTICAL.downed.hp, helpInRange: false });
  assert.equal(ctx.depth, 0, 'save/restore equilibrados');
  const texts = ctx.ops.filter((o) => o[0] === 'fillText').map((o) => o[1]);
  assert.ok(texts.some((t) => t.includes('1P')), `la etiqueta propia debe salir: ${texts.join(' | ')}`);
  assert.ok(texts.some((t) => t.includes('+9s')), `el tiempo restante se redondea hacia arriba: ${texts.join(' | ')}`);
  assert.ok(ctx.ops.filter((o) => o[0] === 'arc').length >= 3, 'pulso SOS');

  // Maquetación: chip arriba de la nave y barra justo debajo, sin solaparse.
  const rects = ctx.ops.filter((o) => o[0] === 'roundRect');
  assert.ok(rects.length >= 2, 'chip de rescate + barra');
  const [chip, bar] = rects;
  assert.ok(chip[2] + chip[4] <= player.y, 'el chip va por encima de la nave');
  assert.ok(bar[2] + 0.001 >= chip[2] + chip[4], 'la barra no se solapa con el chip');
  assert.ok(bar[3] > 0 && bar[4] > 0, 'barra con tamaño real');

  // Sin bandera de rescate en rango no aparece el aviso de tecla.
  assert.equal(texts.includes('F · RESCATE'), false);
});

test('drawDownedShip avisa del rescate cuando el aliado está en rango', () => {
  const ctx = makeCtx();
  const player = { x: 0, y: 0, angle: 0, alive: false, downed: true, downedRemaining: 3, slot: 2, downedHp: 50 };
  drawDownedShip(ctx, player, { time: 0.5, scale: 0.72, info: tacticalPlayer(player), label: '2P', helpInRange: true });
  assert.equal(ctx.depth, 0);
  const texts = ctx.ops.filter((o) => o[0] === 'fillText').map((o) => o[1]);
  assert.ok(texts.includes('F · RESCATE'), `falta el aviso de rescate: ${texts.join(' | ')}`);
});

test('drawDownedShip sobrevive a un contrato parcial de otro equipo', () => {
  const ctx = makeCtx();
  // Solo `downed`: sin campos numéricos. Debe caer en los valores del contrato.
  drawDownedShip(ctx, { id: 'x', x: 10, y: 10, downed: true }, { time: 0, scale: 1 });
  assert.equal(ctx.depth, 0);
  assert.ok(ctx.maxDepth <= 2, 'scopes anidados acotados (cuerpo + pulso SOS)');
  const texts = ctx.ops.filter((o) => o[0] === 'fillText').map((o) => o[1]);
  assert.ok(texts.some((t) => t === `+${TACTICAL.downed.seconds}s`), texts.join(' | '));
});

test('las funciones de dibujo no dejan estado del contexto abierto', () => {
  const cover = normalizeCover({ id: 'a', x: 100, y: 100, hp: 90, maxHp: 320 });
  const downed = { id: 'd', x: 200, y: 150, angle: 0.4, downed: true, downedRemaining: 8.4, reviveProgress: 0.25, downedHp: 20, slot: 1 };
  const cases = [
    ['drawCover', (ctx) => drawCover(ctx, cover, { time: 1 })],
    ['drawDownedShip', (ctx) => drawDownedShip(ctx, downed, { time: 1, scale: 0.72, isSelf: true, info: tacticalPlayer(downed), helpInRange: true, label: '1P · TÚ' })],
    ['drawPlasmaBullet', (ctx) => drawPlasmaBullet(ctx, { x: 10, y: 20, angle: 0.3 })],
    ['drawCross', (ctx) => drawCross(ctx, 5, 6, 4, '#ffffff', 2)],
    ['panelPath', (ctx) => panelPath(ctx, 0, 0, 40, 12, 6)],
  ];
  for (const [name, run] of cases) {
    const ctx = makeCtx();
    const before = ctx.snapshot();
    run(ctx);
    assert.equal(ctx.depth, 0, `${name}: save/restore equilibrados`);
    assert.deepEqual(ctx.snapshot(), before, `${name}: deja el contexto como lo encontró`);
  }
});

test('drawPlasmaBullet usa el naranja del plasma y traza corto', () => {
  const ctx = makeCtx();
  drawPlasmaBullet(ctx, { x: 10, y: 20, angle: 0.3, kind: 'plasma' });
  assert.equal(ctx.depth, 0);
  const fills = ctx.ops.filter((o) => o[0] === 'fill').map((o) => String(o[1]));
  assert.ok(fills.some((c) => String(c).includes('255, 244, 224')), 'núcleo cálido del perdigón');
  assert.ok(fills.every((c) => alphaOf(c) == null || alphaOf(c) >= 0));

  const ctx2 = makeCtx();
  drawPlasmaBullet(ctx2, { x: 0, y: 0 }, { color: TACTICAL_STYLE.plasma });
  assert.ok(ctx2.ops.some((o) => o[0] === 'fill' && String(o[1]).includes('255, 165, 82')), 'perdigón naranja');
  // Rastro corto: 3 gotas + perdigón + núcleo, nunca 20 px de cola.
  const arcs = ctx2.ops.filter((o) => o[0] === 'arc');
  assert.equal(arcs.length, 5);
  assert.ok(arcs.every((o) => o[3] <= 4), `radio de perdigón pequeño: ${arcs.map((o) => o[3]).join(',')}`);
  assert.equal(ctx2.depth, 0);
});

test('drawCross marca el centro exacto y valida su tamaño', () => {
  const ctx = makeCtx();
  drawCross(ctx, 5, 6, 4, '#ffffff', 2);
  assert.equal(ctx.depth, 0);
  assert.equal(crossCenters(ctx.ops).length, 1);
  assert.deepEqual(crossCenters(ctx.ops)[0], { x: 5, y: 6, size: 4 });
  // Un tamaño absurdo (0) no debe degenerar en un punto invisible.
  const tiny = makeCtx();
  drawCross(tiny, 0, 0, 0, '#ffffff', 1);
  assert.equal(crossCenters(tiny.ops)[0].size, 1.5);
});

// ─────────────────────────────────────── integración: renderer real + vista

const PLAYER = (extra) => ({
  vx: 0, vy: 0, angle: 0, protected: 0, thrusting: false, boosting: false,
  shield: false, rapid: false, spread: false, bot: false, ...extra,
});

/** Vista canónica: la propia viva con plasma y un aliado derribado en rango. */
function tacticalView(overrides = {}) {
  return {
    tactical: true,
    mode: 'koth',
    phase: 'playing',
    countdown: 0,
    seed: 3,
    world: { w: 1800, h: 1200 },
    hill: { x: 900, y: 700, r: 215, remaining: 30, nextX: null, nextY: null },
    hillStatus: 'cyan',
    timeLeft: 120,
    wave: 0,
    lives: 0,
    players: [
      PLAYER({
        id: 'self', team: 'cyan', x: 400, y: 400, hp: 100, alive: true, downed: false,
        downedRemaining: 0, reviveProgress: 0, downedHp: 0, dashCd: 1.2, weapon: 'plasma',
        slot: 1, name: 'Yo', color: '#3ff2ff', thrusting: true,
      }),
      PLAYER({
        id: 'mate', team: 'cyan', x: 430, y: 430, hp: 0, alive: false, downed: true,
        downedRemaining: 6.2, reviveProgress: 0.3, downedHp: 30, dashCd: 0, weapon: 'auto',
        slot: 2, name: 'Par', color: '#3ff2ff',
      }),
      PLAYER({
        id: 'dead', team: 'coral', x: 100, y: 100, hp: 0, alive: false, downed: false,
        downedRemaining: 0, reviveProgress: 0, downedHp: 0, dashCd: 0, weapon: 'auto',
        slot: 0, name: 'Fin', color: '#ff6b5e',
      }),
    ],
    bullets: [
      { x: 500, y: 500, angle: 0, kind: 'plasma', team: 'cyan', color: '#3ff2ff' },
      { x: 520, y: 520, angle: 1, team: 'coral', color: '#ff6b5e' },
    ],
    asteroids: [{ id: 1, x: 600, y: 900, angle: 0, size: 1, hp: 70 }],
    pickups: [{ id: 1, x: 700, y: 700, type: 'repair', remaining: 10 }],
    covers: [
      { id: 'c1', x: 800, y: 500, r: 62, hp: 160, maxHp: 320 },
      { id: 'c2', x: 300, y: 1000, r: 62, hp: 320, maxHp: 320 },
    ],
    ...overrides,
  };
}

/** La propia derribada (para la cámara y el dibujo sin `alive`). */
function downedSelfView(overrides = {}) {
  const view = tacticalView();
  return tacticalView({
    ...overrides,
    players: view.players.map((p) => (p.id === 'self'
      ? { ...p, alive: false, downed: true, downedRemaining: 8.4, reviveProgress: 0, downedHp: 20 }
      : p.id === 'mate'
        ? { ...p, alive: true, downed: false, downedRemaining: 0, weapon: 'auto' }
        : p)),
  });
}

function newRenderer() {
  const canvas = makeCanvas(1280, 720);
  const renderer = new Renderer(canvas, { world: { w: 1800, h: 1200 }, cameraMode: 'follow', zoom: 1 });
  return { renderer, canvas, ctx: canvas.ctx };
}

const drawFrame = (renderer, view, extra = {}) => renderer.draw(view, {
  dt: 1 / 60,
  selfId: 'self',
  camera: { mode: 'follow', zoom: 1 },
  shake: { x: 0, y: 0 },
  chrome: { touch: false },
  ...extra,
});

/** Índice del `clip` del minimapa (su interior es lo último que se dibuja). */
function minimapClipIndex(ctx, view) {
  for (let i = 0; i < ctx.ops.length; i++) {
    const op = ctx.ops[i];
    if (op[0] !== 'fillRect' || !(op[3] > 60 && op[4] > 40)) continue;
    if (Math.abs(op[3] / op[4] - view.world.w / view.world.h) < 0.02) {
      const clip = ctx.ops.findIndex((o, k) => k > i && o[0] === 'clip');
      return { rect: op, clip };
    }
  }
  return null;
}

test('el renderer pinta un frame táctico completo sin fugas de estado', () => {
  const { renderer, ctx } = newRenderer();
  const view = tacticalView();
  const before = ctx.snapshot();
  drawFrame(renderer, view);

  assert.equal(ctx.depth, 0, 'la pila de contextos queda equilibrada');
  assert.ok(ctx.maxDepth >= 2, 'se usan scopes anidados (tile + elemento)');

  // El frame solo deja "sucio" el color de borrado (el barrido inicial a
  // pantalla completa); la opacidad y el desenfoque SÍ deben quedar limpios.
  const after = ctx.snapshot();
  assert.equal(after.globalAlpha, before.globalAlpha, 'sin alfa colgado entre naves');
  assert.equal(after.shadowBlur, before.shadowBlur, 'sin resplandor colgado');
  const lastTransform = [...ctx.ops].reverse().find((o) => o[0] === 'setTransform');
  assert.deepEqual(lastTransform.slice(1), [1, 0, 0, 1, 0, 0], 'el frame termina con la transformación identidad');

  const translations = ctx.ops.filter((o) => o[0] === 'translate').map((o) => `${o[1]},${o[2]}`);
  assert.ok(translations.includes('800,500'), 'la cobertura c1 se dibuja en su posición de mundo');
  assert.ok(translations.includes('300,1000'), 'la cobertura c2 se dibuja en su posición de mundo');
  assert.ok(translations.includes('430,430'), 'la nave derribada del aliado se dibuja en su posición');

  const texts = ctx.ops.filter((o) => o[0] === 'fillText').map((o) => o[1]);
  assert.ok(texts.includes('PLASMA'), `chip de arma propia: ${texts.join(' | ')}`);
  assert.ok(texts.some((t) => t.includes('2P')), `etiqueta del aliado derribado: ${texts.join(' | ')}`);
  assert.ok(texts.includes('F · RESCATE'), 'en rango de rescate el aviso de tecla aparece');

  // El perdigón de plasma comparte el naranja del prototipo…
  assert.ok(ctx.ops.some((o) => o[0] === 'fill' && String(o[1]).includes('255, 165, 82')));
  // …y la bala clásica conserva su trazo largo de color de dueño.
  assert.ok(ctx.ops.some((o) => o[0] === 'stroke' && String(o[1]) === '#ff6b5e'));
  // El corpus muerto (sin downed) no se pinta.
  assert.equal(translations.includes('100,100'), false, 'una nave muerta no se dibuja');
});

test('el derribo propio se dibuja aunque alive esté apagado', () => {
  const { renderer, ctx } = newRenderer();
  drawFrame(renderer, downedSelfView());
  assert.equal(ctx.depth, 0);
  const texts = ctx.ops.filter((o) => o[0] === 'fillText').map((o) => o[1]);
  assert.ok(texts.some((t) => t.includes('1P')), `etiqueta 1P del derribado propio: ${texts.join(' | ')}`);
  assert.ok(texts.some((t) => t.includes('+9s')), 'temporizador de derribo visible');
});

test('la vista no táctica no dibuja nada del prototipo', () => {
  const { renderer, ctx } = newRenderer();
  const base = tacticalView();
  drawFrame(renderer, tacticalView({
    tactical: false,
    // Sin perfil táctico el servidor manda balas normales (kind ausente).
    bullets: base.bullets.map((b) => ({ ...b, kind: undefined })),
  }));

  const translations = ctx.ops.filter((o) => o[0] === 'translate').map((o) => `${o[1]},${o[2]}`);
  assert.equal(translations.includes('800,500'), false, 'sin tac no hay coberturas');
  assert.equal(ctx.ops.some((o) => o[0] === 'fill' && String(o[1]).includes('255, 165, 82')), false, 'sin tac no hay plasma');
  assert.equal(ctx.ops.some((o) => o[0] === 'fill' && /rgba\(150, 175, 205/.test(String(o[1]))), false, 'ni puntos de cobertura');
  const texts = ctx.ops.filter((o) => o[0] === 'fillText').map((o) => o[1]);
  assert.equal(texts.includes('PLASMA'), false, 'el chip de arma solo existe en táctico');
  assert.equal(texts.includes('F · RESCATE'), false, 'sin tac no hay aviso de rescate');
  assert.equal(ctx.depth, 0);
});

test('el minimapa marca a los derribados con una cruz y a las coberturas con puntos', () => {
  const { renderer, ctx } = newRenderer();
  const view = tacticalView();
  drawFrame(renderer, view);

  const map = minimapClipIndex(ctx, view);
  assert.ok(map, 'el minimapa se dibuja en seguimiento');
  const sx = map.rect[3] / view.world.w;
  const sy = map.rect[4] / view.world.h;

  // Solo se miran las cruces DENTRO del minimapa (tras su clip).
  const crosses = crossCenters(ctx.ops.slice(map.clip));
  const mate = view.players.find((p) => p.id === 'mate');
  const ally = crosses.find((c) => Math.abs(c.x - mate.x * sx) < 0.5 && Math.abs(c.y - mate.y * sy) < 0.5);
  assert.ok(ally, `cruz del aliado derribado en el minimapa: ${JSON.stringify(crosses)}`);
  assert.ok(crosses.length >= 1 && crosses.every((c) => c.size > 2), 'cruces legibles, no puntos');

  // La propia (viva) sigue siendo un punto, no una cruz.
  const self = view.players.find((p) => p.id === 'self');
  assert.equal(
    crosses.some((c) => Math.abs(c.x - self.x * sx) < 0.5 && Math.abs(c.y - self.y * sy) < 0.5),
    false,
    'una nave viva no lleva cruz',
  );

  // Puntos de cobertura: círculos gris azulado de radio pequeño.
  const dots = ctx.ops.filter((o) => o[0] === 'fill' && /rgba\(150, 175, 205/.test(String(o[1])));
  assert.ok(dots.length >= 2, 'las coberturas aparecen como puntos gris azulado');
});

test('la cámara sigue a la nave derribada y no se pasea al desaparecer del snapshot', () => {
  const { renderer } = newRenderer();
  const view = downedSelfView();
  drawFrame(renderer, view);
  assert.ok(Math.abs(renderer.cameraCenter.x - 400) < 1, `cámara en la nave derribada: ${JSON.stringify(renderer.cameraCenter)}`);
  assert.ok(Math.abs(renderer.cameraCenter.y - 400) < 1);
  assert.equal(renderer.cameraTracking, true, 'un derribado sigue siendo objetivo de cámara');

  // Derribo resuelto a muerte: el jugador desaparece del snapshot.
  const gone = { ...view, players: view.players.filter((p) => p.id !== 'self') };
  drawFrame(renderer, gone);
  assert.ok(Math.abs(renderer.cameraCenter.x - 400) < 40, 'no salta al centro del mundo');
  assert.ok(Math.abs(renderer.cameraCenter.y - 400) < 40);

  // Resucitado: vuelve a seguir sin teletransporte brusco.
  const revived = {
    ...view,
    players: view.players.map((p) => (p.id === 'self'
      ? { ...p, alive: true, downed: false, downedRemaining: 0, reviveProgress: 0, x: 405, y: 404 }
      : p)),
  };
  drawFrame(renderer, revived);
  assert.equal(renderer.cameraTracking, true);
  assert.ok(Math.abs(renderer.cameraCenter.x - 405) < 5);
  assert.ok(Math.abs(renderer.cameraCenter.y - 404) < 5);
});

test('la arena completa (overview) no dibuja minimapa y mantiene el equilibrio', () => {
  const canvas = makeCanvas(1280, 720);
  const renderer = new Renderer(canvas, { world: { w: 1800, h: 1200 }, cameraMode: 'overview' });
  const view = tacticalView();
  renderer.draw(view, { dt: 1 / 60, selfId: 'self', camera: { mode: 'overview' }, shake: { x: 0, y: 0 } });
  assert.equal(canvas.ctx.depth, 0);
  assert.equal(minimapClipIndex(canvas.ctx, view), null, 'sin minimapa en overview');
  const translations = canvas.ctx.ops.filter((o) => o[0] === 'translate').map((o) => `${o[1]},${o[2]}`);
  assert.ok(translations.includes('800,500'), 'las coberturas se siguen pintando en la arena entera');
});
