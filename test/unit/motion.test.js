// Movimiento toroidal del cliente: interpolación entre snapshots, predicción
// local, corrección suave y boca del cañón.
//
// El mundo SIEMPRE viene como dato (el del servidor). Estos tests atraviesan
// los cuatro bordes en las cuatro arenas y comprueban el caso que rompió el
// juego real: en una arena Grande (3000×2000) envolver con las constantes
// clásicas (1800×1200) teletransportaba la nave alrededor del mapa.

import test from 'node:test';
import assert from 'node:assert/strict';

import { ARENAS } from '../../public/js/camera-options.js';
import { followCamera, followView } from '../../public/js/camera.js';
import { SHIP } from '../../shared/constants.js';
import {
  FALLBACK_WORLD,
  advancePrediction,
  correctPrediction,
  interpolationFactor,
  lerpAngle,
  lerpPos,
  muzzlePoint,
  torusDistance,
  worldOf,
} from '../../public/js/motion.js';

const CLASSIC = { w: 1800, h: 1200 };
const WORLDS = ARENAS.map((a) => ({ id: a.id, label: a.label, w: a.w, h: a.h }));

const dist = (a, b) => Math.abs(a - b);
const near = (a, b, eps = 1e-9) => dist(a, b) <= eps;

test('las cuatro arenas del contrato están cubiertas (1800/2400/3000/3600)', () => {
  assert.deepEqual(
    WORLDS.map((w) => `${w.w}x${w.h}`),
    ['1800x1200', '2400x1600', '3000x2000', '3600x2400'],
  );
});

test('worldOf acepta el mundo del servidor y solo usa respaldo si falta', () => {
  assert.deepEqual(worldOf({ w: 3000, h: 2000 }), { w: 3000, h: 2000 });
  assert.deepEqual(worldOf(null), { w: FALLBACK_WORLD.w, h: FALLBACK_WORLD.h });
  assert.deepEqual(worldOf({ w: 0, h: -5 }), { w: FALLBACK_WORLD.w, h: FALLBACK_WORLD.h });
  assert.deepEqual(worldOf({ w: '3600', h: '2400' }), { w: 3600, h: 2400 });
});

test('interpolación toroidal cruza los cuatro bordes en las cuatro arenas', () => {
  for (const world of WORLDS) {
    const { w, h } = world;
    // Borde derecho: w-2 → 3 sale por x = w y entra por el 0. Mitad: ~0.5.
    const derecha = lerpPos(w - 2, 40, 3, 40, 0.5, world);
    assert.ok(near(derecha[0], 0.5, 0.01), `${world.label}: derecha → ${derecha[0]} (esperado ~0.5)`);
    // Borde izquierdo: 2 → w-3 sale por el 0. Mitad: ~w-0.5.
    const izquierda = lerpPos(2, 40, w - 3, 40, 0.5, world);
    assert.ok(near(izquierda[0], w - 0.5, 0.01), `${world.label}: izquierda → ${izquierda[0]} (esperado ~${w - 0.5})`);
    // Borde inferior: h-2 → 3. Mitad: ~0.5.
    const abajo = lerpPos(40, h - 2, 40, 3, 0.5, world);
    assert.ok(near(abajo[1], 0.5, 0.01), `${world.label}: abajo → ${abajo[1]} (esperado ~0.5)`);
    // Borde superior: 2 → h-3. Mitad: ~h-0.5.
    const arriba = lerpPos(40, 2, 40, h - 3, 0.5, world);
    assert.ok(near(arriba[1], h - 0.5, 0.01), `${world.label}: arriba → ${arriba[1]} (esperado ~${h - 0.5})`);
    // Los extremos son exactos y nada sale del mundo real.
    assert.deepEqual(lerpPos(w - 2, 40, 3, 40, 0, world), [w - 2, 40], `${world.label}: t=0`);
    assert.deepEqual(lerpPos(w - 2, 40, 3, 40, 1, world), [3, 40], `${world.label}: t=1`);
    for (const [x, y] of [derecha, izquierda, abajo, arriba]) {
      assert.ok(x >= 0 && x < w && y >= 0 && y < h, `${world.label}: (${x}, ${y}) fuera del toro`);
    }
  }
});

