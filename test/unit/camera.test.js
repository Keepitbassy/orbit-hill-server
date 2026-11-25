// Cámara del cliente: dos modos (arena completa / seguimiento con zoom),
// cuatro distancias de zoom (.55 / .72 / 1 / 1.25), cuatro tamaños de arena y
// torus por el camino corto. El mundo siempre llega como dato: las constantes
// compartidas no se tocan.

import test from 'node:test';
import assert from 'node:assert/strict';

import { ARENAS, ZOOM_PRESETS, ZOOM_VALUES } from '../../public/js/camera-options.js';
import { hillTarget, normalizeHill } from '../../public/js/worldview.js';
import {
  MIN_FOLLOW_SCALE,
  cameraView,
  coverScale,
  edgePointer,
  followCamera,
  followView,
  mobileCamera,
  nearestTile,
  overviewView,
  screenPoint,
  viewCenter,
  worldPoint,
  wrappedDelta,
} from '../../public/js/camera.js';

const WORLD = { w: 1800, h: 1200 };
const INSET_IPHONE = { top: 47, right: 0, bottom: 34, left: 0 };
const INSET_LANDSCAPE = { top: 0, right: 44, bottom: 21, left: 44 };

const VIEWPORTS = [
  { name: 'móvil pequeño vertical', w: 375, h: 667, inset: INSET_IPHONE },
  { name: 'iPhone horizontal (notch)', w: 844, h: 390, inset: INSET_LANDSCAPE },
  { name: 'portátil', w: 1280, h: 720, inset: null },
  { name: 'escritorio grande', w: 1920, h: 1080, inset: null },
  { name: 'ventana estrecha', w: 420, h: 780, inset: INSET_IPHONE },
];

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

/** Devuelve el primer píxel que quedaría fuera del mundo repetido, o null. */
function hole(camera, world, width, height, step = 23) {
  for (let x = 0; x <= width; x += step) {
    for (let y = 0; y <= height; y += step) {
      const wx = (x - camera.x) / camera.scale;
      const wy = (y - camera.y) / camera.scale;
      const covered = camera.tiles.some((t) => wx >= t.x - 1e-6 && wx <= t.x + world.w + 1e-6 &&
        wy >= t.y - 1e-6 && wy <= t.y + world.h + 1e-6);
      if (!covered) return { x, y, wx, wy };
    }
  }
  return null;
}

test('las cuatro distancias de zoom cubren la pantalla en las cuatro arenas', () => {
  for (const arena of ARENAS) {
    const world = { w: arena.w, h: arena.h };
    for (const viewport of VIEWPORTS) {
      for (const zoom of ZOOM_VALUES) {
        const camera = followView(viewport.w, viewport.h, { x: 100, y: 80 }, world, { zoom, inset: viewport.inset });
        const gap = hole(camera, world, viewport.w, viewport.h);
        assert.equal(gap, null, `${arena.id} zoom ${zoom} ${viewport.name}: hueco en ${JSON.stringify(gap)}`);
        assert.ok(camera.tiles.length <= 9, `${arena.id} zoom ${zoom} ${viewport.name}: ${camera.tiles.length} copias`);
        assert.ok(camera.scale > 0 && Number.isFinite(camera.scale));
      }
    }
  }
});

test('zoom .55/.72/1/1.25 es escala CSS absoluta (solo sube para cubrir)', () => {
  const worlds = { classic: WORLD, wide: { w: 2400, h: 1600 }, large: { w: 3000, h: 2000 }, huge: { w: 3600, h: 2400 } };
  for (const [id, world] of Object.entries(worlds)) {
    for (const viewport of VIEWPORTS) {
      const floor = coverScale(viewport.w, viewport.h, world);
      for (const preset of ZOOM_PRESETS) {
        const camera = followView(viewport.w, viewport.h, { x: 0, y: 0 }, world, { zoom: preset.value, inset: viewport.inset });
        assert.ok(near(camera.scale, Math.max(preset.value, floor), 1e-9),
          `${id} ${viewport.name} zoom ${preset.value}: ${camera.scale} (mínimo ${floor})`);
      }
      const viaApi = cameraView({ width: viewport.w, height: viewport.h, world, mode: 'follow', zoom: .55, center: { x: 10, y: 10 }, inset: viewport.inset });
      assert.ok(near(viaApi.scale, Math.max(0.55, floor), 1e-9));
    }
  }
});

