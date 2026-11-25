// Pruebas de los cinco cascos cosméticos originales añadidos al catálogo.
//
// Nunca tocan reglas de vuelo: comprueban catálogo, saneado (cliente/servidor
// comparten `sanitizeShipModel` y `sanitizeInput`), geometría vectorial,
// renderizado con un contexto 2D estricto y las vistas previas SVG del menú.

import test from 'node:test';
import assert from 'node:assert/strict';

import { SHIP } from '../../shared/constants.js';
import {
  SHIP_DEFAULT,
  SHIP_HULLS,
  SHIP_MODELS,
  hullBounding,
  sanitizeShipModel,
  shipHull,
  shipModelLabel,
} from '../../shared/ships.js';
import { sanitizeInput } from '../../shared/rules.js';
import {
  MODEL_STYLE,
  drawHullThruster,
  drawShipHull,
  drawWreckHull,
  hullPoints,
  modelTag,
} from '../../public/js/ship-models.js';
import { MODEL_NOTE, modelMeta, modelPreviewSvg } from '../../public/js/citadel-client.js';

const NEW_MODELS = Object.freeze([
  ['alastar', 'Ala Estelar'],
  ['interceptor', 'Interceptor Negro'],
  ['flecha', 'Cazador Flecha'],
  ['lobo', 'Lobo Eclipse'],
  ['prism-wing', 'Prisma Alada'],
]);

function makeCtx() {
  const ops = [];
  let depth = 0;
  const finite = (name, args) => {
    for (const value of args) {
      if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`${name}(): valor no finito`);
    }
  };
  const rec = (name, ...args) => {
    finite(name, args);
    ops.push([name, ...args]);
  };
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    shadowColor: '',
    shadowBlur: 0,
    save() { depth += 1; ops.push(['save']); },
    restore() {
      depth -= 1;
      if (depth < 0) throw new Error('restore() sin save()');
      ops.push(['restore']);
    },
    beginPath: () => rec('beginPath'),
    closePath: () => rec('closePath'),
    moveTo: (x, y) => rec('moveTo', x, y),
    lineTo: (x, y) => rec('lineTo', x, y),
    arc: (x, y, r, a0, a1) => {
      if (!(r >= 0)) throw new Error('arc(): radio negativo');
      rec('arc', x, y, r, a0, a1);
    },
    fill: () => ops.push(['fill', ctx.fillStyle]),
    stroke: () => ops.push(['stroke', ctx.strokeStyle]),
    setLineDash: (dash) => {
      if (!Array.isArray(dash)) throw new Error('setLineDash(): se esperaba un array');
      finite('setLineDash', dash);
      ops.push(['setLineDash', ...dash]);
    },
    createLinearGradient: (x0, y0, x1, y1) => {
      finite('createLinearGradient', [x0, y0, x1, y1]);
      ops.push(['createLinearGradient', x0, y0, x1, y1]);
      return { addColorStop: (stop, color) => ops.push(['addColorStop', stop, color]) };
    },
  };
  return { ctx, ops, get depth() { return depth; } };
}

const signature = (model) => hullPoints(model, SHIP.radius)
  .map(([x, y]) => `${x.toFixed(3)}:${y.toFixed(3)}`)
  .join('|');

test('el catálogo conserva los tres cascos históricos y añade cinco originales', () => {
  assert.equal(SHIP_MODELS.length, 12);
  assert.deepEqual(SHIP_MODELS.slice(0, 3).map((m) => m.id), ['viper', 'bastion', 'spectre']);
  assert.equal(SHIP_DEFAULT, 'viper');
  for (const [id, label] of NEW_MODELS) {
    const found = SHIP_MODELS.find((m) => m.id === id);
    assert.ok(found, `falta ${id}`);
    assert.equal(found.label, label);
    assert.equal(shipModelLabel(id), label);
    assert.equal(sanitizeShipModel(id), id);
  }
  assert.equal(new Set(SHIP_MODELS.map((m) => m.id)).size, SHIP_MODELS.length, 'ids únicos');
  assert.equal(sanitizeShipModel('FLECHA'), null, 'el saneador compartido es estricto');
  assert.equal(sanitizeShipModel('caza-inventado'), null);
});