test('arena Grande: 2998 → 4 interpola a ~1 y nunca a 1501 (bug real)', () => {
  const grande = { w: 3000, h: 2000 };
  // Camino corto: 2998 → 2999 → 3000 (borde) → 1 → 2 → 4. Recorrido total 6 px.
  const tabla = [
    [0, 2998],
    [0.25, 2999.5],
    [0.5, 1],
    [0.75, 2.5],
    [1, 4],
  ];
  for (const [t, esperado] of tabla) {
    const [x] = lerpPos(2998, 500, 4, 500, t, grande);
    assert.ok(x >= 0 && x < 3000, `t=${t}: fuera del mundo (${x})`);
    assert.ok(near(x, esperado, 0.01), `t=${t}: x=${x}, esperado ${esperado}`);
    assert.ok(Math.abs(x - 1501) > 1000, `t=${t}: x=${x} no debe caer en el punto del bug (1501)`);
    // La distancia toroidal al punto de partida nunca supera los 6 px del salto.
    assert.ok(torusDistance(2998, 500, x, 500, grande) <= 6.01, `t=${t}: salto largo en x=${x}`);
  }
});

test('arena Grande: pasar por x = 1800 no teletransporta a 0', () => {
  const grande = { w: 3000, h: 2000 };
  for (const t of [0, 0.2, 0.5, 0.8, 1]) {
    const [x] = lerpPos(1790, 900, 1810, 900, t, grande);
    assert.ok(x >= 1790 && x <= 1810, `t=${t}: x=${x} se salió del tramo`);
  }
  const [mid] = lerpPos(1790, 900, 1810, 900, 0.5, grande);
  assert.ok(near(mid, 1800, 0.01), `debe quedarse en 1800, obtenido ${mid}`);

  // La predicción tampoco envuelve ahí: misma velocidad, un paso de 60 fps.
  const pred = { x: 1799, y: 900, vx: 120, vy: 0, angle: 0, boostTimer: 0 };
  advancePrediction(pred, { rot: 0 }, 1 / 60, grande);
  assert.ok(pred.x > 1800 && pred.x < 1801, `predicción en 1800+: ${pred.x}`);

  // Y la corrección suave no salta: la verdad está al otro lado de 1800.
  correctPrediction(pred, { x: 1800.5, y: 900 }, 1 / 60, grande);
  assert.ok(pred.x > 1800 && pred.x < 1801, `corrección en 1800+: ${pred.x}`);
});

test('el respaldo clásico sigue siendo 1800×1200 (no muta el mundo real)', () => {
  const grande = { w: 3000, h: 2000 };
  const [sinMundo] = lerpPos(1790, 10, 1810, 10, 0.5, undefined); // sin mundo → respaldo
  assert.ok(near(sinMundo, 0, 0.01), 'con el respaldo clásico 1800 se envuelve (comportamiento antiguo)');
  const [conMundo] = lerpPos(1790, 10, 1810, 10, 0.5, grande);
  assert.ok(near(conMundo, 1800, 0.01), 'con el mundo del servidor no se envuelve');
  assert.deepEqual(grande, { w: 3000, h: 2000 }, 'el mundo pasado no se muta');
});

test('extrapolación acotada: el factor nunca se congela ni se dispara', () => {
  assert.equal(interpolationFactor(0, 100, 95 + 50), 0.5);
  assert.equal(interpolationFactor(0, 100, 0), 0, 'antes del colchón se queda en 0');
  assert.equal(interpolationFactor(0, 100, 500), 1.35, 'como mucho 1.35 de extrapolación');
  const iguales = interpolationFactor(100, 100, 100);
  assert.ok(Number.isFinite(iguales) && iguales >= 0, `snapshots con la misma marca no rompen (${iguales})`);
  assert.equal(iguales, 0, 'con marcas iguales el colchón deja el factor en 0');
});

