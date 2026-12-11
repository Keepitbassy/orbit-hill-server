// Pruebas de la capa visual de la Ciudadela: public/js/battlefield-render.js,
// public/js/ship-models.js y su integración en public/js/render.js.
//
// Se usan dos niveles:
//   1. unidad pura sobre cada función de dibujo con un contexto 2D falso
//      estricto (save/restore equilibrados, sin NaN, setLineDash con array,
//      radios de gradiente no negativos);
//   2. el Renderer REAL pintando un frame de Ciudadela, para comprobar lo que
//      de verdad ve el jugador: pisos, weapon pads, humo por encima de las
//      naves, enemigos ocultos por humo (mundo Y minimapa) y aliados derribados
//      siempre visibles.
//
// Nada de regex sobre el código fuente ni snapshots espejo: se afirma sobre lo
// que se pinta (ops del stub) y sobre la geometría declarada.

import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

import { SHIP } from '../../shared/constants.js';
import { SHIP_HULLS, shipHull } from '../../shared/ships.js';
import {
  PAD_RADIUS,
  PAD_STYLE,
  SMOKE_STYLE,
  battlefieldId,
  battlefieldLayout,
  collectPads,
  collectSmokes,
  collectZones,
  drawAimReticle,
  drawFloorZones,
  drawMinimapPads,
  drawMinimapSmokes,
  drawMinimapWalls,
  drawSmokeCloud,
  drawSmokes,
  drawWeaponPad,
  drawWeaponPads,
  hiddenBySmoke,
  layoutCovers,
  layoutPads,
  layoutZones,
  normalizePad,
  normalizeSmoke,
  normalizeZone,
  smokeBlocks,
  smokeCircles,
} from '../../public/js/battlefield-render.js';
import { drawHullThruster, drawShipHull, drawWreckHull, hullPoints, modelTag } from '../../public/js/ship-models.js';
import { NEON_HULLS } from '../../public/js/sprite-hulls.js';

// render.js importa '/shared/…' (lo resuelve el servidor estático en el
// navegador): un hook mínimo lo redirige al archivo real para poder probar el
// pipeline completo en Node.
const ROOT_URL = pathToFileURL(`${process.cwd()}/`).href;
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('/shared/')) {
    return next(new URL('shared/' + specifier.slice('/shared/'.length), '${ROOT_URL}').href, context);
  }
  return next(specifier, context);
}`)}`);
const { Renderer } = await import('../../public/js/render.js');

// ───────────────────────────────────────────────────────── stub de canvas

/** Contexto 2D falso con las mismas restricciones que un canvas real. */
function makeCtx() {
  const ops = [];
  const stack = [];
  let depth = 0;
  let maxDepth = 0;
  const props = [
    'fillStyle', 'strokeStyle', 'globalAlpha', 'lineWidth', 'lineCap', 'lineJoin', 'font',
    'textAlign', 'textBaseline', 'shadowColor', 'shadowBlur',
  ];

  const finite = (name, args) => {
    for (const a of args) {
      if (typeof a === 'number' && !Number.isFinite(a)) throw new Error(`${name}: argumento no finito (${String(a)})`);
    }
  };
  const rec = (name, ...args) => {
    finite(name, args);
    const op = [name, ...args];
    ops.push(op);
    return op;
  };
  const checkStop = (offset, color) => {
    if (!(offset >= 0 && offset <= 1)) throw new Error(`addColorStop(): offset fuera de rango (${offset})`);
    if (typeof color !== 'string' || !color) throw new Error('addColorStop(): color inválido');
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
    lineJoin: 'miter',
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    shadowColor: 'rgba(0,0,0,0)',
    shadowBlur: 0,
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
    scale: (x, y) => rec('scale', x, y),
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
    drawImage: (...a) => rec('drawImage', ...a, ctx.globalAlpha),
    roundRect: (...a) => {
      if (a[2] < 0 || a[3] < 0) throw new Error('roundRect(): tamaño negativo');
      return rec('roundRect', ...a);
    },
    fillRect: (...a) => rec('fillRect', ...a),
    strokeRect: (...a) => rec('strokeRect', ...a),
    clip: () => rec('clip'),
    fill(...paths) { ops.push(['fill', ctx.fillStyle, ctx.globalAlpha, ...paths]); },
    stroke(...paths) { ops.push(['stroke', ctx.strokeStyle, ctx.globalAlpha, ...paths]); },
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
      return { addColorStop: checkStop };
    },
    createLinearGradient(x0, y0, x1, y1) {
      finite('createLinearGradient', [x0, y0, x1, y1]);
      ops.push(['createLinearGradient', x0, y0, x1, y1]);
      return { addColorStop: checkStop };
    },
  };
  return ctx;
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

const textsOf = (ctx) => ctx.ops.filter((o) => o[0] === 'fillText').map((o) => o[1]);
const translationsOf = (ctx) => ctx.ops.filter((o) => o[0] === 'translate').map((o) => `${o[1]},${o[2]}`);

/** Centros de las cruces dibujadas (patrón moveTo/lineTo de drawCross),
 *  a partir del índice `from` (p. ej. el clip del minimapa). */
function crossCenters(ops, from = 0) {
  const out = [];
  for (let i = Math.max(0, from); i + 3 < ops.length; i++) {
    const [a, b, c, d] = [ops[i], ops[i + 1], ops[i + 2], ops[i + 3]];
    if (a[0] !== 'moveTo' || b[0] !== 'lineTo' || c[0] !== 'moveTo' || d[0] !== 'lineTo') continue;
    if (Math.abs(a[2] - b[2]) > 1e-9 || Math.abs(c[1] - d[1]) > 1e-9) continue;
    const cx = (a[1] + b[1]) / 2;
    const cy = a[2];
    const vy = (c[2] + d[2]) / 2;
    if (Math.abs(c[1] - cx) > 1e-9 || Math.abs(vy - cy) > 1e-9) continue;
    out.push({ x: cx, y: cy, size: Math.abs(b[1] - a[1]) / 2 });
  }
  return out;
}

/** Cruces DENTRO del minimapa (las del HUD, con su tamaño pequeño). */
function mapCrosses(ctx, box) {
  return crossCenters(ctx.ops, box.clip)
    .filter((c) => c.size <= 4 && c.x <= box.rect[3] + 1 && c.y <= box.rect[4] + 1);
}

/** Índice del `clip` del minimapa y su rectángulo de fondo. */
function minimapBox(ctx, world) {
  for (let i = 0; i < ctx.ops.length; i++) {
    const op = ctx.ops[i];
    if (op[0] !== 'fillRect' || !(op[3] > 60 && op[4] > 40)) continue;
    if (Math.abs(op[3] / op[4] - world.w / world.h) < 0.02) {
      const clip = ctx.ops.findIndex((o, k) => k > i && o[0] === 'clip');
      return { rect: op, clip, sx: op[3] / world.w, sy: op[4] / world.h };
    }
  }
  return null;
}

// ───────────────────────────────────────────────── vista de Ciudadela