test('el zoom por defecto mantiene la nave legible, como antes en móvil', () => {
  for (const viewport of VIEWPORTS) {
    const world = { w: 2400, h: 1600 };
    const camera = followView(viewport.w, viewport.h, { x: 0, y: 0 }, world, { inset: viewport.inset });
    assert.ok(camera.scale >= MIN_FOLLOW_SCALE, `${viewport.name}: escala ${camera.scale} < ${MIN_FOLLOW_SCALE}`);
    assert.ok(26 * camera.scale >= 18, `${viewport.name}: la nave no baja de 18 px CSS`);
    const classic = mobileCamera(viewport.w, viewport.h, { x: 0, y: 0 }, WORLD);
    assert.ok(classic.scale >= MIN_FOLLOW_SCALE, `${viewport.name}: móvil clásico sigue ≥ .72`);
  }
  // Y "Muy cerca" siempre es más grande que "Lejos".
  const near1 = followView(844, 390, { x: 0, y: 0 }, { w: 3600, h: 2400 }, { zoom: 1.25 });
  const far = followView(844, 390, { x: 0, y: 0 }, { w: 3600, h: 2400 }, { zoom: 0.55 });
  assert.ok(near1.scale > far.scale, `${near1.scale} debería superar ${far.scale}`);
});

test('la nave queda anclada en el centro del área segura, también con notch', () => {
  for (const viewport of VIEWPORTS) {
    const world = { w: 2400, h: 1600 };
    const center = { x: 733, y: 411 };
    for (const zoom of ZOOM_VALUES) {
      const camera = followView(viewport.w, viewport.h, center, world, { zoom, inset: viewport.inset });
      const point = screenPoint(camera, world, center.x, center.y);
      assert.ok(near(point.x, camera.anchorX, 1e-6), `${viewport.name}: x anclada`);
      assert.ok(near(point.y, camera.anchorY, 1e-6), `${viewport.name}: y anclada`);
      if (viewport.inset) {
        // Con isla dinámica el ancla vive dentro del área útil, nunca bajo el recorte.
        assert.ok(camera.anchorY >= viewport.inset.top && camera.anchorY <= viewport.h - viewport.inset.bottom,
          `${viewport.name}: ancla fuera del área segura`);
        assert.ok(camera.anchorX >= viewport.inset.left && camera.anchorX <= viewport.w - viewport.inset.right,
          `${viewport.name}: ancla fuera del área segura (x)`);
      }
    }
  }
});