test('simulación 60 fps con snapshots a 20 Hz: sin teletransportes al cruzar el borde', () => {
  const speed = 300; // px/s en horizontal
  const dt = 1 / 60;

  for (const world of WORLDS) {
    const { w, h } = world;
    const y = h / 2;
    // Verdad y predicción con la MISMA física: lo único que difiere es que el
    // servidor manda 20 Hz y el cliente corrige hacia el último snapshot.
    const truth = { x: w - 25, y, vx: speed, vy: 0, angle: 0, boostTimer: 0 };
    const pred = { x: truth.x, y, vx: truth.vx, vy: 0, angle: 0, boostTimer: 0 };
    const input = { rot: 0, thrust: false, brake: false, boost: false, fire: false };
    let camera = { x: pred.x, y: pred.y };
    let snap = { x: truth.x, y };
    let maxStep = 0;
    let maxError = 0;
    let previous = { ...pred };
    let cruzo = false;
    let xAnterior = pred.x;

    for (let frame = 0; frame < 180; frame++) {
      advancePrediction(truth, input, dt, world);
      if (frame % 3 === 0) snap = { x: truth.x, y: truth.y };

      advancePrediction(pred, input, dt, world);
      correctPrediction(pred, snap, dt, world);
      camera = followCamera(camera, pred, world, dt, false);

      const step = torusDistance(previous.x, previous.y, pred.x, pred.y, world);
      maxStep = Math.max(maxStep, step);
      maxError = Math.max(maxError, torusDistance(pred.x, pred.y, snap.x, snap.y, world));
      previous = { ...pred };
      if (Math.abs(pred.x - xAnterior) > w / 2) cruzo = true;
      xAnterior = pred.x;

      assert.ok(pred.x >= 0 && pred.x < w, `${world.label}: x=${pred.x} fuera del mundo`);
      assert.ok(camera.x >= 0 && camera.x < w && camera.y >= 0 && camera.y < h, `${world.label}: cámara fuera del mundo`);
      assert.ok(
        torusDistance(camera.x, camera.y, pred.x, pred.y, world) < 40,
        `${world.label}: la cámara se despegó de la nave`,
      );
    }

    // Un paso de 60 fps a 300 px/s son ~5 px: nada de cruzar media arena en un
    // fotograma (el bug daba saltos de ~1200-1500 px en arenas grandes).
    assert.ok(maxStep < 9, `${world.label}: salto máximo por fotograma ${maxStep.toFixed(2)} px`);
    assert.ok(maxStep > 3.5, `${world.label}: la simulación no avanzó (paso ${maxStep.toFixed(2)})`);
    // El error frente al último snapshot es solo el retraso de la corrección
    // suave: se mantiene acotado y jamás se acerca a media arena.
    assert.ok(
      maxError < Math.min(60, w / 20),
      `${world.label}: error máximo frente al servidor ${maxError.toFixed(2)} px (mundo ${w})`,
    );
    // La coordenada bruta SÍ cruza el borde (el toro envuelve), pero sin salto
    // visible: eso es exactamente lo que distingue el arreglo del bug.
    assert.equal(cruzo, true, `${world.label}: la simulación no llegó a cruzar el borde`);
  }
});