const CITADEL_VIEW = {
  tactical: true,
  battlefield: 'citadel',
  mode: 'tdm',
  phase: 'playing',
  countdown: 0,
  world: { w: 1800, h: 1200 },
  hill: { x: 900, y: 600, r: 215, remaining: 30, nextX: null, nextY: null },
  zones: [
    { id: 'courtyard', label: 'Patio', x: 300, y: 60, w: 1200, h: 260 },
    { id: 'pavilion', label: 'Pabellón', x: 700, y: 380, w: 400, h: 440 },
    { id: 'garden', label: 'Jardín', x: 120, y: 500, w: 300, h: 220 },
    { id: 'reactor', label: 'Reactor', x: 1380, y: 500, w: 300, h: 220 },
  ],
  weaponPads: [
    { id: 'padSniper', x: 900, y: 150, type: 'sniper', remaining: 0 },
    { id: 'padBoomer', x: 900, y: 1050, type: 'boomer', remaining: 0 },
    { id: 'padSmokeW', x: 430, y: 370, type: 'smoke', remaining: 6.4 },
  ],
  covers: [
    { id: 1, key: 'wall-pav-w', kind: 'wall', x: 610, y: 600, w: 26, h: 188, r: 95, hp: 640, maxHp: 640, variant: 1 },
    { id: 2, key: 'blk-court-c', kind: 'block', x: 900, y: 190, w: 110, h: 90, r: 71, hp: 160, maxHp: 320, variant: 0 },
    { id: 3, key: 'tower-garden-n', kind: 'block', x: 300, y: 420, w: 96, h: 84, r: 64, hp: 320, maxHp: 320, variant: 2 },
  ],
  players: [
    {
      id: 'self', team: 'cyan', x: 380, y: 420, hp: 100, maxHp: 100, alive: true, downed: false,
      angle: 0, name: 'Núcleo', color: '#3ff2ff', thrusting: true, weapon: 'sniper', ammoSniper: 3,
      dashCd: 0, badge: { label: '1P', progress: 1 },
    },
    {
      id: 'mate', team: 'cyan', x: 1180, y: 470, hp: 0, maxHp: 100, alive: false, downed: true,
      downedRemaining: 6, reviveProgress: 0.2, downedHp: 30, angle: 1, name: 'Aliado', color: '#3ff2ff',
      weapon: 'auto', badge: null,
    },
    {
      id: 'foe', team: 'coral', x: 1180, y: 420, hp: 80, maxHp: 100, alive: true, downed: false,
      angle: 3, name: 'Rival', color: '#ff6b5e', weapon: 'boomer', ammoBoomer: 2, badge: null,
    },
    {
      id: 'foe-down', team: 'coral', x: 1180, y: 520, hp: 0, maxHp: 100, alive: false, downed: true,
      downedRemaining: 5, downedHp: 20, angle: 2, name: 'Caído', color: '#ff6b5e', weapon: 'auto', badge: null,
    },
  ],
  bullets: [],
  asteroids: [],
  pickups: [],
  smokes: [{ id: 's1', x: 780, y: 440, r: 120, remaining: 4 }],
};

const citadelView = (overrides = {}) => ({ ...CITADEL_VIEW, ...overrides });

function newRenderer() {
  // 1920 de ancho: con la nave propia en x=380 la escena (hasta x≈1180) cabe
  // en pantalla. El renderer recorta por copia lo que queda fuera de vista.
  const canvas = makeCanvas(1920, 1080);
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

// ═══════════════════════════════════ vista real de red (sin geometría)

/** Vista TAL COMO LLEGA DE LA RED: `battlefield` es un string y NO hay zones. */
function networkView(overrides = {}) {
  const world = { w: 1800, h: 1200 };
  return {
    tactical: true,
    battlefield: 'citadel',
    mode: 'koth',
    phase: 'playing',
    countdown: 0,
    seed: 3,
    world,
    hill: { x: 900, y: 600, r: 215, remaining: 30, nextX: null, nextY: null },
    // Sin `zones` (el contrato de red no las lleva) y sin `weaponPads`.
    players: [
      { id: 'self', team: 'cyan', x: 380, y: 420, hp: 100, maxHp: 100, alive: true, downed: false, angle: 0, name: 'Yo', color: '#3ff2ff', weapon: 'auto', badge: null },
    ],
    covers: [
      { id: 1, kind: 'block', x: 900, y: 190, w: 110, h: 90, r: 71, hp: 320, maxHp: 320, variant: 0 },
    ],
    smokes: [],
    bullets: [],
    asteroids: [],
    pickups: [],
    ...overrides,
  };
}

test('la vista real de red deriva los pisos y los pads del mapa determinista', () => {
  const { renderer, ctx } = newRenderer();
  const view = networkView();
  assert.equal('zones' in view, false, 'la vista de red no trae zones');
  assert.equal('weaponPads' in view, false, 'ni weaponPads');
  drawFrame(renderer, view);

  // Los rótulos REALES del mapa (etiquetas del servidor) se dibujan.
  const texts = textsOf(ctx);
  for (const label of ['PATIO SUPERIOR', 'PABELLÓN CENTRAL', 'JARDÍN OESTE', 'REACTOR ESTE', 'MIRADOR INFERIOR']) {
    assert.ok(texts.includes(label), `piso derivado con rótulo: ${label} (${texts.join(' | ')})`);
  }
  // Y las posiciones coinciden EXACTAMENTE con el mapa del servidor.
  const layout = battlefieldLayout(view);
  assert.equal(layout.zones.length, 10);
  const slabs = ctx.ops.filter((o) => o[0] === 'fillRect');
  for (const zone of layout.zones) {
    assert.ok(
      slabs.some((o) => Math.abs(o[1] - zone.x) < 1e-9 && Math.abs(o[2] - zone.y) < 1e-9 && Math.abs(o[3] - zone.w) < 1e-9),
      `losa en la posición de ${zone.id}`,
    );
  }
  // Los pads también se derivan y se pintan listos (sin estado de red).
  assert.ok(texts.includes('SNIPER'), 'pad sniper derivado');
  assert.ok(texts.includes('BOOM'), 'pad boomer derivado');
  assert.equal(texts.filter((t) => t === 'HUMO').length >= 2, true, 'dos pads de humo');
  for (const pad of layout.pads) {
    assert.ok(translationsOf(ctx).includes(`${pad.x},${pad.y}`), `pad ${pad.id} en su posición del mapa`);
  }
  assert.equal(ctx.depth, 0);

  // Determinista y cacheado: dos frames seguidos no reconstruyen el mapa.
  const again = newRenderer();
  drawFrame(again.renderer, networkView());
  assert.deepEqual(
    again.ctx.ops.filter((o) => o[0] === 'fillRect'),
    ctx.ops.filter((o) => o[0] === 'fillRect'),
    'mismo mapa, mismas losas',
  );
  assert.equal(battlefieldLayout(view), battlefieldLayout(networkView()), 'una sola instancia en caché');
});

test('el layout derivado respeta lo que sí manda la red y tolera basura', () => {
  // Zonas explícitas: se respetan, no se derivan.
  const explicit = layoutZones({ battlefield: 'citadel', world: { w: 1800, h: 1200 }, zones: [{ id: 'z', label: 'A', x: 1, y: 2, w: 30, h: 40 }] });
  assert.equal(explicit.length, 1);
  assert.equal(explicit[0].id, 'z');

  // Pads: los del mapa (autoritativos) con el estado de la red encima.
  const pads = layoutPads({
    battlefield: 'citadel',
    world: { w: 1800, h: 1200 },
    weaponPads: [{ id: 'padSniper', remaining: 9 }, { remaining: 3 }],
  });
  assert.equal(pads.length, 4, 'los cuatro pads del mapa siguen presentes');
  assert.equal(pads.find((p) => p.id === 'padSniper').remaining, 9, 'cooldown emparejado por id');
  assert.equal(pads.find((p) => p.id === 'padBoomer').remaining, 3, 'sin id se empareja por orden');
  assert.equal(pads.find((p) => p.id === 'padSmokeE').remaining, 0, 'los que no llegan están listos');
  assert.equal(pads.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), true);
  // Un pad que el mapa no conoce (otro layout) se añade con su posición.
  const extra = layoutPads({
    battlefield: 'citadel',
    world: { w: 1800, h: 1200 },
    weaponPads: [{ id: 'padRaro', x: 100, y: 110, type: 'smoke', remaining: 2 }],
  });
  assert.equal(extra.length, 5);
  assert.deepEqual(extra.at(-1), { id: 'padRaro', x: 100, y: 110, type: 'smoke', remaining: 2, taken: false });

  // Arena distinta: el layout se reconstruye a la escala correcta.
  const wide = battlefieldLayout({ battlefield: 'citadel', world: { w: 2400, h: 1600 }, seed: 3 });
  const classic = battlefieldLayout({ battlefield: 'citadel', world: { w: 1800, h: 1200 }, seed: 3 });
  assert.notEqual(wide, classic);
  assert.ok(wide.zones[0].w > classic.zones[0].w, 'el mapa se escala con el mundo');

  // Basura: nunca lanza y no inventa campos de batalla.
  assert.equal(battlefieldLayout(undefined), null);
  assert.equal(battlefieldLayout({ battlefield: 'no-existe' }), null);
  assert.equal(layoutZones({ battlefield: 'no-existe' }).length, 0);
  assert.equal(layoutZones(undefined).length, 0);
  assert.deepEqual(layoutPads({ battlefield: 'no-existe' }), []);
  assert.equal(layoutCovers({ battlefield: 'no-existe' }).length, 0);
  assert.equal(battlefieldId({ battlefield: true }), 'citadel', 'la bandera antigua vale como Ciudadela');
  assert.equal(battlefieldId({ battlefield: { on: true } }), 'citadel');
  assert.equal(battlefieldId({ battlefield: { id: 'citadel' } }), 'citadel');
  assert.equal(battlefieldId({ battlefield: 'orbit' }), 'orbit');
  assert.equal(battlefieldId({}), null);
});