test('el input del servidor acepta los cascos nuevos y descarta los desconocidos', () => {
  for (const [id] of NEW_MODELS) {
    const cleaned = sanitizeInput({ seq: 2, rot: 0, model: id });
    assert.equal(cleaned.model, id, `${id} se acepta`);
  }
  const upper = sanitizeInput({ seq: 3, rot: 0, model: 'FLECHA' });
  assert.equal(upper.model, 'flecha', 'el protocolo normaliza a minúsculas antes de sanear');
  const bogus = sanitizeInput({ seq: 4, rot: 0, model: 'estrella-muerte' });
  assert.equal(Object.hasOwn(bogus, 'model'), false, 'un modelo inválido se omite, no se inventa');
});

test('cada casco nuevo tiene geometría finita, distinta y dentro del radio de juego', () => {
  const all = SHIP_MODELS.map((m) => m.id);
  const signatures = new Map();
  for (const id of all) {
    assert.ok(SHIP_HULLS[id], `${id}: falta casco`);
    assert.ok(Array.isArray(SHIP_HULLS[id].hull) && SHIP_HULLS[id].hull.length >= 5, `${id}: silueta`);
    assert.equal(shipHull(id), SHIP_HULLS[id]);
    assert.equal(shipHull(`${id}-no-existe`), SHIP_HULLS[SHIP_DEFAULT], 'respaldo seguro');
    const points = hullPoints(id, SHIP.radius);
    for (const [x, y] of points) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y), `${id}: punto finito`);
      assert.ok(Math.hypot(x, y) <= SHIP.radius * 2.6, `${id}: dentro del radio visual`);
    }
    const bounds = hullBounding(id);
    assert.ok(bounds.length > 0 && bounds.width > 0, `${id}: caja envolvente`);
    signatures.set(id, signature(id));
  }
  assert.equal(new Set(signatures.values()).size, all.length, 'las ocho siluetas son distintas');
  // Firmas de los nuevos: alas en X, bimotores, ala en flecha, garra y lanza ancha.
  assert.ok(hullBounding('alastar').width > hullBounding('viper').width);
  assert.ok(hullBounding('interceptor').length > hullBounding('bastion').length);
  assert.ok(hullBounding('flecha').length > hullBounding('bastion').length);
  assert.ok(hullBounding('lobo').width > hullBounding('viper').width);
});

