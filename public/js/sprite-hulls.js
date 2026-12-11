// El ancho y el largo son unidades de dibujo del mundo. Los puntos se miden
// sobre la textura (u, v) con la proa arriba. El pivote coincide con la posición
// del piloto. En el espacio de la nave, +x apunta al frente.
function defineHull({ id, label, width, length, pivot, muzzle, nozzles, thrustSize, charged = false, levels = [256, 512] }) {
  const left = width * pivot[0];
  const top = length * pivot[1];
  const toLocal = ([u, v]) => ({ x: top - v * length, y: u * width - left });
  return Object.freeze({
    id, label, width, length, left, top, levels, charged, thrustSize,
    extent: Math.hypot(Math.max(left, width - left), Math.max(top, length - top)),
    muzzle: toLocal(muzzle),
    // drawHullThruster recibe anclajes en unidades de su propio efecto.
    thrusters: nozzles.map(([u, v, half]) => {
      const { x, y } = toLocal([u, v]);
      return { x: x / thrustSize, y: y / thrustSize, half: half * width / thrustSize };
    }),
  });
}

export const NEON_HULLS = Object.freeze({
  precision: defineHull({
    id: 'precision', label: 'Precisión', width: 36.5, length: 50,
    pivot: [0.501, 0.365], muzzle: [0.501, 0.025], thrustSize: 10,
    nozzles: [[0.388, 0.974, 0.029], [0.613, 0.974, 0.029]], charged: true,
  }),
  rafaga: defineHull({
    id: 'rafaga', label: 'Ráfaga', width: 54, length: 41.2,
    pivot: [0.5, 0.572], muzzle: [0.5, 0.16], thrustSize: 11,
    nozzles: [[0.38, 0.951, 0.036], [0.5, 0.973, 0.042], [0.619, 0.951, 0.036]], charged: true,
  }),
  guardiana: defineHull({
    id: 'guardiana', label: 'Guardiana', width: 53, length: 47.9,
    pivot: [0.5, 0.457], muzzle: [0.5, 0.061], thrustSize: 12,
    nozzles: [[0.298, 0.954, 0.044], [0.5, 0.959, 0.048], [0.702, 0.954, 0.044]],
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

async function preloadHull(hull, textures) {
  for (const pixels of hull.levels) {
    const download = (layer) => loadSpriteTexture(new URL(`${hull.id}-${layer}-${pixels}.webp`, spriteRoot).href);
    const [cyan, coral, charge] = await Promise.all([
      download('cyan'), download('coral'), hull.charged ? download('charge') : null,
    ]);
    if (cyan) textures.cyan[pixels] = { body: cyan, charge };
    if (coral) textures.coral[pixels] = { body: coral, charge };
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

export function drawSpriteLayer(ctx, image, hull, alpha = 1) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(image, -hull.left, -hull.top, hull.width, hull.length);
  ctx.restore();
}