test('sin coberturas en la red el renderer reconstruye los muros del mapa', () => {
  const { renderer, ctx } = newRenderer();
  const view = networkView({ covers: undefined });
  assert.equal(view.covers, undefined);
  drawFrame(renderer, view);
  // 24 muros del mapa determinista, cada uno con su translate a su centro.
  const walls = battlefieldLayout(view).covers;
  assert.equal(walls.length, 24);
  for (const wall of walls.slice(0, 5)) {
    assert.ok(translationsOf(ctx).includes(`${wall.x},${wall.y}`), `muro ${wall.key} dibujado desde el layout`);
  }
  assert.equal(ctx.depth, 0);
  // Pero si la red dice "no queda ninguna cobertura", se respeta (array vacío).
  const none = newRenderer();
  drawFrame(none.renderer, networkView({ covers: [] }));
  assert.equal(translationsOf(none.ctx).some((t) => t === `${walls[0].x},${walls[0].y}`), false, 'array vacío manda');
});

test('el minimapa de la vista real usa los muros derivados y los pads del mapa', () => {
  const { renderer, ctx } = newRenderer();
  const view = networkView();
  drawFrame(renderer, view);
  const map = minimapBox(ctx, view.world);
  assert.ok(map, 'minimapa presente');
  // Los pads del mapa salen marcados en el minimapa (derivados, sin red).
  const markers = ctx.ops
    .map((o, i) => ({ o, i }))
    .filter(({ o, i }) => i > map.clip && o[0] === 'moveTo' && Math.abs(o[2] + 3.2) < 1e-9);
  assert.equal(markers.length, 4, `los cuatro pads del mapa marcan en el minimapa (${markers.length})`);
  assert.equal(ctx.depth, 0);
});



test('las zonas del mapa se normalizan y las inválidas desaparecen', () => {
  assert.equal(normalizeZone(null), null);
  assert.equal(normalizeZone({ x: 1, y: 2, w: 0, h: 10 }), null, 'sin ancho no es zona');
  assert.equal(normalizeZone({ x: NaN, y: 2, w: 10, h: 10 }), null);
  const zone = normalizeZone({ id: 'courtyard', label: 'Patio', x: 10, y: 20, w: 100, h: 50 });
  assert.deepEqual(zone, { id: 'courtyard', label: 'Patio', x: 10, y: 20, w: 100, h: 50 });
  // Fila posicional (el servidor puede mandar arrays compactos).
  const row = normalizeZone(['garden', 'Jardín', 5, 6, 7, 8], 3);
  assert.equal(row.id, 'garden');
  assert.equal(row.h, 8);
  assert.equal(collectZones({}).length, 0);
  assert.equal(collectZones(undefined).length, 0);
  assert.equal(collectZones([{ x: 0, y: 0, w: 5, h: 5 }, null, { x: 1, y: 1, w: -2, h: 4 }]).length, 1);
  assert.equal(collectZones({ zones: CITADEL_VIEW.zones }).length, 4);
});

test('los weapon pads se normalizan con tipo válido y cooldown acotado', () => {
  assert.equal(normalizePad(null), null);
  assert.equal(normalizePad({ x: NaN, y: 0, type: 'sniper' }), null);
  const pad = normalizePad({ id: 'p1', x: 10, y: 20, type: 'boomer', remaining: -4 });
  assert.deepEqual(pad, { id: 'p1', x: 10, y: 20, type: 'boomer', remaining: 0, taken: false });
  assert.equal(normalizePad({ x: 1, y: 2, type: 'raro' }).type, 'sniper', 'tipo desconocido cae a sniper');
  const row = normalizePad(['p2', 3, 4, 'smoke', 2.5], 7);
  assert.equal(row.type, 'smoke');
  assert.equal(row.remaining, 2.5);
  assert.equal(collectPads({}).length, 0);
  assert.equal(collectPads({ weaponPads: CITADEL_VIEW.weaponPads }).length, 3);
});

test('el humo se normaliza y nunca se dibujan más de ocho nubes', () => {
  assert.equal(normalizeSmoke(null), null);
  assert.equal(normalizeSmoke({ x: 0, y: 0, r: 0 }), null, 'radio 0 no es nube');
  assert.equal(normalizeSmoke({ x: 0, y: NaN, r: 10 }), null);
  const cloud = normalizeSmoke({ id: 'c', x: 5, y: 6, r: 145, remaining: 3, team: 'cyan' });
  assert.deepEqual(cloud, { id: 'c', x: 5, y: 6, r: 145, remaining: 3, team: 'cyan' });
  const many = Array.from({ length: 40 }, (_, i) => ({ id: i, x: i, y: i, r: 100 }));
  assert.equal(collectSmokes({ smokes: many }).length, 8, 'tope duro de 8 nubes por coste de frame');
  assert.equal(collectSmokes(undefined).length, 0);
});

test('smokeCircles entrega círculos puros, como los que valida el servidor', () => {
  const circles = smokeCircles([{ id: 'x', x: 1, y: 2, r: 30, remaining: 1 }]);
  assert.deepEqual(circles, [{ x: 1, y: 2, r: 30 }]);
});

// ═══════════════════════════════════════════════ unidad: pisos, pads, humo

test('los pisos se pintan con rótulo, junta y pila equilibrada', () => {
  const ctx = makeCtx();
  const drawn = drawFloorZones(ctx, CITADEL_VIEW.zones, { time: 1.5, scale: 1 });
  assert.equal(drawn, 4);
  assert.equal(ctx.depth, 0, 'pila equilibrada');
  assert.equal(ctx.maxDepth, 1, 'cada plaza abre un solo scope');
  const rects = ctx.ops.filter((o) => o[0] === 'fillRect');
  assert.equal(rects.length, 4, 'una losa de suelo por zona');
  const texts = textsOf(ctx);
  for (const label of ['PATIO', 'PABELLÓN', 'JARDÍN', 'REACTOR']) {
    assert.ok(texts.includes(label), `rótulo de plaza: ${label} (${texts.join(' | ')})`);
  }
  assert.ok(ctx.ops.some((o) => o[0] === 'strokeRect'), 'las plazas llevan junta perimetral');
  // Determinista: mismo tiempo, mismas ops.
  const again = makeCtx();
  drawFloorZones(again, CITADEL_VIEW.zones, { time: 1.5, scale: 1 });
  assert.deepEqual(again.ops, ctx.ops);
  // Datos sucios: no lanza, no pinta NaN y no deja la pila abierta.
  const dirty = makeCtx();
  drawFloorZones(dirty, [null, { x: 0, y: 0, w: 0, h: 0 }, { id: 'lane', x: 1, y: 1, w: 100, h: 60, label: 'Ruta' }]);
  assert.equal(dirty.depth, 0);
  assert.ok(textsOf(dirty).includes('RUTA'));
});