test('Prisma Alada es la silueta más ancha y larga, con cabina y motores propios', () => {
  const id = 'prism-wing';
  const spec = SHIP_HULLS[id];
  const style = MODEL_STYLE[id];
  assert.ok(spec && style, 'casco y remates registrados');
  assert.equal(shipModelLabel(id), 'Prisma Alada');
  assert.equal(modelTag(id), 'PRISMA');

  const bounds = hullBounding(id);
  for (const other of SHIP_MODELS.map((m) => m.id).filter((m) => m !== id)) {
    assert.ok(bounds.width > hullBounding(other).width, `más ancha que ${other}`);
  }
  assert.ok(bounds.length > hullBounding('viper').length, 'fuselaje de lanza más largo');
  assert.ok(spec.cockpit[0] > 0.6, 'cabina adelantada en la lanza');
  assert.equal(spec.thrusters.length, 2, 'dos motores laterales');

  assert.equal(style.wings.length, 2, 'dos paneles alares blancos');
  assert.equal(style.modules.length, 2, 'dos módulos laterales azules');
  assert.equal(style.palette.cockpit, '#07131f', 'cabina oscura');
  assert.equal(style.palette.module, '#2f9dff', 'módulos azules');
  assert.equal(style.palette.wing, '#f4f9ff', 'alas blancas');

  const painter = makeCtx();
  drawHullThruster(painter.ctx, id, { color: '#3ff2ff', boosting: true, radius: SHIP.radius, random: () => 0.5 });
  drawShipHull(painter.ctx, id, { color: '#3ff2ff', isSelf: true, radius: SHIP.radius, time: 1.2 });
  assert.equal(painter.depth, 0, 'pila save/restore equilibrada');
  assert.equal(painter.ops.filter((op) => op[0] === 'createLinearGradient').length, 2, 'dos conos de escape');
  const fills = painter.ops.filter((op) => op[0] === 'fill').map((op) => String(op[1]));
  assert.ok(fills.some((c) => c.includes('47, 157, 255')), 'módulos azules pintados');
  assert.ok(fills.some((c) => c.includes('244, 249, 255')), 'paneles blancos pintados');
  assert.ok(fills.includes('#07131f'), 'cabina oscura pintada');

  const svg = modelPreviewSvg(id);
  assert.match(svg, /^<svg class="model-preview"/);
  assert.match(svg, /#f4f9ff/i, 'ala blanca en la vista previa');
  assert.match(svg, /#2f9dff/i, 'módulo azul en la vista previa');
  assert.match(svg, /#07131f/i, 'cabina oscura en la vista previa');
  assert.doesNotMatch(svg, /<image|https?:/i, 'sin recursos externos');
});

test('los cascos nuevos se renderizan equilibrados y sin NaN', () => {
  for (const [id] of NEW_MODELS) {
    assert.ok(MODEL_STYLE[id], `${id}: faltan remates cosméticos`);
    const painter = makeCtx();
    painter.ctx.translate?.(0, 0);
    drawHullThruster(painter.ctx, id, { color: '#3ff2ff', boosting: true, radius: SHIP.radius, random: () => 0.5 });
    drawShipHull(painter.ctx, id, { color: '#3ff2ff', isSelf: true, radius: SHIP.radius, time: 1.2 });
    drawWreckHull(painter.ctx, id, { radius: SHIP.radius, color: '#ff6b5e' });
    assert.equal(painter.depth, 0, `${id}: pila save/restore equilibrada`);
    assert.ok(painter.ops.some((op) => op[0] === 'stroke'), `${id}: contorno pintado`);
    assert.ok(painter.ops.some((op) => op[0] === 'fill'), `${id}: cabina/relleno pintado`);
  }
  // Interceptor y Prisma Alada tienen dos conos; los demás conservan uno.
  const twin = makeCtx();
  drawHullThruster(twin.ctx, 'interceptor', { radius: SHIP.radius, random: () => 0.5 });
  assert.equal(twin.ops.filter((op) => op[0] === 'createLinearGradient').length, 2);
  const single = makeCtx();
  drawHullThruster(single.ctx, 'viper', { radius: SHIP.radius, random: () => 0.5 });
  assert.equal(single.ops.filter((op) => op[0] === 'createLinearGradient').length, 1);
});

test('selector y vista previa reconocen los cinco cascos sin imágenes externas', () => {
  const previews = new Set();
  for (const [id, label] of NEW_MODELS) {
    const meta = modelMeta(id);
    assert.equal(meta.id, id);
    assert.equal(meta.label, label);
    assert.ok(meta.blurb.length > 10, `${id}: descripción propia`);
    const svg = modelPreviewSvg(id);
    assert.match(svg, /^<svg class="model-preview"/);
    assert.match(svg, /<path /);
    assert.doesNotMatch(svg, /<image|https?:/i, `${id}: sin recursos externos`);
    previews.add(svg);
  }
  assert.equal(previews.size, NEW_MODELS.length, 'cada vista previa es distinta');
  assert.match(MODEL_NOTE, /todos/i);
  assert.equal(modelTag('alastar'), 'ALA');
  assert.equal(modelTag('interceptor'), 'GEMELO');
  assert.equal(modelTag('flecha'), 'CAZADOR');
  assert.equal(modelTag('lobo'), 'LOBO');
  assert.equal(modelTag('prism-wing'), 'PRISMA');
  assert.equal(modelTag('desconocido'), 'DARDO', 'respaldo histórico intacto');
});