test('la corrección suave cruza el borde por el camino corto y converge', () => {
  const grande = { w: 3000, h: 2000 };
  const dt = 1 / 60;
  // Nave local en 2998 y verdad del servidor en 4: 6 px por el camino corto.
  const pred = { x: 2998, y: 1000, vx: 0, vy: 0, angle: 0, boostTimer: 0 };
  let anterior = 2998;
  for (let frame = 0; frame < 120; frame++) {
    correctPrediction(pred, { x: 4, y: 1000 }, dt, grande);
    const paso = torusDistance(anterior, 1000, pred.x, 1000, grande);
    assert.ok(paso < 2, `fotograma ${frame}: paso de ${paso.toFixed(2)} px (no debe haber salto)`);
    anterior = pred.x;
  }
  assert.ok(torusDistance(pred.x, 1000, 4, 1000, grande) < 0.5, `no converge: x=${pred.x}`);
});

test('la cámara de seguimiento acompaña el cruce por los cuatro bordes', () => {
  for (const world of WORLDS) {
    const { w, h } = world;
    for (const [from, to] of [
      [{ x: w - 12, y: h / 2 }, { x: 6, y: h / 2 }],       // derecha → izquierda
      [{ x: 12, y: h / 2 }, { x: w - 6, y: h / 2 }],       // izquierda → derecha
      [{ x: w / 2, y: h - 12 }, { x: w / 2, y: 6 }],       // abajo → arriba
      [{ x: w / 2, y: 12 }, { x: w / 2, y: h - 6 }],       // arriba → abajo
    ]) {
      let camera = { x: from.x, y: from.y };
      let previous = { ...camera };
      for (let frame = 0; frame < 90; frame++) {
        const k = (frame + 1) / 90;
        const [tx, ty] = lerpPos(from.x, from.y, to.x, to.y, k, world);
        camera = followCamera(camera, { x: tx, y: ty }, world, 1 / 60, false);
        const step = torusDistance(previous.x, previous.y, camera.x, camera.y, world);
        assert.ok(step < 60, `${world.label}: la cámara saltó ${step.toFixed(1)} px al cruzar`);
        previous = { ...camera };
      }
      const vista = followView(800, 600, camera, world, { zoom: 0.72 });
      assert.ok(vista.scale > 0, `${world.label}: escala inválida`);
    }
  }
});

test('predicción: boost, freno y tope de velocidad se conservan con el mundo real', () => {
  const grande = { w: 3000, h: 2000 };
  const dt = 1 / 60;

  // Freno desde velocidad alta: frena y no se pasa de largo.
  const braking = { x: 1500, y: 1000, vx: 200, vy: 0, angle: 0, boostTimer: 0 };
  const before = Math.hypot(braking.vx, braking.vy);
  for (let i = 0; i < 30; i++) advancePrediction(braking, { rot: 0, brake: true }, dt, grande);
  assert.ok(Math.hypot(braking.vx, braking.vy) < before * 0.5, 'el freno debe reducir la velocidad');

  // Boost: empuja más que el empuje normal y respeta el tope del boost.
  const normal = { x: 1500, y: 1000, vx: 0, vy: 0, angle: 0, boostTimer: 0 };
  const boosted = { x: 1500, y: 1000, vx: 0, vy: 0, angle: 0, boostTimer: SHIP.boostDuration };
  for (let i = 0; i < 60; i++) {
    advancePrediction(normal, { rot: 0, thrust: true }, dt, grande);
    advancePrediction(boosted, { rot: 0, thrust: true, boost: true }, dt, grande);
  }
  assert.ok(Math.hypot(boosted.vx, boosted.vy) > Math.hypot(normal.vx, normal.vy), 'el boost acelera más');
  assert.ok(Math.hypot(boosted.vx, boosted.vy) <= SHIP.boostMaxSpeed + 1e-6, 'tope de boost respetado');
  assert.ok(boosted.boostTimer < SHIP.boostDuration, 'el boost consume su cronómetro');

  // Un paso a través del borde envuelve con w/h reales.
  const crossing = { x: 2999, y: 1999, vx: 600, vy: 600, angle: 0, boostTimer: 0 };
  advancePrediction(crossing, { rot: 0, thrust: true }, dt, grande);
  assert.ok(crossing.x >= 0 && crossing.x < 3000, `x=${crossing.x}`);
  assert.ok(crossing.y >= 0 && crossing.y < 2000, `y=${crossing.y}`);
  assert.ok(crossing.x < 24 && crossing.y < 24, 'cruzó por el camino corto');
});

