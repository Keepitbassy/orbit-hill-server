// Orbit Hill — partículas, anillos de explosión y sacudida de cámara.
// Todo se dibuja en el espacio del mundo (la cámara ya aplica escala).

import { WORLD } from '/shared/constants.js';

const TAU = Math.PI * 2;
export const MUZZLE_FLASH_SECONDS = 0.12;

/** Centella en el anclaje visual del cañón, en el espacio local de la nave. */
export function drawMuzzleFlash(ctx, { x, y }, strength, color) {
  ctx.save();
  ctx.globalAlpha *= strength;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x - 2, y);
  ctx.lineTo(x + 2, y - 3);
  ctx.lineTo(x + 9, y);
  ctx.lineTo(x + 2, y + 3);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#fff4c7';
  ctx.fillRect(x - 0.5, y - 1, 5, 2);
  ctx.restore();
}

export class Particles {
  constructor(max = 900) {
    this.max = max;
    this.list = [];
    this.cursor = 0;
    // 1 = todas las partículas; la calidad baja reduce la densidad de ráfagas.
    this.density = 1;
    // El mundo puede cambiar entre partidas (arenas del servidor): se ajusta
    // sin tocar las constantes compartidas.
    this.world = { w: WORLD.w, h: WORLD.h };
  }

  setWorld(world) {
    if (world && Number(world.w) > 0 && Number(world.h) > 0) {
      this.world = { w: Number(world.w), h: Number(world.h) };
    }
  }

  clear() {
    this.list.length = 0;
    this.cursor = 0;
  }

  spawn(p) {
    const item = {
      x: p.x,
      y: p.y,
      vx: p.vx ?? 0,
      vy: p.vy ?? 0,
      life: p.life ?? 0.6,
      maxLife: p.life ?? 0.6,
      size: p.size ?? 3,
      color: p.color ?? '#ffffff',
      shape: p.shape ?? 'dot',
      drag: p.drag ?? 1.6,
      spin: p.spin ?? 0,
      angle: p.angle ?? 0,
      alpha: p.alpha ?? 1,
      glow: p.glow ?? 1,
    };
    // Lleno: se recicla la ranura más antigua (sin shift(), que es O(n)).
    if (this.list.length >= this.max) {
      this.cursor = (this.cursor + 1) % this.list.length;
      this.list[this.cursor] = item;
    } else {
      this.list.push(item);
    }
    return item;
  }

  burst(x, y, count, opts = {}) {
    const {
      color = '#ffffff',
      speed = 160,
      spread = TAU,
      dir = 0,
      life = 0.6,
      size = 3,
      shape = 'spark',
      drag = 1.8,
    } = opts;
    const n = this.density >= 1 ? count : Math.max(1, Math.round(count * this.density));
    for (let i = 0; i < n; i++) {
      const a = dir + (Math.random() - 0.5) * spread;
      const s = speed * (0.35 + Math.random() * 0.85);
      this.spawn({
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life: life * (0.6 + Math.random() * 0.7),
        size: size * (0.6 + Math.random() * 0.8),
        color,
        shape,
        drag,
      });
    }
  }

  ring(x, y, opts = {}) {
    const { radius = 40, color = '#ffffff', life = 0.5, size = 3 } = opts;
    const p = this.spawn({ x, y, life, size, color, shape: 'ring', drag: 0, sv: radius, glow: 1 });
    p.targetRadius = radius;
    return p;
  }

