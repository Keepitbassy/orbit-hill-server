// El ancho y el largo son unidades de dibujo del mundo. Los puntos se miden
// sobre la textura (u, v) con la proa arriba. El pivote coincide con la posición
// del piloto. En el espacio de la nave, +x apunta al frente.
function defineHull({
  id, label, width, length, pivot, muzzle, nozzles, thrustSize,
  charged = false, levels = [256, 512], format = 'webp', shieldEmitters = [],
}) {
  const left = width * pivot[0];
  const top = length * pivot[1];
  const toLocal = ([u, v]) => ({ x: top - v * length, y: u * width - left });
  return Object.freeze({
    id, label, width, length, left, top, levels, format, charged, thrustSize, shieldEmitters,
    extent: Math.hypot(Math.max(left, width - left), Math.max(top, length - top)),
    muzzle: toLocal(muzzle),
    // drawHullThruster recibe anclajes en unidades de su propio efecto.
    thrusters: nozzles.map(([u, v, half]) => {
      const { x, y } = toLocal([u, v]);
      return { x: x / thrustSize, y: y / thrustSize, half: half * width / thrustSize };
    }),
  });
}

// El 100 % actual toma como referencia el tamaño anterior al 150 %.
// Cada pivote está en el punto medio de la silueta visible.
export const NEON_HULLS = Object.freeze({
  precision: defineHull({
    id: 'precision', label: 'Precisión', width: 54.75, length: 75,
    pivot: [0.501, 0.5], muzzle: [0.501, 0.025], thrustSize: 15,
    nozzles: [[0.388, 0.974, 0.029], [0.613, 0.974, 0.029]], charged: true,
  }),
  rafaga: defineHull({
    id: 'rafaga', label: 'Ráfaga', width: 81, length: 61.8,
    pivot: [0.5, 0.501], muzzle: [0.5, 0.16], thrustSize: 16.5,
    nozzles: [[0.38, 0.951, 0.036], [0.5, 0.973, 0.042], [0.619, 0.951, 0.036]], charged: true,
  }),
  guardiana: defineHull({
    id: 'guardiana', label: 'Guardiana', width: 79.5, length: 62.5,
    pivot: [0.5, 0.5], muzzle: [0.5, 0.055], thrustSize: 18,
    nozzles: [[0.348, 0.919, 0.028], [0.663, 0.919, 0.028]],
    shieldEmitters: [[0.160, 0.491, 0.063], [0.852, 0.493, 0.063]],
    levels: [128, 256], format: 'png',
  }),
  tanque: defineHull({
    id: 'tanque', label: 'Tanque', width: 83.5, length: 67.2,
    pivot: [0.5, 0.5], muzzle: [0.5, 0.047], thrustSize: 19,
    nozzles: [[0.324, 0.971, 0.030], [0.500, 0.976, 0.029], [0.683, 0.972, 0.030]],
    shieldEmitters: [[0.196, 0.200, 0.054], [0.797, 0.200, 0.054]],
    levels: [128, 256], format: 'png',
  }),
});

export const HULL_SCALE_PRESETS = Object.freeze([0.75, 1, 1.25, 1.5]);

export function sanitizeHullScale(value) {
  const ratio = Number(value);
  return HULL_SCALE_PRESETS.includes(ratio) ? ratio : 1;
}

export function neonHull(id) {
  return Object.hasOwn(NEON_HULLS, id) ? NEON_HULLS[id] : null;
}

export async function loadSpriteTexture(url) {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    return null;
  }
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(image); } catch { /* conserva la imagen decodificada */ }
  }
  return image;
}

const variants = ['cyan', 'coral'];
const spriteRoot = new URL('../assets/ships/neon/', import.meta.url);
let spriteCache;

