// Espacio local del renderer: +x apunta al frente. La textura cuadrada
// tiene el cañón orientado hacia arriba y las toberas hacia abajo.
const HULL_SIZE = 2.52;
const PIVOT_Y = 0.57;

export const GUARDIANA_THRUSTERS = Object.freeze([
  { x: -0.94, y: -0.46, half: 0.12 },
  { x: -0.93, y: 0, half: 0.13 },
  { x: -0.94, y: 0.46, half: 0.12 },
]);

let preload;

async function loadTexture(team, size) {
  const image = new Image();
  image.src = new URL(`../assets/ships/guardiana-${team}-${size}.webp`, import.meta.url).href;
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

/** Inicia una sola carga por página, fuera del ciclo de dibujo. */
export function preloadGuardianaTextures() {
  preload ??= Promise.all([
    loadTexture('cyan', 128), loadTexture('cyan', 256),
    loadTexture('coral', 128), loadTexture('coral', 256),
  ]).then(([cyan128, cyan256, coral128, coral256]) => ({
    cyan: { 128: cyan128, 256: cyan256 },
    coral: { 128: coral128, 256: coral256 },
  }));
  return preload;
}

export function guardianaTexture(textures, team, pixelRadius) {
  const variants = textures?.[team];
  if (!variants) return null;
  // Reserva la textura grande para acercamientos y Retina. El casco ocupa
  // los mismos píxeles del mundo con cualquiera de las dos resoluciones.
  return pixelRadius * HULL_SIZE > 80
    ? variants[256] ?? variants[128]
    : variants[128] ?? variants[256];
}

export function drawGuardianaHull(ctx, texture, radius, glow) {
  const size = radius * HULL_SIZE;
  ctx.save();
  ctx.rotate(Math.PI / 2);
  if (glow) {
    ctx.shadowColor = glow;
    ctx.shadowBlur = 14;
  }
  ctx.drawImage(texture, -size / 2, -size * PIVOT_Y, size, size);
  ctx.restore();
}
