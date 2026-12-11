import { SHIP } from '../../shared/constants.js';
import { appendHullLine } from './ship-models.js';

// Perfiles cosméticos en radios de nave. +x apunta al morro y +y a estribor.
// Cada silueta va del extremo central del morro a la popa por estribor.
const PRECISION = {
  edge: [
    [1.38, 0], [1.38, 0.12], [1.21, 0.17], [1.10, 0.13], [0.62, 0.13],
    [0.67, 0.29], [0.47, 0.41], [-0.12, 0.47], [-0.73, 0.89], [-1.05, 0.85],
    [-0.96, 0.56], [-1.26, 0.46], [-1.28, 0.25], [-1.08, 0.16], [-1.17, 0],
  ],
  sideLines: [
    [[0.45, 0.28], [-0.17, 0.35], [-0.80, 0.72]],
    [[-0.55, 0.27], [-0.77, 0.34], [-1.16, 0.35]],
  ],
  centerLines: [
    [[0.47, 0], [0.16, 0.21], [-0.36, 0.19], [-0.51, 0], [-0.36, -0.19], [0.16, -0.21], [0.47, 0]],
  ],
  sideLights: [],
  centerLights: [
    [[0.94, 0], [1.30, 0]],
    [[-0.33, 0], [0.29, 0]],
  ],
  thrusters: [{ x: -1.25, y: -0.35, half: 0.11 }, { x: -1.25, y: 0.35, half: 0.11 }],
};

const RAFAGA = {
  edge: [
    [1.24, 0], [1.17, 0.17], [0.74, 0.23], [0.76, 0.28],
    [1.39, 0.31], [1.39, 0.47], [0.83, 0.48], [0.76, 0.54],
    [1.21, 0.58], [1.21, 0.76], [0.53, 0.79], [-0.26, 1.33],
    [-0.71, 1.39], [-0.58, 0.91], [-1.09, 1.00], [-1.23, 0.65],
    [-1.20, 0.39], [-1.10, 0.29], [-1.39, 0.19], [-1.42, 0],
  ],
  sideLines: [
    [[0.74, 0.39], [0.35, 0.40], [-0.32, 0.52], [-0.65, 0.76]],
    [[0.54, 0.67], [-0.29, 1.11], [-0.53, 1.22]],
    [[-0.55, 0.60], [-0.93, 0.55], [-1.12, 0.53]],
  ],
  centerLines: [
    [[0.61, 0], [0.37, 0.22], [-0.36, 0.21], [-0.58, 0], [-0.36, -0.21], [0.37, -0.22], [0.61, 0]],
  ],
  sideLights: [
    [[1.03, 0.39], [1.29, 0.39]],
    [[0.82, 0.67], [1.10, 0.67]],
  ],
  centerLights: [[[0.37, 0], [-0.39, 0]]],
  thrusters: [{ x: -1.20, y: -0.53, half: 0.13 }, { x: -1.38, y: 0, half: 0.15 }, { x: -1.20, y: 0.53, half: 0.13 }],
};

function mirrorLine(line) {
  return line.map(([x, y]) => [x, -y]);
}

function makeHull({ edge, sideLines, centerLines, sideLights, centerLights, thrusters }) {
  const outline = new Path2D();
  appendHullLine(outline, [...edge, ...mirrorLine(edge.slice(1, -1)).reverse()], SHIP.radius);
  outline.closePath();

  const markings = new Path2D();
  const lights = new Path2D();
  for (const line of [...centerLines, ...sideLines, ...sideLines.map(mirrorLine)]) appendHullLine(markings, line, SHIP.radius);
  for (const line of [...centerLights, ...sideLights, ...sideLights.map(mirrorLine)]) appendHullLine(lights, line, SHIP.radius);
  return { outline, markings, lights, thrusters };
}

// Se compilan los seis trazados al cargar el módulo. En combate se reutilizan
// para todos los equipos, ángulos y tamaños. El borde no usa sombras difusas.
const hulls = typeof Path2D === 'function' ? new Map([
  ['precision', makeHull(PRECISION)],
  ['rafaga', makeHull(RAFAGA)],
]) : new Map();

export function neonLaserHull(specialization) {
  return hulls.get(specialization);
}

export function drawNeonLaserHull(ctx, hull, color, charge) {
  ctx.save();
  ctx.shadowBlur = 0;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(234,247,255,0.24)';
  ctx.lineWidth = 4;
  ctx.stroke(hull.outline);
  ctx.fillStyle = '#0b1420';
  ctx.fill(hull.outline);
  ctx.strokeStyle = '#f3fbff';
  ctx.lineWidth = 1.65;
  ctx.stroke(hull.outline);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.3;
  ctx.stroke(hull.markings);

  if (charge !== null) {
    // La carga del snapshot también alimenta el HUD de armas.
    ctx.globalAlpha *= 0.18 + 0.82 * Math.max(0, Math.min(1, charge));
    ctx.strokeStyle = '#ffe263';
    ctx.lineWidth = 1.65;
    ctx.stroke(hull.lights);
  }
  ctx.restore();
}