  update(dt) {
    // Compactación en el sitio: sin arrays nuevos por frame (menos GC).
    const list = this.list;
    let j = 0;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      p.life -= dt;
      if (p.life <= 0) continue;
      if (p.shape === 'ring') {
        p.radius = (p.radius ?? 0) + ((p.targetRadius ?? 40) - (p.radius ?? 0)) * Math.min(1, dt * 9);
      } else {
        const damp = Math.exp(-p.drag * dt);
        p.vx *= damp;
        p.vy *= damp;
        p.x = (p.x + p.vx * dt + this.world.w) % this.world.w;
        p.y = (p.y + p.vy * dt + this.world.h) % this.world.h;
        p.angle += p.spin * dt;
      }
      list[j++] = p;
    }
    list.length = j;
    if (this.cursor >= j) this.cursor = 0;
  }

  /**
   * Dibujo POR LOTES: las partículas se agrupan por forma, color y tramo de
   * opacidad, y cada grupo es un solo trazo. Pasar de ~1000 trazos sueltos a
   * unas decenas es lo que mantiene los 60 fps en pleno Caos.
   * `cull` = rectángulo visible de la copia toroidal actual (o null).
   */
  draw(ctx, cull = null, quality = 0) {
    if (this.list.length === 0) return;
    const groups = new Map();
    for (const p of this.list) {
      if (cull) {
        const m = p.shape === 'ring' ? (p.radius ?? p.size) + 4 : 26;
        if (p.x + m < cull.l || p.x - m > cull.r || p.y + m < cull.t || p.y - m > cull.b) continue;
      }
      const t = Math.max(0, p.life / p.maxLife);
      const alpha = Math.min(1, t * 1.5) * p.alpha;
      if (alpha <= 0.02) continue;
      const band = Math.min(4, Math.ceil(alpha * 4)); // 1..4
      const wide = p.size >= 3 ? 1 : 0;
      const key = `${p.shape === 'ring' || p.shape === 'spark' ? p.shape : 'dot'}|${p.color}|${band}|${wide}`;
      let g = groups.get(key);
      if (!g) { g = []; groups.set(key, g); }
      g.push(p, t);
    }
    if (!groups.size) return;
    ctx.save();
    if (quality < 2) ctx.globalCompositeOperation = 'lighter';
    for (const [key, g] of groups) {
      const [shape, color, band, wide] = key.split('|');
      ctx.globalAlpha = Number(band) / 4;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = wide === '1' ? 1.8 : 1;
      ctx.beginPath();
      for (let i = 0; i < g.length; i += 2) {
        const p = g[i];
        const t = g[i + 1];
        if (shape === 'ring') {
          const r = Math.max(1, p.radius ?? p.size);
          ctx.moveTo(p.x + r, p.y);
          ctx.arc(p.x, p.y, r, 0, TAU);
        } else if (shape === 'spark') {
          const sp = Math.hypot(p.vx, p.vy);
          const len = Math.min(22, sp * 0.05) * t + 2;
          const k = sp > 0.001 ? len / sp : 0;
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * k, p.y - p.vy * k);
        } else {
          const r = Math.max(0.6, p.size * t);
          ctx.moveTo(p.x + r, p.y);
          ctx.arc(p.x, p.y, r, 0, TAU);
        }
      }
      if (shape === 'dot') ctx.fill();
      else ctx.stroke();
    }
    ctx.restore();
  }
}

export class Shake {
  constructor() {
    this.amount = 0;
    this.t = 0;
  }

  add(value) {
    this.amount = Math.min(2, this.amount + value * 0.1);
  }

  update(dt) {
    this.amount *= Math.exp(-12 * dt);
    this.t += dt;
    if (this.amount < 0.05) this.amount = 0;
  }

  offset() {
    if (this.amount === 0) return { x: 0, y: 0 };
    return {
      x: Math.sin(this.t * 61) * this.amount,
      y: Math.cos(this.t * 47) * this.amount * 0.8,
    };
  }
}

export function makeStarfield(world, count = 260) {
  const stars = [];
  for (let i = 0; i < count; i++) {
    stars.push({
      x: Math.random() * world.w,
      y: Math.random() * world.h,
      r: Math.random() < 0.82 ? Math.random() * 1.1 + 0.35 : Math.random() * 1.9 + 1,
      depth: 0.25 + Math.random() * 0.75,
      tw: Math.random() * TAU,
    });
  }
  return stars;
}