test('torus: la cámara cruza el borde por el lado corto y no aparecen huecos', () => {
  const target = { x: 2, y: 2 };
  const result = followCamera({ x: 1798, y: 1198 }, target, WORLD, 1 / 60);
  assert.ok(Math.abs(wrappedDelta(1798, result.x, WORLD.w)) < 4);
  assert.ok(Math.abs(wrappedDelta(1198, result.y, WORLD.h)) < 4);
  assert.deepEqual(target, { x: 2, y: 2 }, 'no muta el estado de juego');
  assert.deepEqual(followCamera(result, { x: 900, y: 600 }, WORLD, 1 / 60, true), { x: 900, y: 600 });

  // Proyección por el camino corto: la invariante se cumple en todas las arenas.
  for (const arena of ARENAS) {
    const world = { w: arena.w, h: arena.h };
    for (const viewport of VIEWPORTS) {
      const camera = followView(viewport.w, viewport.h, { x: 40, y: 30 }, world, { zoom: 1, inset: viewport.inset });
      for (const [px, py] of [[world.w - 20, world.h - 10], [5, 5], [world.w / 2, world.h / 2]]) {
        const point = screenPoint(camera, world, px, py);
        assert.ok(near((point.x - viewport.w / 2) / camera.scale, wrappedDelta(viewCenter(camera).x, px, world.w), 1e-6),
          `${arena.id}: x por el lado corto`);
        assert.ok(near((point.y - viewport.h / 2) / camera.scale, wrappedDelta(viewCenter(camera).y, py, world.h), 1e-6),
          `${arena.id}: y por el lado corto`);
        assert.ok(nearestTile(camera, world), 'siempre hay una copia de referencia');
      }
      // Objetivo pegado al borde con la cámara pegada al borde (x≈1798).
      const seamed = followView(viewport.w, viewport.h, { x: world.w - 2, y: world.h - 2 }, world, { zoom: 1, inset: viewport.inset });
      const right = screenPoint(seamed, world, 2, 2);
      const left = screenPoint(seamed, world, world.w - 40, world.h - 40);
      assert.ok(right.x > left.x - 1, 'el punto al otro lado del borde no barre la arena');
      assert.ok(near(right.x - seamed.anchorX, 4 * seamed.scale, 1e-6), `${arena.id}: +4 px por el camino corto`);
      assert.ok(near(left.x - seamed.anchorX, -38 * seamed.scale, 1e-6), `${arena.id}: -38 px por el camino corto`);
    }
  }
});

test('torus: ida y vuelta entre mundo y pantalla conserva la posición', () => {
  const world = { w: 3000, h: 2000 };
  for (const zoom of ZOOM_VALUES) {
    const camera = followView(844, 390, { x: 1500, y: 1000 }, world, { zoom, inset: INSET_LANDSCAPE });
    for (const [px, py] of [[10, 10], [2990, 1990], [1500, 900]]) {
      const screen = screenPoint(camera, world, px, py);
      const back = worldPoint(camera, world, screen.x, screen.y);
      assert.ok(near(wrappedDelta(back.x, px, world.w), 0, 1e-6));
      assert.ok(near(wrappedDelta(back.y, py, world.h), 0, 1e-6));
    }
  }
});

test('cambiar de zoom no desplaza el punto del mundo bajo el ancla', () => {
  const world = { w: 3600, h: 2400 };
  const center = { x: 2600, y: 1200 };
  for (const viewport of VIEWPORTS) {
    const first = followView(viewport.w, viewport.h, center, world, { zoom: 0.55, inset: viewport.inset });
    const before = screenPoint(first, world, center.x, center.y);
    for (const zoom of [0.72, 1, 1.25]) {
      const camera = followView(viewport.w, viewport.h, center, world, { zoom, inset: viewport.inset });
      const point = screenPoint(camera, world, center.x, center.y);
      assert.ok(near(point.x, before.x, 1e-6) && near(point.y, before.y, 1e-6),
        `${viewport.name}: el centro no salta al cambiar a ${zoom}`);
      assert.ok(near(point.x, camera.anchorX, 1e-6) && near(point.y, camera.anchorY, 1e-6));
    }
  }
  // Tampoco salta el seguimiento suave: el centro previo se conserva.
  const smooth = followCamera({ x: 2600, y: 1200 }, { x: 2610, y: 1200 }, world, 1 / 60);
  assert.ok(Math.abs(wrappedDelta(2600, smooth.x, world.w)) < 5);
});