// Compone el contorno a partir de la transparencia una sola vez por textura.
// El arte va encima del halo, con su pivote y anclajes en el espacio original.
function outlineHull(image) {
  const { width, height } = image;
  const stroke = Math.max(1, Math.round(Math.max(width, height) * 0.012));
  const pad = 6 * stroke;
  const body = document.createElement('canvas');
  body.width = width + pad * 2;
  body.height = height + pad * 2;
  const ctx = body.getContext('2d');
  if (!ctx) return { body: image };

  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    ctx.drawImage(image, pad + stroke * Math.cos(angle), pad + stroke * Math.sin(angle));
  }
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = 'rgba(237, 249, 255, 0.86)';
  ctx.fillRect(0, 0, body.width, body.height);

  ctx.save();
  ctx.globalCompositeOperation = 'destination-over';
  ctx.shadowColor = 'rgba(130, 220, 255, 0.68)';
  ctx.shadowBlur = stroke * 3;
  ctx.drawImage(body, 0, 0);
  ctx.restore();

  ctx.globalCompositeOperation = 'destination-out';
  ctx.drawImage(image, pad, pad);
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(image, pad, pad);
  return { body, padding: { x: pad / width, y: pad / height } };
}

// Los puntos luminosos se preparan con la textura. Solo se componen cuando el
// servidor indica que el escudo frontal está activo.
function shieldLightLayer(image, hull, team) {
  if (!hull.shieldEmitters.length) return null;
  const layer = document.createElement('canvas');
  layer.width = image.width;
  layer.height = image.height;
  const ctx = layer.getContext('2d');
  if (!ctx) return null;
  const color = team === 'coral' ? '255, 130, 110' : '73, 226, 255';
  for (const [u, v, radius] of hull.shieldEmitters) {
    const x = u * layer.width;
    const y = v * layer.height;
    const r = radius * layer.width;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
    glow.addColorStop(0, 'rgba(255, 255, 255, 0.90)');
    glow.addColorStop(0.35, `rgba(${color}, 0.72)`);
    glow.addColorStop(1, `rgba(${color}, 0)`);
    ctx.fillStyle = glow;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  return layer;
}

async function preloadHull(hull, textures) {
  for (const pixels of hull.levels) {
    const download = (layer) => {
      const path = hull.format === 'png'
        ? `${pixels}/${hull.id}-${layer}.png`
        : `${hull.id}-${layer}-${pixels}.webp`;
      return loadSpriteTexture(new URL(path, spriteRoot).href);
    };
    const [bodies, charge] = await Promise.all([
      Promise.all(variants.map(download)), hull.charged ? download('charge') : null,
    ]);
    for (const [index, team] of variants.entries()) {
      const body = bodies[index];
      if (!body) continue;
      textures[team][pixels] = { ...outlineHull(body), charge, shieldLight: shieldLightLayer(body, hull, team) };
    }
  }
}

/** Inicia una sola carga por página. Cada casco tiene una resolución inicial. */
export function preloadNeonSprites() {
  if (!spriteCache) {
    spriteCache = {};
    for (const hull of Object.values(NEON_HULLS)) {
      const textures = Object.fromEntries(variants.map((team) => [team, {}]));
      spriteCache[hull.id] = textures;
      void preloadHull(hull, textures);
    }
  }
  return spriteCache;
}

/** Escoge una textura decodificada para el tamaño del dibujo en píxeles físicos. */
export function selectHullSprite(cache, hull, team, pixelsPerUnit) {
  const textures = cache?.[hull.id]?.[team === 'coral' ? 'coral' : 'cyan'];
  if (!textures) return null;
  const pixels = Math.max(hull.width, hull.length) * pixelsPerUnit;
  let largest = null;
  for (const edge of hull.levels) {
    const sprite = textures[edge];
    if (!sprite) continue;
    if (edge >= pixels * 1.5) return sprite;
    largest = sprite;
  }
  return largest;
}

export function drawSpriteLayer(ctx, image, hull, alpha = 1, padding) {
  const xPad = hull.width * (padding?.x ?? 0);
  const yPad = hull.length * (padding?.y ?? 0);
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(image, -hull.left - xPad, -hull.top - yPad, hull.width + 2 * xPad, hull.length + 2 * yPad);
  ctx.restore();
}
