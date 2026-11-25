// Orbit Hill v0.9 — piezas visuales del menú: vista previa de mapas y hangar
// de naves. Solo dibujo (canvas 2D): no decide nada del juego. Los mapas se
// pintan con la MISMA geometría que usa el servidor (`buildBattlefield`), así
// que la vista previa nunca miente sobre coberturas, pozos o zonas.

import { buildBattlefield } from '../../shared/battlefield.js';
import { drawHullThruster, drawShipHull } from './ship-models.js';

const TAU = Math.PI * 2;
const PREVIEW_WORLD = Object.freeze({ w: 1800, h: 1200 });

/** Prepara un canvas para su tamaño CSS y la densidad de la pantalla. */
function fitCanvas(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  // Oculto, el canvas no tiene tamaño CSS: se usa el declarado en data-w/h.
  const w = Math.max(1, Math.round(canvas.clientWidth || Number(canvas.dataset.w) || 300));
  const h = Math.max(1, Math.round(canvas.clientHeight || Number(canvas.dataset.h) || 150));
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

/** Rocas decorativas deterministas (misma vista en cada apertura). */
function rocks(n, seed) {
  let s = seed >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  return Array.from({ length: n }, () => ({ x: rnd() * PREVIEW_WORLD.w, y: rnd() * PREVIEW_WORLD.h, r: 14 + rnd() * 30 }));
}

/**
 * Miniatura de un mapa: coberturas, zonas, pads, spawns y la mecánica propia
 * (pozo, zona que se encoge, muros que cambian, pilares de rebote).
 */
export function drawMapPreview(canvas, id) {
  if (!canvas) return;
  const { ctx, w, h } = fitCanvas(canvas);
  const field = buildBattlefield(id, PREVIEW_WORLD, 7);
  const f = field.features ?? {};
  const k = Math.min(w / PREVIEW_WORLD.w, h / PREVIEW_WORLD.h);
  const ox = (w - PREVIEW_WORLD.w * k) / 2;
  const oy = (h - PREVIEW_WORLD.h * k) / 2;

  ctx.clearRect(0, 0, w, h);
  const bg = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
  bg.addColorStop(0, '#0b1a33');
  bg.addColorStop(1, '#03060d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(k, k);
  const px = 1 / k; // un píxel de pantalla en unidades de mundo

  // Rejilla y borde del campo.
  ctx.strokeStyle = 'rgba(63, 242, 255, 0.07)';
  ctx.lineWidth = px;
  ctx.beginPath();
  for (let x = 0; x <= PREVIEW_WORLD.w; x += 150) { ctx.moveTo(x, 0); ctx.lineTo(x, PREVIEW_WORLD.h); }
  for (let y = 0; y <= PREVIEW_WORLD.h; y += 150) { ctx.moveTo(0, y); ctx.lineTo(PREVIEW_WORLD.w, y); }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(120, 200, 255, 0.3)';
  ctx.lineWidth = 2 * px;
  ctx.strokeRect(0, 0, PREVIEW_WORLD.w, PREVIEW_WORLD.h);

  // Rocas a la deriva (más en Campo a la deriva).
  const rockCount = Math.round(9 * (f.asteroidFactor ?? 1));
  ctx.strokeStyle = 'rgba(160, 185, 220, 0.45)';
  ctx.lineWidth = 1.5 * px;
  for (const r of rocks(rockCount, 3 + rockCount)) {
    ctx.beginPath();
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU;
      const rr = r.r * (0.78 + 0.22 * Math.sin(i * 2.3 + r.x));
      if (i === 0) ctx.moveTo(r.x + Math.cos(a) * rr, r.y + Math.sin(a) * rr);
      else ctx.lineTo(r.x + Math.cos(a) * rr, r.y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.stroke();
  }

  // Zonas con nombre (patios, núcleo…).
  ctx.setLineDash([10 * px, 8 * px]);
  ctx.strokeStyle = 'rgba(255, 209, 102, 0.35)';
  ctx.lineWidth = 1.2 * px;
  for (const z of field.zones ?? []) ctx.strokeRect(z.x, z.y, z.w, z.h);
  ctx.setLineDash([]);

  // Mecánicas del mapa.
  if (f.well) {
    const g = ctx.createRadialGradient(f.well.x, f.well.y, 0, f.well.x, f.well.y, f.well.radius);
    g.addColorStop(0, 'rgba(178, 120, 255, 0.55)');
    g.addColorStop(0.25, 'rgba(120, 80, 255, 0.18)');
    g.addColorStop(1, 'rgba(120, 80, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(f.well.x, f.well.y, f.well.radius, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#05010d';
    ctx.strokeStyle = '#c9a6ff';
    ctx.lineWidth = 2 * px;
    ctx.beginPath();
    ctx.arc(f.well.x, f.well.y, f.well.core, 0, TAU);
    ctx.fill();
    ctx.stroke();
  }
  if (f.zone) {
    ctx.fillStyle = 'rgba(255, 80, 80, 0.12)';
    ctx.fillRect(0, 0, PREVIEW_WORLD.w, PREVIEW_WORLD.h);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(f.zone.x, f.zone.y, Math.min(f.zone.maxR, PREVIEW_WORLD.h * 0.48), 0, TAU);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(110, 247, 168, 0.75)';
    ctx.lineWidth = 2 * px;
    ctx.beginPath();
    ctx.arc(f.zone.x, f.zone.y, Math.min(f.zone.maxR, PREVIEW_WORLD.h * 0.48), 0, TAU);
    ctx.stroke();
    ctx.setLineDash([12 * px, 9 * px]);
    ctx.strokeStyle = 'rgba(255, 107, 94, 0.85)';
    ctx.beginPath();
    ctx.arc(f.zone.x, f.zone.y, f.zone.minR, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (f.shift) {
    // Segundo juego de muros, en fantasma: así se ve que cambian.
    ctx.setLineDash([8 * px, 6 * px]);
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.5)';
    ctx.lineWidth = 1.5 * px;
    for (const c of f.shift.layouts[1] ?? []) ctx.strokeRect(c.x - c.w / 2, c.y - c.h / 2, c.w, c.h);
    ctx.setLineDash([]);
  }
  if (id === 'orbit') {
    // Órbita abierta: la colina que se mueve es la protagonista.
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.7)';
    ctx.setLineDash([14 * px, 10 * px]);
    ctx.lineWidth = 2 * px;
    ctx.beginPath();
    ctx.arc(900, 600, 150, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Coberturas: rectángulos y pilares de rebote.
  for (const c of field.covers ?? []) {
    if (c.kind === 'bumper') {
      ctx.fillStyle = 'rgba(255, 79, 216, 0.25)';
      ctx.strokeStyle = '#ff6fe0';
      ctx.lineWidth = 2.5 * px;
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.r, 0, TAU);
      ctx.fill();
      ctx.stroke();
      continue;
    }
    ctx.fillStyle = c.kind === 'wall' ? 'rgba(90, 140, 200, 0.55)' : 'rgba(70, 110, 170, 0.5)';
    ctx.strokeStyle = 'rgba(160, 215, 255, 0.85)';
    ctx.lineWidth = 1.5 * px;
    ctx.fillRect(c.x - c.w / 2, c.y - c.h / 2, c.w, c.h);
    ctx.strokeRect(c.x - c.w / 2, c.y - c.h / 2, c.w, c.h);
  }

  // Pads de armas y spawns de cada equipo.
  for (const p of field.pads ?? []) {
    ctx.fillStyle = p.type === 'sniper' ? '#6ef7a8' : p.type === 'boomer' ? '#ff8f4d' : '#dde6f5';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4 * px + 10, 0, TAU);
    ctx.fill();
  }
  const spawns = field.spawns ?? {};
  for (const [team, color] of [['cyan', '#3ff2ff'], ['coral', '#ff6b5e']]) {
    const s = spawns[team];
    if (!s || !Number.isFinite(s.x)) continue;
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(s.x, s.y, 5 * px + 12, 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;
  }
  ctx.restore();
}

/**
 * Miniatura estática de un casco (morro hacia arriba), para la tira del hangar.
 */
export function drawShipThumb(canvas, model, color = '#9fd8ff') {
  if (!canvas) return;
  const { ctx, w, h } = fitCanvas(canvas);
  ctx.clearRect(0, 0, w, h);
  const radius = Math.min(w, h) * 0.24;
  ctx.save();
  ctx.translate(w / 2, h / 2 + radius * 0.1);
  ctx.rotate(-Math.PI / 2);
  drawShipHull(ctx, model, { color, radius, time: 0 });
  ctx.restore();
}

/**
 * Hangar animado: la nave elegida flota, se inclina despacio y enciende los
 * motores. Devuelve { setModel, stop } para que el menú lo controle.
 */
export function createHangar(canvas, { color = '#3ff2ff' } = {}) {
  let model = 'viper';
  let raf = 0;
  let t0 = performance.now();
  let swapAt = 0;
  const stars = rocks(60, 11).map((s) => ({ x: s.x / PREVIEW_WORLD.w, y: s.y / PREVIEW_WORLD.h, z: 0.3 + (s.r % 1) }));
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;

  function frame(now) {
    raf = 0;
    // Oculto (en partida): se consulta despacio, sin gastar un frame entero.
    if (!canvas.isConnected || canvas.offsetParent === null) { setTimeout(schedule, 600); return; }
    const { ctx, w, h } = fitCanvas(canvas);
    const t = (now - t0) / 1000;
    ctx.clearRect(0, 0, w, h);

    // Fondo de hangar: estrellas que pasan y un suelo de luz.
    for (const s of stars) {
      const x = ((s.x * w - t * 22 * s.z) % w + w) % w;
      ctx.fillStyle = `rgba(200, 230, 255, ${0.25 + s.z * 0.4})`;
      ctx.fillRect(x, s.y * h, 1.4 * s.z, 1.4 * s.z);
    }
    const floor = ctx.createRadialGradient(w / 2, h * 0.56, 0, w / 2, h * 0.56, w * 0.45);
    floor.addColorStop(0, 'rgba(63, 242, 255, 0.18)');
    floor.addColorStop(1, 'rgba(63, 242, 255, 0)');
    ctx.fillStyle = floor;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(63, 242, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(w / 2, h * 0.56, w * 0.3, h * 0.06, 0, 0, TAU);
    ctx.stroke();

    // Entrada al cambiar de casco: escala y destello cortos.
    const enter = Math.min(1, (now - swapAt) / 320);
    const pop = reduce ? 1 : 0.82 + 0.18 * (1 - Math.pow(1 - enter, 3));
    const bob = reduce ? 0 : Math.sin(t * 1.6) * h * 0.02;
    const tilt = reduce ? 0 : Math.sin(t * 0.7) * 0.12;
    const radius = Math.min(w * 0.7, h) * 0.16 * pop;

    ctx.save();
    ctx.translate(w / 2, h * 0.4 + bob);
    ctx.rotate(-Math.PI / 2 + tilt);
    drawHullThruster(ctx, model, { color, radius, boosting: Math.sin(t * 0.9) > 0.6, random: () => 0.5 + 0.5 * Math.sin(t * 40) });
    drawShipHull(ctx, model, { color, radius, isSelf: true, time: t });
    ctx.restore();
    if (enter < 1 && !reduce) {
      ctx.fillStyle = `rgba(255, 255, 255, ${0.25 * (1 - enter)})`;
      ctx.fillRect(0, 0, w, h);
    }
    schedule();
  }
  function schedule() {
    if (!raf) raf = requestAnimationFrame(frame);
  }
  schedule();
  return {
    setModel(next) {
      if (next === model) return;
      model = next;
      swapAt = performance.now();
      schedule();
    },
    stop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      t0 = performance.now();
    },
    start: schedule,
  };
}