test('cada weapon pad pinta su icono, su color y su estado de recarga', () => {
  for (const pad of CITADEL_VIEW.weaponPads) {
    const ctx = makeCtx();
    assert.equal(drawWeaponPad(ctx, pad, { time: 0.5, scale: 1 }), true);
    assert.equal(ctx.depth, 0);
    const style = PAD_STYLE[pad.type];
    const texts = textsOf(ctx);
    assert.ok(texts.some((t) => t.startsWith(style.label)), `${pad.type}: etiqueta ${style.label}`);
    const hex = style.core.replace('#', '');
    const n = Number.parseInt(hex, 16);
    const rgb = `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
    assert.ok(ctx.ops.some((o) => o[0] === 'stroke' && String(o[1]).includes(rgb)), `${pad.type}: color propio`);
  }
  // En recarga el chip muestra los segundos que faltan.
  const cooling = makeCtx();
  drawWeaponPad(cooling, CITADEL_VIEW.weaponPads[2], { time: 0, scale: 1 });
  assert.ok(textsOf(cooling).some((t) => t.includes('7s')), `cooldown visible: ${textsOf(cooling).join(' | ')}`);
  // Listo: sin segundos.
  const ready = makeCtx();
  drawWeaponPad(ready, CITADEL_VIEW.weaponPads[0], { time: 0, scale: 1 });
  assert.equal(textsOf(ready).includes('SNIPER'), true);
  // Todos juntos y con datos sucios.
  const all = makeCtx();
  assert.equal(drawWeaponPads(all, [...CITADEL_VIEW.weaponPads, null, { x: NaN, y: 0 }], { time: 1, scale: 1 }), 3);
  assert.equal(all.depth, 0);
});

test('las nubes de humo comparten un gradiente por radio (coste acotado)', () => {
  const ctx = makeCtx();
  const clouds = Array.from({ length: 8 }, (_, i) => ({ id: i, x: i * 50, y: 100, r: 120, remaining: 5 }));
  for (let frame = 0; frame < 30; frame++) {
    ctx.ops.length = 0;
    drawSmokes(ctx, clouds, { time: frame / 60, scale: 1 });
  }
  assert.equal(ctx.depth, 0, 'pila equilibrada tras 30 frames');
  assert.equal(ctx.ops.filter((o) => o[0] === 'createRadialGradient').length, 0, 'el gradiente está en caché');
  // La primera pasada (contexto nuevo) crea un único gradiente para las 8 nubes.
  const fresh = makeCtx();
  drawSmokes(fresh, clouds, { time: 0, scale: 1 });
  assert.equal(fresh.ops.filter((o) => o[0] === 'createRadialGradient').length, 1);
  assert.equal(fresh.ops.filter((o) => o[0] === 'fill').length >= 8, true, 'cada nube pinta su disco');
  // Con datos sucios no lanza.
  const dirty = makeCtx();
  assert.equal(drawSmokes(dirty, [null, { x: 0, y: 0, r: 0 }]), 0);
  assert.equal(dirty.depth, 0);
});

// ═══════════════════════════════════════════════ unidad: ocultación

test('smokeBlocks y hiddenBySmoke usan la misma geometría que el servidor', () => {
  const world = { w: 1800, h: 1200 };
  const smokes = [{ id: 's', x: 900, y: 600, r: 145, remaining: 4 }];
  assert.equal(smokeBlocks(600, 600, 1200, 600, smokes, world), true, 'la nube corta la línea');
  assert.equal(smokeBlocks(600, 200, 1200, 200, smokes, world), false, 'lejos de la nube no oculta');
  assert.equal(smokeBlocks(600, 600, 1200, 600, [], world), false, 'sin humo nunca oculta');
  assert.equal(smokeBlocks(NaN, 600, 1200, 600, smokes, world), false, 'entrada sucia no oculta');

  const foe = { x: 1200, y: 600, downed: false };
  const allyDown = { x: 1200, y: 600, downed: true };
  assert.equal(hiddenBySmoke(600, 600, foe, smokes, world), true, 'el enemigo queda tapado');
  assert.equal(hiddenBySmoke(600, 600, foe, smokes, world, { self: true }), false, 'la nave propia nunca se oculta');
  assert.equal(hiddenBySmoke(600, 600, allyDown, smokes, world, { ally: true }), false, 'el aliado derribado se ve');
  assert.equal(hiddenBySmoke(600, 200, foe, smokes, world), false, 'fuera de la nube se ve');
  assert.equal(hiddenBySmoke(600, 600, null, smokes, world), false);
});

test('la retícula de apuntado es discreta y marca la carga sin NaN', () => {
  const ctx = makeCtx();
  const p = { x: 400, y: 400, angle: 0, aimAngle: Math.PI / 2 };
  assert.equal(drawAimReticle(ctx, p, { time: 0.4, scale: 1, charge01: 0.5 }), true);
  assert.equal(ctx.depth, 0);
  // El arco de carga barre media vuelta con charge 0.5.
  assert.ok(
    ctx.ops.some((o) => o[0] === 'arc' && Math.abs(o[5] - o[4] - Math.PI) < 1e-6),
    'arco de carga de media vuelta',
  );
  const anchors = ctx.ops.filter((o) => o[0] === 'translate');
  assert.equal(anchors.length, 1, 'un único anclaje (la retícula)');
  assert.ok(Number.isFinite(anchors[0][1]) && Number.isFinite(anchors[0][2]));
  // La retícula vive delante del morro, en la dirección de apuntado.
  assert.ok(anchors[0][2] > p.y, 'con aimAngle = 90° la retícula va por debajo de la nave');
  assert.equal(drawAimReticle(makeCtx(), { x: NaN, y: 0 }), false, 'sin posición no se dibuja');
  const full = makeCtx();
  drawAimReticle(full, p, { time: 0, scale: 1, charge01: 1.2 });
  assert.equal(full.depth, 0, 'carga fuera de rango se acota sin romper nada');
});

test('el minimapa pinta muros rectangulares, pads y discos de humo', () => {
  const ctx = makeCtx();
  const opts = { sx: 0.05, sy: 0.05 };
  assert.equal(drawMinimapWalls(ctx, CITADEL_VIEW.covers, opts), 3);
  assert.equal(ctx.depth, 0);
  const rects = ctx.ops.filter((o) => o[0] === 'fillRect');
  assert.equal(rects.length, 3, 'cada muro rectangular es una barra del minimapa');
  // Un muro grande sale a escala y ningún muro desaparece bajo el píxel.
  const block = CITADEL_VIEW.covers[1];
  const bar = rects.find((o) => Math.abs(o[3] - block.w * 0.05) < 1e-9);
  assert.ok(bar, 'la barra usa el ancho real del muro');
  const thin = CITADEL_VIEW.covers[0];
  const thinBar = rects.find((o) => Math.abs(o[3] - Math.max(1.4, thin.w * 0.05)) < 1e-9);
  assert.ok(thinBar && Math.min(thinBar[3], thinBar[4]) >= 1.4, 'un muro fino nunca desaparece');
  // Los círculos legacy siguen saliendo como puntos.
  const legacy = makeCtx();
  assert.equal(drawMinimapWalls(legacy, [{ x: 10, y: 20, r: 62 }], opts), 1);
  assert.equal(legacy.ops.filter((o) => o[0] === 'arc').length, 1);
  assert.ok(legacy.ops.some((o) => o[0] === 'fill' && String(o[1]).includes('150, 175, 205')), 'color de muro legacy');
  // Pads y humo.
  const pads = makeCtx();
  assert.equal(drawMinimapPads(pads, CITADEL_VIEW.weaponPads, opts), 3);
  assert.equal(pads.depth, 0);
  const smokes = makeCtx();
  assert.equal(drawMinimapSmokes(smokes, CITADEL_VIEW.smokes, opts), 1);
  assert.ok(smokes.ops.some((o) => o[0] === 'fill' && String(o[1]) === SMOKE_STYLE.minimap));
  assert.equal(smokes.depth, 0);
});

// ═══════════════════════════════════════════════ unidad: modelos de nave

test('los tres modelos tienen siluetas distintas y el mismo radio de juego', () => {
  const models = ['viper', 'bastion', 'spectre'];
  const shapes = models.map((m) => hullPoints(m, SHIP.radius));
  for (const pts of shapes) {
    assert.ok(pts.length >= 5, 'silueta con varios vértices');
    for (const [x, y] of pts) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y));
      assert.ok(Math.hypot(x, y) <= SHIP.radius * 2.6, 'ningún vértice se dispara del casco');
    }
  }
  const signature = (pts) => pts.map(([x, y]) => `${x.toFixed(2)}:${y.toFixed(2)}`).join('|');
  assert.notEqual(signature(shapes[0]), signature(shapes[1]), 'viper ≠ bastion');
  assert.notEqual(signature(shapes[1]), signature(shapes[2]), 'bastion ≠ spectre');
  assert.notEqual(signature(shapes[0]), signature(shapes[2]), 'viper ≠ spectre');
  // Firma visual por modelo: el bastión es el más ancho, el viper el más largo.
  const spanX = (pts) => [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0]))];
  const spanY = (pts) => [Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))];
  const width = (pts) => spanY(pts)[1] - spanY(pts)[0];
  const length = (pts) => spanX(pts)[1] - spanX(pts)[0];
  assert.ok(width(shapes[1]) > width(shapes[0]), 'el bastión es más ancho que el viper');
  assert.ok(length(shapes[0]) > length(shapes[1]), 'el viper es más largo que el bastión');
  assert.ok(modelTag('viper') === 'DARDO' && modelTag('bastion') === 'BLINDADO' && modelTag('spectre') === 'HORQUILLA');
  assert.equal(modelTag(undefined), 'DARDO', 'modelo ausente cae al respaldo');
  // El contrato de cascos existe para los tres.
  for (const m of models) {
    assert.ok(Array.isArray(SHIP_HULLS[m].hull) && SHIP_HULLS[m].hull.length >= 5);
    assert.equal(shipHull(m), SHIP_HULLS[m]);
  }
});

test('los cascos se dibujan equilibrados y sin NaN en los tres modelos', () => {
  for (const model of ['viper', 'bastion', 'spectre', undefined, 'raro']) {
    const ctx = makeCtx();
    ctx.translate(100, 100);
    ctx.rotate(0.7);
    drawHullThruster(ctx, model, { color: '#3ff2ff', boosting: true, radius: SHIP.radius, random: () => 0.5 });
    drawShipHull(ctx, model, { color: '#3ff2ff', isSelf: true, radius: SHIP.radius, time: 1.2 });
    drawWreckHull(ctx, model, { radius: SHIP.radius, color: '#ff6b5e' });
    assert.equal(ctx.depth, 0, `${model}: pila equilibrada`);
    assert.ok(ctx.ops.some((o) => o[0] === 'stroke'), `${model}: contorno pintado`);
    assert.equal(ctx.ops.some((o) => o[0] === 'setLineDash' && !Array.isArray(o.slice(1))), false);
  }
  // El casco averiado usa la MISMA silueta que el casco sano del modelo.
  const wreck = makeCtx();
  drawWreckHull(wreck, 'spectre', { radius: SHIP.radius });
  const pts = hullPoints('spectre', SHIP.radius);
  const first = pts[0];
  assert.ok(wreck.ops.some((o) => o[0] === 'moveTo' && Math.abs(o[1] - first[0]) < 1e-9 && Math.abs(o[2] - first[1]) < 1e-9));
});

test('Guardiana selecciona equipo y resolución sin desplazar el escudo de plasma', () => {
  const { renderer } = newRenderer();
  const textures = { cyan: { 128: 'cyan128', 256: 'cyan256' }, coral: { 128: 'coral128', 256: 'coral256' } };
  renderer.guardianaTextures = textures;
  renderer.dpr = 2;
  renderer.scale = 1.25;
  const ship = { x: 180, y: 300, angle: Math.PI / 4, model: 'viper', specialization: 'guardiana',
    team: 'cyan', hp: 130, classLook: 1.16, alive: true, thrusting: true, boosting: true, plasma: true };
  const draw = (overrides = {}) => {
    const ctx = makeCtx();
    renderer.drawShip(ctx, { ...ship, ...overrides }, false);
    assert.equal(ctx.depth, 0);
    return ctx.ops;
  };
  const image = (ops) => ops.find((o) => o[0] === 'drawImage');
  const classic = draw();
  assert.equal(image(classic), undefined);
  renderer.graphicsStyle = 'remastered';
  const cyan = draw();
  const hull = image(cyan);
  assert.equal(hull[1], 'cyan256');
  assert.deepEqual(cyan.filter((o) => o[0] === 'rotate'), [['rotate', ship.angle], ['rotate', Math.PI / 2]]);
  assert.deepEqual(cyan.filter((o) => o[0] === 'scale'), [['scale', 1.16, 1.16]]);
  const nozzles = cyan.filter((o) => o[0] === 'createLinearGradient');
  assert.equal(nozzles.length, 3);
  assert.deepEqual(nozzles.map((o) => Math.round(o[2])), [-6, 0, 6]);
  assert.ok(nozzles.every((o) => cyan.indexOf(o) < cyan.indexOf(hull)));
  const shipArcs = (ops) => ops.filter((o) => o[0] === 'arc' && o[1] === ship.x && o[2] === ship.y);
  assert.ok(shipArcs(classic).some((o) => o[4] === ship.angle - 1.2 && o[5] === ship.angle + 1.2));
  assert.deepEqual(shipArcs(cyan), shipArcs(classic));

  renderer.scale = 0.72;
  assert.deepEqual(image(draw({ team: 'coral' })), ['drawImage', 'coral128', ...hull.slice(2)]);
  textures.coral[128] = null;
  assert.equal(image(draw({ team: 'coral' }))[1], 'coral256');
  assert.equal(image(draw({ specialization: 'tanque' })), undefined);
  assert.equal(image(draw({ specialization: undefined })), undefined);
  renderer.guardianaTextures = null;
  assert.equal(image(draw()), undefined);
});

test('una Guardiana derribada conserva su casco y las señales dinámicas de rescate', () => {
  const { renderer, ctx } = newRenderer();
  renderer.graphicsStyle = 'remastered';
  renderer.guardianaTextures = { coral: { 128: 'coral128' } };
  renderer.drawShip(ctx, { x: 320, y: 360, angle: 1, team: 'coral', specialization: 'guardiana',
    downed: true, downedRemaining: 5, downedHp: 12, reviveProgress: 0.4 }, true);
  assert.equal(ctx.depth, 0);
  assert.equal(ctx.ops.find((o) => o[0] === 'drawImage')?.[1], 'coral128');
  assert.ok(ctx.ops.some((o) => o[0] === 'fillText' && o[1].includes('+5s')));
  assert.ok(ctx.ops.some((o) => o[0] === 'arc' && o[1] === 320 && o[2] === 360));
});

const NEON_FIXTURE_PADDING = { x: 0.06, y: 0.04 };

function neonTextureFixture() {
  return Object.fromEntries(Object.values(NEON_HULLS).map(({ id, levels, charged, shieldEmitters }) => [id,
    Object.fromEntries(['cyan', 'coral'].map((team) => [team, Object.fromEntries(levels.map((edge) => [edge, {
      body: `${id}-${team}-${edge}`, padding: NEON_FIXTURE_PADDING, charge: charged ? `${id}-charge-${edge}` : null,
      shieldLight: shieldEmitters.length ? `${id}-${team}-shield-${edge}` : null,
    }]))])),
  ]));
}

test('Neón separa los cascos por equipo de la carga, el destello, las luces y las toberas', () => {
  const { renderer } = newRenderer();
  renderer.graphicsStyle = 'neon';
  renderer.neonTextures = neonTextureFixture();
  renderer.scale = 0.72;
  const ship = { x: 180, y: 300, angle: Math.PI / 4, model: 'viper', hp: 90, alive: true, classLook: 0.96 };
  const draw = (specialization, team, overrides = {}) => {
    const ctx = makeCtx();
    renderer.drawShip(ctx, { ...ship, specialization, team, color: '#aa22ff', ...overrides }, false);
    assert.equal(ctx.depth, 0);
    return ctx.ops;
  };
  const images = (ops) => ops.filter(([op]) => op === 'drawImage');
  for (const [id, engines] of [['precision', 2], ['rafaga', 3], ['guardiana', 2], ['tanque', 3]]) {
    for (const team of ['cyan', 'coral']) {
      const hull = NEON_HULLS[id];
      const shield = hull.shieldEmitters.length > 0;
      const edge = hull.levels[0];
      const ops = draw(id, team, { thrusting: true, charging: hull.charged, charge01: 0.5, plasma: shield, muzzleFlash: 0.7 });
      const [body, light] = images(ops);
      const xPad = hull.width * NEON_FIXTURE_PADDING.x;
      const yPad = hull.length * NEON_FIXTURE_PADDING.y;
      assert.deepEqual(body, ['drawImage', `${id}-${team}-${edge}`, -hull.left - xPad, -hull.top - yPad,
        hull.width + 2 * xPad, hull.length + 2 * yPad, 1]);
      const nozzles = ops.filter(([op]) => op === 'createLinearGradient');
      assert.equal(nozzles.length, engines);
      assert.ok(nozzles.every((op) => ops.indexOf(op) < ops.indexOf(body)));
      assert.deepEqual(nozzles.map((o) => o.slice(1, 3)), hull.thrusters.map(({ x, y }) => [x * hull.thrustSize, y * hull.thrustSize]));
      const layer = hull.charged ? `${id}-charge-${edge}` : `${id}-${team}-shield-${edge}`;
      assert.deepEqual(light, ['drawImage', layer, -hull.left, -hull.top, hull.width, hull.length, shield ? 0.85 : 0.5]);
      assert.ok(ops.some((o) => o[0] === 'moveTo' && o[1] === hull.muzzle.x - 2 && o[2] === hull.muzzle.y));
      const idle = draw(id, team, { charge01: 1 });
      assert.equal(images(idle).length, 1);
      assert.ok(!idle.some(([op]) => op === 'createLinearGradient'));
    }
  }
  assert.equal(images(draw('otra', 'cyan')).length, 0);
  for (const style of ['classic', 'remastered']) {
    renderer.graphicsStyle = style;
    assert.equal(images(draw('precision', 'cyan')).length, 0);
  }
});

test('el tamaño visual escoge resolución y expande el recorte sin escalar escudos', () => {
  assert.deepEqual(Object.values(NEON_HULLS).map(({ width, length }) => [width, length]),
    [[54.75, 75], [81, 61.8], [79.5, 62.5], [83.5, 67.2]]);
  for (const { id, width, length, left, top } of Object.values(NEON_HULLS)) {
    assert.ok(Math.abs(left / width - 0.5) <= 0.003 && Math.abs(top / length - 0.5) <= 0.003, id);
  }
  const { renderer } = newRenderer();
  renderer.graphicsStyle = 'neon';
  renderer.neonTextures = neonTextureFixture();
  renderer.scale = 0.92;
  renderer.dpr = 1;
  const pilot = { x: 160, y: 280, angle: 0, team: 'cyan', specialization: 'guardiana', hp: 130,
    alive: true, classLook: 1.16, shield: true, plasma: true };
  const draw = () => {
    const ctx = makeCtx();
    renderer.drawShip(ctx, pilot, false);
    assert.equal(ctx.depth, 0);
    return ctx.ops;
  };
  const image = (ops) => ops.find(([op]) => op === 'drawImage');
  const shieldArcs = (ops) => ops.filter(([op, x, y]) => op === 'arc' && x === pilot.x && y === pilot.y);
  const baseline = draw();
  renderer.hullScales.guardiana = 1.5;
  const enlarged = draw();
  assert.equal(image(baseline)[1], 'guardiana-cyan-128');
  assert.equal(image(enlarged)[1], 'guardiana-cyan-256');
  assert.deepEqual(image(enlarged).slice(2, -1), image(baseline).slice(2, -1));
  assert.ok(enlarged.some(([op, x, y]) => op === 'scale' && x === 1.5 && y === 1.5));
  assert.deepEqual(shieldArcs(baseline), shieldArcs(enlarged));
  delete renderer.neonTextures.guardiana.cyan[256];
  assert.equal(image(draw())[1], 'guardiana-cyan-128', 'la resolución disponible sirve de respaldo');

  renderer.hullScales.guardiana = 7; // tamaño de una futura aparición grande
  renderer.cull = { l: 0, r: 600, t: 0, b: 500 };
  const ctx = makeCtx();
  renderer.drawShips(ctx, { players: [{ ...pilot, x: -180, appearanceId: 'guardiana', specialization: undefined }] });
  assert.equal(image(ctx.ops)[1], 'guardiana-cyan-128');
});

test('Neón conserva el impacto, la mira y el rescate sin los aros y triángulos permanentes', () => {
  const { renderer } = newRenderer();
  renderer.neonTextures = neonTextureFixture();
  renderer.scale = 0.42;
  const ship = { id: 'pilot', x: 160, y: 280, angle: 0, team: 'coral', specialization: 'rafaga', hp: 90, alive: true };
  const draw = (overrides = {}, tactical = true) => {
    const ctx = makeCtx();
    renderer.drawShip(ctx, { ...ship, ...overrides }, true, { tactical });
    assert.equal(ctx.depth, 0);
    return ctx.ops;
  };
  const arcs = (ops) => ops.filter((o) => o[0] === 'arc' && o[1] === ship.x && o[2] === ship.y);
  const guides = (hitFeedback) => {
    const ctx = makeCtx();
    renderer.drawGuideSights(ctx, { players: [ship] }, { selfId: ship.id, hitFeedback });
    return ctx.ops;
  };
  assert.ok(arcs(draw()).length > 0, 'Clásicas dibuja los aros');
  assert.ok(guides().some(([op]) => op === 'fill'), 'Clásicas dibuja el triángulo');
  renderer.graphicsStyle = 'neon';
  assert.equal(guides().length, 0);
  assert.ok(guides({ color: '#fff' }).some(([op]) => op === 'stroke'));
  assert.ok(!guides({ color: '#fff' }).some(([op]) => op === 'fill'));
  assert.equal(arcs(draw()).length, 0, 'oculta el aro de piloto y el dial de esquiva');
  assert.equal(arcs(draw({}, false)).length, 0, 'oculta el aro de referencia a distancia');
  const spawning = draw({ badge: { label: '1P · TÚ', progress: 0.1 } });
  assert.equal(arcs(spawning).length, 0, 'oculta los pulsos del localizador');
  assert.ok(spawning.some((o) => o[0] === 'fillText' && o[1] === '1P · TÚ'));
  assert.ok(arcs(draw({ protected: 1 })).length > 0, 'la protección temporal sigue visible');
  assert.ok(arcs(draw({ shield: true })).length > 0, 'la burbuja de escudo sigue visible');
  const guide = { specialization: 'precision', charging: true, charge01: 0.5, laserGuideRange: 600 };
  const guideStart = ship.x + NEON_HULLS.precision.muzzle.x;
  const guideEnd = ship.x + SHIP.radius + 4 + guide.laserGuideRange;
  assert.ok(draw(guide).some(([op, x, y]) => op === 'moveTo' && x === guideStart && y === ship.y));
  renderer.hullScales.precision = 1.5;
  assert.ok(draw(guide).some(([op, x, y]) => op === 'lineTo' && x === guideEnd && y === ship.y));
  const downed = draw({ downed: true, downedRemaining: 5 });
  assert.ok(downed.some((o) => o[0] === 'drawImage' && o[1] === 'rafaga-coral-256' && o.at(-1) === 0.42));
  assert.ok(downed.some((o) => o[0] === 'fillText' && o[1].includes('+5s')));
  assert.equal(arcs(downed).length, 2, 'solo pulsa el SOS');
});

// ═══════════════════════════════════════════════ integración: frame completo

test('un frame de Ciudadela pinta suelos, pads, humo y no deja la pila abierta', () => {
  const { renderer, ctx } = newRenderer();
  // Sin insignia de reaparición: deja libre la franja del chip de arma.
  const view = citadelView({
    players: CITADEL_VIEW.players.map((p) => (p.id === 'self' ? { ...p, badge: null, aiming: true, aimCharge: 0.5 } : p)),
  });
  const before = ctx.snapshot();
  drawFrame(renderer, view);

  assert.equal(ctx.depth, 0, 'pila equilibrada');
  assert.equal(ctx.snapshot().globalAlpha, before.globalAlpha);
  assert.equal(ctx.snapshot().shadowBlur, before.shadowBlur);

  const texts = textsOf(ctx);
  assert.ok(texts.includes('PATIO'), `rótulo de plaza: ${texts.join(' | ')}`);
  assert.ok(texts.includes('PABELLÓN'));
  assert.ok(texts.includes('SNIPER'), 'pad de francotirador en el mundo');
  assert.ok(texts.includes('BOOM'), 'pad de boomer en el mundo');
  assert.ok(texts.some((t) => t.startsWith('HUMO')), 'pad de humo en el mundo');
  assert.ok(texts.includes('SNIPER 3'), `munición propia en el chip: ${texts.join(' | ')}`);
  // La retícula de apuntado sale delante del morro (aimAngle 0 → +x).
  const reticle = ctx.ops.find((o, i) => o[0] === 'translate' && ctx.ops[i - 1]?.[0] === 'save' && o[1] > 380 && o[1] < 600);
  assert.ok(reticle, 'retícula de apuntado presente');
  assert.ok(reticle[1] > 380 + SHIP.radius, 'la retícula va por delante de la nave');

  // Los pisos van por debajo de los muros: la primera losa se pinta antes.
  const slab = ctx.ops.findIndex((o) => o[0] === 'fillRect' && o[3] === 1200);
  const wall = ctx.ops.findIndex((o) => o[0] === 'translate' && o[1] === 610 && o[2] === 600);
  assert.ok(slab >= 0 && wall > slab, 'el suelo se pinta antes que la arquitectura');

  // El humo se pinta DESPUÉS de las naves (niebla por encima de todo).
  const shipSelf = ctx.ops.findIndex((o) => o[0] === 'translate' && o[1] === 380 && o[2] === 420);
  const fog = ctx.ops.findIndex((o) => o[0] === 'translate' && o[1] === 780 && o[2] === 440);
  assert.ok(shipSelf >= 0 && fog > shipSelf, 'la nube de humo tapa a las naves');
  // Y con transparencia real (no un disco opaco que tape el HUD).
  const fogFill = ctx.ops.slice(fog).find((o) => o[0] === 'fill');
  assert.ok(fogFill && fogFill[2] < 1, 'el humo es niebla translúcida');
});

test('la insignia de reaparición no borra la retícula de apuntado', () => {
  const { renderer, ctx } = newRenderer();
  // Con insignia activa (1P) el chip de arma se calla, pero apuntar se sigue viendo.
  drawFrame(renderer, citadelView({
    // (con el rifle la retícula genérica cede su sitio a la mira del francotirador)
    players: CITADEL_VIEW.players.map((p) => (p.id === 'self' ? { ...p, aiming: true, aimCharge: 0, weapon: 'auto' } : p)),
  }));
  const texts = textsOf(ctx);
  assert.ok(texts.some((t) => t.includes('1P')), 'insignia de reaparición visible');
  assert.equal(texts.includes('SNIPER 3'), false, 'la insignia sustituye al chip de arma');
  const anchors = ctx.ops.filter((o) => o[0] === 'translate' && o[1] > 380 && o[1] < 620 && o[2] > 380 && o[2] < 460);
  assert.ok(anchors.length >= 1, 'la retícula se dibuja igual con la insignia puesta');
  assert.equal(ctx.depth, 0);
});

test('sin perfil Ciudadela no se pinta nada de la capa nueva', () => {
  const { renderer, ctx } = newRenderer();
  drawFrame(renderer, citadelView({ battlefield: false, zones: [], weaponPads: [], smokes: [] }));
  const texts = textsOf(ctx);
  assert.equal(texts.includes('PATIO'), false);
  assert.equal(texts.includes('SNIPER'), false);
  assert.equal(ctx.ops.some((o) => o[0] === 'translate' && o[1] === 900 && o[2] === 150), false, 'sin pads');
  assert.equal(ctx.depth, 0);
  // El perfil clásico (sin tactical) tampoco.
  const plain = newRenderer();
  drawFrame(plain.renderer, citadelView({ tactical: false, battlefield: false }));
  assert.equal(textsOf(plain.ctx).includes('PATIO'), false);
  assert.equal(plain.ctx.depth, 0);
});

test('el humo oculta a los enemigos (mundo y minimapa) y respeta a la propia y a los aliados', () => {
  const world = { w: 1800, h: 1200 };
  const cloud = { id: 's1', x: 780, y: 440, r: 120, remaining: 4 };

  // Con la nube delante, el enemigo de (1180,420) queda tapado; el de (1180,520)
  // también; la nave propia y el aliado derribado NO.
  const { renderer, ctx } = newRenderer();
  drawFrame(renderer, citadelView({ smokes: [cloud] }));
  const translations = translationsOf(ctx);
  assert.equal(translations.includes('1180,420'), false, 'el enemigo vivo está oculto');
  assert.equal(translations.includes('1180,520'), false, 'el enemigo derribado también');
  assert.equal(textsOf(ctx).includes('Rival'), false, 'ni su nombre');
  assert.equal(translations.includes('380,420'), true, 'la nave propia se ve siempre');
  assert.equal(translations.includes('1180,470'), true, 'el aliado derribado se ve (rescate)');

  // El minimapa hereda la misma niebla: el enemigo no aparece.
  const map = minimapBox(ctx, world);
  assert.ok(map, 'el minimapa existe en seguimiento');
  const near = (c, p) => Math.hypot(c.x - p.x, c.y - p.y) < 3;
  const allyPos = { x: 1180 * map.sx, y: 470 * map.sy };
  const allyCross = mapCrosses(ctx, map).find((c) => near(c, allyPos));
  assert.ok(allyCross, 'la cruz del aliado derribado sigue en el minimapa');
  const dots = ctx.ops
    .map((o, i) => ({ o, i }))
    .filter(({ o, i }) => i > map.clip && o[0] === 'arc' && (o[3] === 1.8 || o[3] === 3));
  const selfDot = { x: 380 * map.sx, y: 420 * map.sy };
  assert.ok(dots.some(({ o }) => Math.hypot(o[1] - selfDot.x, o[2] - selfDot.y) < 2), 'la nave propia sí marca');
  const foeDot = { x: 1180 * map.sx, y: 420 * map.sy };
  assert.equal(dots.some(({ o }) => Math.hypot(o[1] - foeDot.x, o[2] - foeDot.y) < 2), false, 'el enemigo oculto no marca');

  // Sin la nube (o fuera de la línea) todo el mundo se ve.
  const clear = newRenderer();
  drawFrame(clear.renderer, citadelView({ smokes: [] }));
  const clearT = translationsOf(clear.ctx);
  assert.equal(clearT.includes('1180,420'), true, 'sin humo el enemigo vivo se ve');
  assert.equal(clearT.includes('1180,520'), true, 'sin humo el enemigo derribado se ve');
  assert.equal(textsOf(clear.ctx).includes('Rival'), true, 'y su nombre también');
  const clearMap = minimapBox(clear.ctx, world);
  const clearDots = clear.ctx.ops
    .map((o, i) => ({ o, i }))
    .filter(({ o, i }) => i > clearMap.clip && o[0] === 'arc' && (o[3] === 1.8 || o[3] === 3));
  assert.equal(clearDots.length, 2, 'dos puntos vivos en el minimapa (propia y un enemigo)');
  const clearCrosses = mapCrosses(clear.ctx, clearMap);
  assert.equal(clearCrosses.length, 2, 'y las dos cruces de derribo (aliado y enemigo)');
  // El mapa derivado añade su pad de humo este, listo (sin estado de red).
  assert.ok(textsOf(clear.ctx).includes('HUMO'), 'pad derivado listo en el mundo');

  // Nube lejos de la línea de visión: nadie se oculta.
  const far = newRenderer();
  drawFrame(far.renderer, citadelView({ smokes: [{ id: 's2', x: 400, y: 1050, r: 120, remaining: 4 }] }));
  assert.equal(translationsOf(far.ctx).includes('1180,420'), true, 'una nube a otra altura no tapa');
  assert.equal(textsOf(far.ctx).includes('Rival'), true);
});

test('el derribado enemigo tapado no revela ni cruz ni punto (y el aliado sí)', () => {
  const world = { w: 1800, h: 1200 };
  const sx = 132 / world.w;

  // Caso 1: humo sobre el derribado enemigo (1180,520) sin tapar a los vivos.
  const { renderer, ctx } = newRenderer();
  drawFrame(renderer, citadelView({ smokes: [{ id: 's', x: 900, y: 520, r: 90, remaining: 4 }] }));
  const map = minimapBox(ctx, world);
  const crosses = mapCrosses(ctx, map);
  const allyPos = { x: 1180 * map.sx, y: 470 * map.sy };
  const foeDownPos = { x: 1180 * map.sx, y: 520 * map.sy };
  const near = (c, p) => Math.hypot(c.x - p.x, c.y - p.y) < 3;
  assert.equal(crosses.some((c) => near(c, foeDownPos)), false, 'la cruz del enemigo derribado no se revela');
  assert.equal(crosses.some((c) => near(c, allyPos)), true, 'la cruz del aliado derribado se mantiene');
  // El enemigo VIVO tampoco se tapa en este caso.
  assert.equal(translationsOf(ctx).includes('1180,420'), true);
  assert.equal(textsOf(ctx).includes('Rival'), true);
  // Su punto del minimapa también desaparece (no solo la cruz).
  const dots = ctx.ops
    .map((o, i) => ({ o, i }))
    .filter(({ o, i }) => i > map.clip && o[0] === 'arc' && (o[3] === 1.8 || o[3] === 3));
  assert.equal(dots.some(({ o }) => near({ x: o[1], y: o[2] }, foeDownPos)), false, 'ni punto del enemigo derribado');
  assert.equal(dots.length, 2, 'solo la nave propia y el enemigo vivo marcan en el minimapa');
  assert.ok(Math.abs(sx - map.sx) < 1e-9, 'escala del minimapa coherente');
  assert.equal(ctx.depth, 0);

  // Caso 2: la nube cae ENCIMA del aliado derribado: su cruz sigue (rescate)
  // mientras el enemigo derribado, también dentro de la niebla, desaparece.
  const both = newRenderer();
  drawFrame(both.renderer, citadelView({ smokes: [{ id: 's', x: 1180, y: 470, r: 70, remaining: 4 }] }));
  const bothMap = minimapBox(both.ctx, world);
  const bothCrosses = mapCrosses(both.ctx, bothMap);
  const ally2 = { x: 1180 * bothMap.sx, y: 470 * bothMap.sy };
  const foe2 = { x: 1180 * bothMap.sx, y: 520 * bothMap.sy };
  assert.equal(bothCrosses.some((c) => near(c, ally2)), true, 'el aliado derribado se ve aunque haya humo encima');
  assert.equal(bothCrosses.some((c) => near(c, foe2)), false, 'el enemigo derribado sigue tapado por la niebla');
  assert.equal(both.ctx.depth, 0);
});

test('los pads del minimapa y su cooldown se reflejan en el mundo y en el mapa', () => {
  const { renderer, ctx } = newRenderer();
  const world = { w: 1800, h: 1200 };
  drawFrame(renderer, citadelView());
  const map = minimapBox(ctx, world);
  assert.ok(map);
  // Marcadores: un rombo (4 vértices) por pad tras su clip.
  const after = ctx.ops.slice(map.clip);
  const diamondMoves = after.filter((o) => o[0] === 'moveTo' && Math.abs(o[1]) < 1e-9 && Math.abs(o[2]) === 3.2);
  assert.equal(diamondMoves.length, 4, 'los cuatro pads del mapa marcan en el minimapa');
  // El pad en recarga se atenúa (alfa del relleno menor) y el listo es sólido.
  const padFills = after.filter((o) => o[0] === 'fill' && String(o[1]).startsWith('rgba('));
  const alphas = padFills.map((o) => Number(String(o[1]).split(',').pop().replace(')', '')));
  assert.ok(alphas.some((a) => a < 0.6), 'el pad en cooldown se apaga');
  assert.ok(alphas.some((a) => a > 0.9), 'el pad listo brilla');
  assert.equal(translationsOf(ctx).includes('430,370'), true, 'pad de humo oeste en el mundo');
  assert.equal(translationsOf(ctx).includes('1370,370'), true, 'y el pad de humo este, derivado del mapa');
});

test('el humo se acumula por capas de niebla sin romper la pila ni el frame', () => {
  const { renderer, ctx } = newRenderer();
  const many = Array.from({ length: 12 }, (_, i) => ({ id: i, x: 200 + i * 60, y: 300, r: 100, remaining: 3 }));
  drawFrame(renderer, citadelView({ smokes: many }));
  assert.equal(ctx.depth, 0);
  // Solo 8 nubes distintas (tope) llegan al dibujo; el pipeline toroidal puede
  // repetir cada una en los tiles visibles, nunca inventar nubes nuevas.
  const xs = new Set();
  for (const t of translationsOf(ctx)) {
    const [x, y] = t.split(',').map(Number);
    if (y === 300 && x >= 200) xs.add(x);
  }
  assert.equal(xs.size, 8, `nubes distintas dibujadas: ${xs.size}`);
  // La nube 9 de la lista (x = 200+8*60) no existe en pantalla.
  assert.equal(xs.has(200 + 8 * 60), false, 'la novena nube queda fuera del tope');
  const copies = translationsOf(ctx).filter((t) => t.endsWith(',300')).length;
  assert.ok(copies >= 8, `copias toroidales de las 8 nubes: ${copies}`);
});