test('overview: la arena completa entra dentro del área segura', () => {
  for (const arena of ARENAS) {
    const world = { w: arena.w, h: arena.h };
    for (const viewport of VIEWPORTS) {
      const camera = cameraView({ width: viewport.w, height: viewport.h, world, mode: 'overview', zoom: .55, inset: viewport.inset });
      assert.equal(camera.mode, 'overview');
      assert.equal(camera.tiles.length, 1, 'una sola copia del mundo');
      const inset = viewport.inset ?? { top: 0, right: 0, bottom: 0, left: 0 };
      const left = camera.x;
      const right = camera.x + world.w * camera.scale;
      const top = camera.y;
      const bottom = camera.y + world.h * camera.scale;
      assert.ok(left >= inset.left - 1e-6 && top >= inset.top - 1e-6, `${arena.id}: sin recorte arriba/izquierda`);
      assert.ok(right <= viewport.w - inset.right + 1e-6 && bottom <= viewport.h - inset.bottom + 1e-6,
        `${arena.id}: sin recorte abajo/derecha`);
      assert.ok(near(camera.scale, Math.min(
        (viewport.w - inset.left - inset.right) / world.w,
        (viewport.h - inset.top - inset.bottom) / world.h,
      ), 1e-9), `${arena.id}: la arena entera encaja justa`);
      assert.ok(near(left, viewport.w - inset.right - right, 1e-6) ||
        near(top, viewport.h - inset.bottom - bottom, 1e-6), 'centrada en el área segura');
    }
  }
});

test('puntero de borde: dentro muestra el objetivo y fuera apunta por el camino corto', () => {
  const world = { w: 1800, h: 1200 };
  const camera = followView(844, 390, { x: 900, y: 600 }, world, { zoom: 1, inset: INSET_LANDSCAPE });
  const inside = edgePointer(camera, world, 1000, 620, 42, INSET_LANDSCAPE);
  assert.equal(inside.beyond, false);
  const expected = screenPoint(camera, world, 1000, 620);
  assert.ok(near(inside.x, expected.x) && near(inside.y, expected.y));

  // Colina justo tras el borde toroidal: el puntero sale por la izquierda.
  const behind = edgePointer(camera, world, 900 - 800, 600, 42, INSET_LANDSCAPE);
  assert.equal(behind.beyond, true);
  assert.ok(behind.x <= 44 + 42 + 1e-6, 'recortado al área segura');
  assert.ok(Math.abs(Math.abs(behind.angle) - Math.PI) < 1e-6, `ángulo ${behind.angle}`);
});

test('puntero en el seam: dirección correcta con la cámara junto al borde', () => {
  const world = { w: 1800, h: 1200 };
  const margin = 42;
  const camera = followView(844, 390, { x: 1790, y: 600 }, world, { zoom: 1, inset: null });
  assert.equal(camera.scale, 1, 'zoom absoluto: 1 px CSS por unidad');
  // Un punto a 12 unidades al otro lado del borde queda 12 px a la derecha.
  const crossing = screenPoint(camera, world, 2, 600);
  assert.ok(near(crossing.x - camera.anchorX, 12, 1e-6), `cruce ${crossing.x - camera.anchorX}`);
  assert.equal(edgePointer(camera, world, 2, 600, margin).beyond, false, 'sigue en pantalla');

  // Objetivo más allá del borde derecho: sale por la derecha (camino corto).
  const forward = edgePointer(camera, world, 500, 600, margin);
  assert.equal(forward.beyond, true);
  assert.ok(near(forward.x, 844 - margin, 1e-6));
  assert.ok(Math.abs(forward.angle) < 1e-6, `debe apuntar a la derecha, ángulo ${forward.angle}`);

  // Y al otro lado (a 500 por detrás) sale por la izquierda, no barriendo la arena.
  const backward = edgePointer(camera, world, 1290, 600, margin);
  assert.ok(backward.beyond, true);
  assert.ok(Math.abs(Math.abs(backward.angle) - Math.PI) < 1e-6, `ángulo ${backward.angle}`);
  assert.ok(backward.distance < 500 + 1, `distancia corta, ${backward.distance}`);

  // En diagonal cruzando ambos seams la distancia también es la corta.
  const corner = followView(844, 390, { x: 1780, y: 1190 }, world, { zoom: .72, inset: null });
  const diagonal = edgePointer(corner, world, 380, 390, margin);
  assert.ok(corner.scale === .72, 'zoom absoluto .72 por encima del mínimo');
  assert.equal(diagonal.beyond, true);
  assert.ok(diagonal.angle > 0 && diagonal.angle < Math.PI / 2, `abajo-derecha, ángulo ${diagonal.angle}`);
  assert.ok(diagonal.distance < Math.hypot(400, 400) * corner.scale + 1, `distancia corta, ${diagonal.distance}`);
});