test('corrección: suave con error pequeño y salto en respawn', () => {
  const grande = { w: 3000, h: 2000 };
  const dt = 1 / 60;

  // Error pequeño: se corrige poco a poco, sin teletransporte.
  const pred = { x: 2990, y: 1000, vx: 0, vy: 0, angle: 0, boostTimer: 0 };
  const info = correctPrediction(pred, { x: 2996, y: 1000 }, dt, grande);
  assert.equal(info.snapped, false, 'un error de 6 px no puede snapear');
  assert.ok(pred.x > 2990 && pred.x <= 2996, `corrección progresiva (${pred.x})`);
  assert.ok(info.distance <= 6.001, 'la distancia debe medirse por el camino corto');

  // Respawn legítimo: la nave aparece al otro lado y se acepta el salto.
  const respawn = { x: 200, y: 300, vx: 0, vy: 0, angle: 0, boostTimer: 0 };
  const jump = correctPrediction(respawn, { x: 2400, y: 1700 }, dt, grande);
  assert.equal(jump.snapped, true, 'un error enorme debe snapear');
  assert.ok(near(respawn.x, 2400, 1e-9) && near(respawn.y, 1700, 1e-9), 'acepta la verdad del servidor');
});

test('ángulos y boca del cañón con el mundo real', () => {
  const grande = { w: 3000, h: 2000 };
  // Interpolación angular por el camino corto (±π).
  const giro = lerpAngle(Math.PI - 0.2, -Math.PI + 0.2, 0.5);
  const delta = Math.abs(Math.abs(giro) - Math.PI);
  assert.ok(delta < 1e-9 || near(giro, Math.PI, 1e-9), `giro corto: ${giro}`);

  // Boca del cañón: en w=3000 con la nave en x=2999 no se envuelve a 1800.
  const ship = { x: 2999, y: 1000, angle: 0 };
  const [mx, my] = muzzlePoint(ship, grande, 20);
  assert.ok(near(mx, 19, 1e-9), `boca esperada ~19, obtenida ${mx}`);
  assert.ok(near(my, 1000, 1e-9), 'la boca no cambia de y');

  // Sin mundo (respaldo) se mantiene el comportamiento clásico.
  const [cx] = muzzlePoint({ x: 1795, y: 10, angle: 0 }, undefined, 20);
  assert.ok(cx < 1800 && near(cx, 15, 1e-9), `respaldo clásico: ${cx}`);
});

test('el mundo clásico sigue interpolando exactamente igual que antes', () => {
  // Regresión: con 1800×1200 los valores esperados son los del cálculo clásico.
  const esperado = [
    [0, 1790, 1190],
    [0.3, 1796, 1196],
    [0.5, 0, 0],
    [0.7, 4, 4],
    [1, 10, 10],
  ];
  for (const [t, ex, ey] of esperado) {
    const [x, y] = lerpPos(1790, 1190, 10, 10, t, CLASSIC);
    assert.ok(near(x, ex, 0.01), `t=${t}: x=${x} ≠ ${ex}`);
    assert.ok(near(y, ey, 0.01), `t=${t}: y=${y} ≠ ${ey}`);
  }
  // Y el mismo tramo en una arena Grande NO se envuelve al llegar a 1800.
  const grande = { w: 3000, h: 2000 };
  const [xGrande, yGrande] = lerpPos(1790, 1190, 1810, 1210, 0.5, grande);
  assert.ok(near(xGrande, 1800, 0.01), `Grande: x=${xGrande} (no debe envolver a 0)`);
  assert.ok(near(yGrande, 1200, 0.01), `Grande: y=${yGrande} (no debe envolver a 0)`);
});