test('destino: el puntero usa la próxima colina en los últimos 5 s', () => {
  const world = { w: 2400, h: 1600 };
  const camera = followView(932, 430, { x: 300, y: 300 }, world, { zoom: .72, inset: null });

  // Colina fija: no hay aviso de destino.
  const fixed = normalizeHill({ x: 1200, y: 800, r: 300, remaining: null, nextX: null, nextY: null }, world);
  assert.deepEqual(hillTarget(fixed), { x: 1200, y: 800, next: false, seconds: null });
  assert.ok(near(screenPoint(camera, world, hillTarget(fixed).x, hillTarget(fixed).y).x,
    screenPoint(camera, world, fixed.x, fixed.y).x));

  // Colina móvil con aviso vigente: manda nextX/nextY.
  const warned = normalizeHill({ x: 1200, y: 800, r: 300, remaining: 3.4, nextX: 180, nextY: 250 }, world);
  assert.equal(warned.remaining, 3.4);
  assert.equal(warned.nextX, 180);
  const target = hillTarget(warned);
  assert.equal(target.next, true);
  assert.equal(target.x, 180);
  assert.equal(target.y, 250);
  const pointer = edgePointer(camera, world, target.x, target.y, 42, { top: 0, right: 0, bottom: 0, left: 0 });
  const direct = screenPoint(camera, world, 180, 250);
  assert.ok(near(pointer.x, direct.x) && near(pointer.y, direct.y), 'el puntero sigue el destino anunciado');

  // Fuera de la ventana de 5 s el servidor no anuncia destino: se ignora.
  const later = normalizeHill({ x: 1200, y: 800, r: 300, remaining: 12, nextX: 180, nextY: 250 }, world);
  assert.equal(later.nextX, null);
  assert.deepEqual(hillTarget(later).next, false);
  assert.equal(hillTarget(later).seconds, 12);
});

test('compatibilidad: mobileCamera mantiene la nave grande, centrada y sin huecos', () => {
  for (const [w, h] of [[844, 390], [932, 320], [390, 844], [375, 667]]) {
    const center = { x: 450, y: 300 };
    const camera = mobileCamera(w, h, center, WORLD);
    assert.ok(camera.scale >= MIN_FOLLOW_SCALE);
    assert.equal(center.x * camera.scale + camera.x, w / 2);
    assert.equal(center.y * camera.scale + camera.y, h / 2);
    assert.ok(26 * camera.scale >= 18, 'nave de al menos 18 px CSS');
    assert.equal(hole(camera, WORLD, w, h), null, 'sin zonas vacías');
  }
});

test('arena enorme con zoom lejos: escala, copias y ancla siguen siendo válidas', () => {
  const world = { w: 3600, h: 2400 };
  const camera = followView(3840, 2160, { x: 3590, y: 2390 }, world, { zoom: .55, inset: null });
  assert.ok(camera.tiles.length <= 9, `${camera.tiles.length} copias`);
  assert.equal(hole(camera, world, 3840, 2160, 61), null);
  assert.ok(near(camera.scale, Math.max(.55, coverScale(3840, 2160, world)), 1e-9));
  assert.ok(overviewView(3840, 2160, world).scale < 1, 'la arena entera entra de sobra');
});
