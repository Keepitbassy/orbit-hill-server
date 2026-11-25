// Pruebas de la geometría de la Ciudadela: shared/battlefield.js
//
// Cubre el contrato fijo (BATTLEFIELDS, sanitizeBattlefield, buildBattlefield,
// coverContact, segmentBlocked) sobre las CUATRO arenas y varias semillas:
//   · arquitectura urbana original: patio, pabellón, rutas laterales, jardín,
//     reactor, balcones y mirador;
//   · 20-24 coberturas rectangulares simétricas, sin solapes y con pasillos
//     transitables (hueco ≥ 2·SHIP.r + colchón o unión de muro);
//   · pasillo abierto entre spawns opuestos y hasta cada weapon pad (BFS real
//     con el radio de la nave);
//   · colina: centro inicial libre y reserva de posiciones con centro
//     transitable y varios movimientos de 320+ unidades.
// Nada de regex sobre el código ni snapshots: se mide la geometría de verdad.

import test from 'node:test';
import assert from 'node:assert/strict';

import { ARENAS, HILL, SHIP, WORLD } from '../../shared/constants.js';
import { hillBounds, hillMinDistance } from '../../shared/rules.js';
import { torusDistance } from '../../shared/physics.js';
import {
  BATTLEFIELDS,
  battlefieldHillSpots,
  buildBattlefield,
  coverContact,
  coverSurfaceDistance,
  pointInCover,
  resolveCoverContacts,
  sanitizeBattlefield,
  segmentBlocked,
} from '../../shared/battlefield.js';

const ARENA_LIST = Object.entries(ARENAS).map(([name, a]) => ({ name, world: { w: a.w, h: a.h }, k: a.w / 1800 }));
const SEEDS = [1, 2, 7, 4242];
const TOUCH = 14;          // unión de muro (esquina): los rects se tocan
const MIN_CORRIDOR = 74;   // 2·SHIP.r (26) + colchón generoso (48)

/** Caja del rectángulo (soporta círculos legacy devolviendo null). */
function box(c) {
  if (!(c.w > 0 && c.h > 0)) return null;
  return { x0: c.x - c.w / 2, y0: c.y - c.h / 2, x1: c.x + c.w / 2, y1: c.y + c.h / 2 };
}

/** Hueco entre dos rectángulos: -1 si solapan, si no la distancia mínima. */
function gap(a, b) {
  const A = box(a);
  const B = box(b);
  if (!A || !B) return Infinity;
  if (A.x0 < B.x1 && B.x0 < A.x1 && A.y0 < B.y1 && B.y0 < A.y1) return -1;
  const dx = Math.max(B.x0 - A.x1, A.x0 - B.x1, 0);
  const dy = Math.max(B.y0 - A.y1, A.y0 - B.y1, 0);
  return Math.hypot(dx, dy);
}

/** BFS del espacio libre (toro) con un disco de radio `r`. */
function reachable(covers, world, r, from, targets, step = 8) {
  const cols = Math.max(2, Math.round(world.w / step));
  const rows = Math.max(2, Math.round(world.h / step));
  const free = new Uint8Array(cols * rows);
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const x = (i + 0.5) * step;
      const y = (j + 0.5) * step;
      let ok = true;
      for (const c of covers) {
        if (coverSurfaceDistance(x, y, c, world) < r) { ok = false; break; }
      }
      free[i * rows + j] = ok ? 1 : 0;
    }
  }
  const seen = new Uint8Array(cols * rows);
  const start = Math.floor(from.x / step) * rows + Math.floor(from.y / step);
  if (!free[start]) return { ok: false, visited: 0, seen, cols, rows, step };
  const queue = [start];
  seen[start] = 1;
  let visited = 0;
  while (queue.length) {
    const idx = queue.pop();
    visited += 1;
    const i = Math.floor(idx / rows);
    const j = idx % rows;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = (i + di + cols) % cols;
      const nj = (j + dj + rows) % rows;
      const n = ni * rows + nj;
      if (seen[n] || !free[n]) continue;
      seen[n] = 1;
      queue.push(n);
    }
  }
  const inReach = (p) => {
    const i = Math.floor(p.x / step);
    const j = Math.floor(p.y / step);
    return seen[i * rows + j] === 1;
  };
  return { ok: targets.every(inReach), visited, seen, cols, rows, step, inReach };
}

// ───────────────────────────────────────────────────────────── catálogo

test('el catálogo declara orbit y citadel y saneado descarta lo raro', () => {
  const ids = BATTLEFIELDS.map((b) => b.id);
  assert.deepEqual(ids, ['orbit', 'citadel', 'bumpers', 'vortice', 'deriva', 'encoge']);
  for (const b of BATTLEFIELDS) assert.equal(typeof b.label, 'string');
  assert.equal(sanitizeBattlefield('citadel'), 'citadel');
  assert.equal(sanitizeBattlefield('orbit'), 'orbit');
  for (const bad of [null, undefined, '', 'CITADEL', 'nope', 3, {}, []]) {
    assert.equal(sanitizeBattlefield(bad), null, `debe rechazar ${JSON.stringify(bad)}`);
  }
});

test('orbit conserva la forma completa pero VACÍA (el backend usa coverLayout)', () => {
  for (const { world } of ARENA_LIST) {
    const fb = buildBattlefield('orbit', world, 9);
    assert.equal(fb.id, 'orbit');
    assert.deepEqual(fb.covers, []);
    assert.deepEqual(fb.zones, []);
    assert.deepEqual(fb.pads, []);
    for (const [team, s] of Object.entries(fb.spawns)) {
      assert.ok(s.x > 0 && s.x < world.w, `${team} dentro del mundo`);
      assert.ok(s.y > 0 && s.y < world.h);
    }
  }
});

test('un id inválido cae al respaldo orbit sin lanzar', () => {
  const fb = buildBattlefield('no-existe', { w: 1800, h: 1200 }, 1);
  assert.equal(fb.id, 'orbit');
  assert.deepEqual(fb.covers, []);
  const missing = buildBattlefield('citadel', null, 1);
  assert.equal(missing.id, 'citadel');
  assert.ok(missing.covers.length >= 20, 'mundo ausente usa el mundo clásico como respaldo');
});

// ───────────────────────────────────────────────────── edificios y zonas

test('la Ciudadela está completa en las 4 arenas: 24 coberturas y 10 zonas', () => {
  for (const { name, world, k } of ARENA_LIST) {
    const fb = buildBattlefield('citadel', world, 1);
    assert.equal(fb.id, 'citadel');
    assert.ok(fb.covers.length >= 20 && fb.covers.length <= 24, `${name}: ${fb.covers.length} coberturas (20-24)`);
    assert.equal(fb.covers.length, 24, `${name}: reparto completo`);
    assert.equal(fb.zones.length, 10, `${name}: 10 zonas de piso`);
    assert.ok(fb.pads.length >= 3, `${name}: al menos 3 weapon pads`);
    assert.ok(fb.zones.every((z) => typeof z.label === 'string' && z.label.length > 0), 'zonas con nombre legible');
    assert.ok(fb.zones.every((z) => z.w > 0 && z.h > 0), 'zonas con tamaño');
    for (const zone of fb.zones) {
      assert.ok(zone.x >= 0 && zone.y >= 0 && zone.x + zone.w <= world.w + 1e-9 && zone.y + zone.h <= world.h + 1e-9,
        `${name}: zona ${zone.id} dentro del mundo`);
    }
    assert.ok(fb.zones.some((z) => z.id === 'courtyard'), 'patio superior');
    assert.ok(fb.zones.some((z) => z.id === 'pavilion'), 'pabellón central');
    assert.ok(fb.zones.some((z) => z.id === 'garden'), 'jardín');
    assert.ok(fb.zones.some((z) => z.id === 'reactor'), 'reactor');
    assert.ok(fb.zones.filter((z) => z.id.startsWith('balcony')).length >= 2, 'balcones inferiores');
    assert.ok(fb.zones.some((z) => z.id === 'overlook'), 'mirador inferior');
    assert.ok(fb.zones.filter((z) => z.id.startsWith('lane')).length >= 2, 'rutas laterales');
    // Cobertura: rectángulos con hp por tipo y radio envolvente coherente.
    for (const c of fb.covers) {
      assert.ok(c.w > 0 && c.h > 0, 'cobertura rectangular');
      assert.ok(['wall', 'block'].includes(c.kind), `kind válido (${c.key})`);
      assert.equal(c.hp, c.kind === 'wall' ? 640 : 320, `hp de ${c.key}`);
      assert.equal(c.maxHp, c.hp);
      assert.ok(Math.abs(c.r - Math.hypot(c.w, c.h) / 2) < 1e-9, 'r es el radio envolvente');
      assert.ok(c.x - c.w / 2 >= 20 * k && c.y - c.h / 2 >= 20 * k, `${c.key} con margen al muro`);
      assert.ok(c.x + c.w / 2 <= world.w - 20 * k && c.y + c.h / 2 <= world.h - 20 * k, `${c.key} con margen al muro`);
    }
    assert.ok(fb.covers.filter((c) => c.kind === 'wall').length >= 6, 'paredes anchas resistentes');
    assert.ok(fb.covers.filter((c) => c.kind === 'block').length >= 6, 'bloques de cobertura');
  }
});

test('los weapon pads son sniper arriba, boomer abajo y humo lateral', () => {
  for (const { name, world } of ARENA_LIST) {
    const fb = buildBattlefield('citadel', world, 1);
    const byType = (t) => fb.pads.filter((p) => p.type === t);
    assert.equal(byType('sniper').length, 1, `${name}: un pad de francotirador`);
    assert.equal(byType('boomer').length, 1, `${name}: un pad de boomer`);
    assert.equal(byType('smoke').length, 2, `${name}: dos pads de humo laterales`);
    const sniper = byType('sniper')[0];
    const boomer = byType('boomer')[0];
    assert.ok(sniper.y < world.h * 0.4, `${name}: sniper en el patio superior`);
    assert.ok(boomer.y > world.h * 0.7, `${name}: boomer en el mirador inferior`);
    for (const p of byType('smoke')) {
      assert.ok(p.x < world.w * 0.4 || p.x > world.w * 0.6, `${name}: humo en los laterales`);
      assert.ok(Math.abs(p.y - world.h * 0.5) < world.h * 0.3, `${name}: humo en la banda media`);
    }
    // Ningún pad solapa una cobertura (el icono cae en suelo limpio).
    for (const p of fb.pads) {
      for (const c of fb.covers) {
        assert.ok(coverSurfaceDistance(p.x, p.y, c, world) >= SHIP.radius + 20,
          `${name}: pad ${p.id} no solapa ${c.key}`);
      }
    }
  }
});

test('los spawns opuestos caen en jardín y reactor, con hueco de aparición', () => {
  for (const { name, world, k } of ARENA_LIST) {
    const fb = buildBattlefield('citadel', world, 1);
    const garden = fb.zones.find((z) => z.id === 'garden');
    const reactor = fb.zones.find((z) => z.id === 'reactor');
    const inside = (z, p) => p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h;
    assert.ok(inside(garden, fb.spawns.cyan), `${name}: spawn cyan en el jardín`);
    assert.ok(inside(reactor, fb.spawns.coral), `${name}: spawn coral en el reactor`);
    assert.ok(fb.spawns.cyan.x < fb.spawns.coral.x, `${name}: spawns opuestos`);
    for (const team of ['cyan', 'coral']) {
      const s = fb.spawns[team];
      for (const c of fb.covers) {
        assert.ok(coverSurfaceDistance(s.x, s.y, c, world) >= 100 * k,
          `${name}: spawn ${team} despejado respecto a ${c.key}`);
      }
    }
  }
});

// ─────────────────────────────────────────────────── simetría y pasillos

test('la geometría es simétrica (espejo exacto) y determinista por semilla', () => {
  for (const { name, world } of ARENA_LIST) {
    for (const seed of SEEDS) {
      const fb = buildBattlefield('citadel', world, seed);
      for (const c of fb.covers) {
        const mirrored = fb.covers.find((o) => o !== c && Math.abs(o.x - (world.w - c.x)) < 1e-6 && Math.abs(o.y - c.y) < 1e-6);
        assert.ok(mirrored, `${name}: ${c.key} tiene su espejo`);
        assert.equal(mirrored.kind, c.kind);
        assert.ok(Math.abs(mirrored.w - c.w) < 1e-9 && Math.abs(mirrored.h - c.h) < 1e-9, 'misma huella');
        assert.equal(mirrored.variant, c.variant, 'adorno simétrico');
        assert.notEqual(mirrored.key, c.key, 'cada mitad tiene su propia clave');
        assert.ok(mirrored.side !== c.side, 'una cobertura por lado');
      }
      // Repetir la llamada da exactamente la misma geometría.
      const again = buildBattlefield('citadel', world, seed);
      assert.deepEqual(again.covers, fb.covers, `${name} seed ${seed}: determinista`);
      assert.deepEqual(again.zones, fb.zones);
      assert.deepEqual(again.pads, fb.pads);
      assert.deepEqual(again.spawns, fb.spawns);
    }
  }
});

test('no hay solapes: cada hueco es un pasillo (>2·SHIP.r+colchón) o una esquina de muro', () => {
  for (const { name, world, k } of ARENA_LIST) {
    for (const seed of SEEDS) {
      const fb = buildBattlefield('citadel', world, seed);
      let tightest = Infinity;
      for (let i = 0; i < fb.covers.length; i++) {
        for (let j = i + 1; j < fb.covers.length; j++) {
          const d = gap(fb.covers[i], fb.covers[j]);
          assert.ok(d >= 0, `${name}: ${fb.covers[i].key} y ${fb.covers[j].key} no se solapan (${d})`);
          if (d > TOUCH * k) {
            assert.ok(d >= MIN_CORRIDOR * k - 1e-6, `${name}: hueco de ${d.toFixed(1)} entre ${fb.covers[i].key} y ${fb.covers[j].key} (mínimo ${(MIN_CORRIDOR * k).toFixed(1)})`);
            tightest = Math.min(tightest, d);
          }
        }
      }
      assert.ok(Number.isFinite(tightest), `${name}: hay pasillos medidos`);
      // El pasillo más estrecho nunca baja del diámetro de la nave con colchón.
      assert.ok(tightest >= MIN_CORRIDOR * k - 1e-6, `${name}: pasillo más estrecho ${tightest.toFixed(1)}`);
    }
  }
});

test('el camino spawn→spawn y spawn→cada pad está abierto con el radio de la nave', () => {
  for (const { name, world, k } of ARENA_LIST) {
    const fb = buildBattlefield('citadel', world, 1);
    const radius = (SHIP.radius + 12) * k;
    const targets = [fb.spawns.coral, ...fb.pads];
    const res = reachable(fb.covers, world, radius, fb.spawns.cyan, targets);
    assert.ok(res.ok, `${name}: hay ruta transitable a todos los objetivos (radio ${radius.toFixed(1)})`);
    assert.ok(res.visited > 200, `${name}: amplia zona transitable (${res.visited} celdas)`);
  }
});

test('el centro de la colina está abierto y hay reserva de posiciones transitables', () => {
  for (const { name, world } of ARENA_LIST) {
    const fb = buildBattlefield('citadel', world, 1);
    const center = { x: world.w / 2, y: world.h / 2 };
    // Política Ciudadela: la colina puede englobar coberturas, pero su centro
    // debe ser transitable y el disco no debe nacer dentro de una pared.
    for (const c of fb.covers) {
      assert.equal(coverContact(center.x, center.y, SHIP.radius + 12, c, world), null, `${name}: centro de colina libre de ${c.key}`);
      assert.ok(coverSurfaceDistance(center.x, center.y, c, world) >= HILL.radius + 40,
        `${name}: colina inicial holgada respecto a ${c.key}`);
    }
    const spots = battlefieldHillSpots(world, { max: 8 });
    assert.ok(spots.length >= 4, `${name}: reserva de posiciones de colina (${spots.length})`);
    const bounds = hillBounds(world, HILL.radius);
    for (const s of spots) {
      assert.ok(s.x >= bounds.minX - 1e-9 && s.x <= bounds.maxX + 1e-9, `${name}: spot dentro de límites (x)`);
      assert.ok(s.y >= bounds.minY - 1e-9 && s.y <= bounds.maxY + 1e-9, `${name}: spot dentro de límites (y)`);
      for (const c of fb.covers) {
        assert.equal(coverContact(s.x, s.y, SHIP.radius + 12, c, world), null,
          `${name}: centro de colina en (${s.x.toFixed(0)},${s.y.toFixed(0)}) transitable respecto a ${c.key}`);
      }
    }
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        const d = torusDistance(spots[i].x, spots[i].y, spots[j].x, spots[j].y, world);
        assert.ok(d >= HILL.radius + 40, `${name}: posiciones separadas (${d.toFixed(0)})`);
      }
    }
  }
});

test('la colina puede rotar 320+ unidades en clásica y amplia sin pisar un centro ocupado', () => {
  const minDist = hillMinDistance({ w: ARENA_LIST[0].world.w, h: ARENA_LIST[0].world.h });
  assert.equal(minDist, 320, 'la separación mínima por defecto sigue intacta');
  for (const { name, world } of ARENA_LIST.slice(0, 2)) {
    const fb = buildBattlefield('citadel', world, 3);
    const spots = battlefieldHillSpots(world, { max: 8 });
    const moves = [{ x: world.w / 2, y: world.h / 2 }, ...spots];
    // Varios movimientos encadenados: desde cada posición existe otra a ≥320.
    for (const from of moves) {
      const next = spots.find((s) => torusDistance(s.x, s.y, from.x, from.y, world) >= minDist);
      assert.ok(next, `${name}: hay destino de colina a ≥${minDist} desde (${from.x.toFixed(0)},${from.y.toFixed(0)})`);
      for (const c of fb.covers) {
        assert.equal(coverContact(next.x, next.y, SHIP.radius + 12, c, world), null, `${name}: destino transitable`);
      }
    }
    // Cadena de 4 saltos real: nunca se queda sin destino limpio.
    let prev = moves[0];
    for (let hop = 0; hop < 4; hop++) {
      const next = spots.find((s) => torusDistance(s.x, s.y, prev.x, prev.y, world) >= minDist);
      assert.ok(next, `${name}: salto ${hop + 1}`);
      prev = next;
    }
  }
});

// ──────────────────────────────────────────────────────────── colisión

test('coverContact resuelve círculos legacy y rectángulos axis-aligned', () => {
  const world = { w: 1000, h: 800 };
  const circle = { id: 'c', x: 500, y: 400, r: 60 };
  // Fuera de alcance
  assert.equal(coverContact(500 + 60 + SHIP.radius + 1, 400, SHIP.radius, circle, world), null);
  // Justo tocando por la derecha
  const right = coverContact(500 + 60 + SHIP.radius - 4, 400, SHIP.radius, circle, world);
  assert.ok(right && right.nx > 0.99 && Math.abs(right.ny) < 1e-6, 'empuja hacia +x');
  assert.ok(Math.abs(right.depth - 4) < 1e-6, 'profundidad exacta');
  // Centro exacto: dirección estable (nunca NaN)
  const atCenter = coverContact(500, 400, SHIP.radius, circle, world);
  assert.ok(atCenter && Number.isFinite(atCenter.nx) && atCenter.depth === SHIP.radius + 60);

  const rect = { id: 'r', x: 400, y: 300, w: 200, h: 80, r: Math.hypot(200, 80) / 2 };
  // Cara este: el cuerpo está a la derecha del rectángulo.
  const east = coverContact(400 + 100 + SHIP.radius - 5, 300, SHIP.radius, rect, world);
  assert.ok(east && Math.abs(east.nx - 1) < 1e-6 && Math.abs(east.ny) < 1e-6, 'cara este');
  assert.ok(Math.abs(east.depth - 5) < 1e-6);
  // Cara oeste
  const west = coverContact(400 - 100 - SHIP.radius + 7, 300, SHIP.radius, rect, world);
  assert.ok(west && Math.abs(west.nx + 1) < 1e-6, 'cara oeste');
  // Cara norte (y menor)
  const north = coverContact(400, 300 - 40 - SHIP.radius + 3, SHIP.radius, rect, world);
  assert.ok(north && Math.abs(north.ny + 1) < 1e-6, 'cara norte');
  // Cara sur
  const south = coverContact(400, 300 + 40 + SHIP.radius - 3, SHIP.radius, rect, world);
  assert.ok(south && Math.abs(south.ny - 1) < 1e-6, 'cara sur');
  // Esquina sudeste: normal diagonal (fuera de las dos caras a la vez)
  const corner = coverContact(400 + 105, 300 + 45, SHIP.radius, rect, world);
  assert.ok(corner && corner.nx > 0 && corner.ny > 0, 'normal de esquina');
  assert.ok(Math.abs(corner.depth - (SHIP.radius - Math.hypot(5, 5))) < 1e-6, 'profundidad de esquina');
  // Centro dentro: sale por la cara más cercana (aquí norte, 40 < 100)
  const inside = coverContact(400, 300 - 30, SHIP.radius, rect, world);
  assert.ok(inside && Math.abs(inside.ny + 1) < 1e-6 && Math.abs(inside.depth - (SHIP.radius + 10)) < 1e-6);
  // Muy lejos / datos sucios
  assert.equal(coverContact(0, 0, SHIP.radius, rect, world), null);
  assert.equal(coverContact(0, 0, SHIP.radius, null, world), null);
  assert.equal(coverContact(NaN, 0, SHIP.radius, rect, world), null);
  assert.equal(coverContact(0, 0, SHIP.radius, { x: NaN, y: 0, r: 10 }, world), null);
  assert.equal(coverContact(0, 0, SHIP.radius, { x: 0, y: 0 }, world), null, 'cobertura sin forma');
});

test('coverContact y coverSurfaceDistance son toroidales (el atajo por el borde cuenta)', () => {
  const world = { w: 1000, h: 800 };
  const wall = { id: 'w', x: 6, y: 400, w: 20, h: 200, r: Math.hypot(20, 200) / 2 };
  // El muro ocupa [-4,16]: una nave a 6 unidades por el lado oeste (990) está
  // pegada a su cara oeste, no a 984 de distancia.
  const hit = coverContact(990, 400, SHIP.radius, wall, world);
  assert.ok(hit, 'contacto cruzando el borde');
  assert.ok(Math.abs(hit.nx + 1) < 1e-6, 'empuja alejándose del muro');
  assert.ok(Math.abs(hit.depth - 7) < 1e-6, 'profundidad 13 + 6 de solape');
  assert.ok(Math.abs(coverSurfaceDistance(990, 400, wall, world) - 6) < 1e-6, 'distancia corta del toro');
  // Resolver el contacto deja la nave justo fuera del muro.
  const res = resolveCoverContacts(990, 400, SHIP.radius, [wall], world);
  assert.equal(coverContact(res.x, res.y, SHIP.radius, wall, world), null);
  assert.ok(Math.abs(res.x - 983) < 1e-6, 'sale hacia el oeste (13 de radio + 6 de solape)');
  assert.equal(pointInCover(6, 400, wall, world), true);
  assert.equal(pointInCover(990, 400, wall, world), false);
});

test('resolveCoverContacts saca el cuerpo del muro y mantiene el contacto más profundo', () => {
  const world = { w: 1000, h: 800 };
  const rect = { id: 'r', x: 400, y: 300, w: 120, h: 120, r: Math.hypot(120, 120) / 2 };
  const res = resolveCoverContacts(400, 300, SHIP.radius, [rect], world);
  assert.equal(res.hits, 1);
  assert.ok(res.depth > 0);
  assert.equal(coverContact(res.x, res.y, SHIP.radius, rect, world), null, 'queda fuera del muro');
  const clean = resolveCoverContacts(900, 700, SHIP.radius, [rect], world);
  assert.deepEqual({ x: clean.x, y: clean.y, hits: clean.hits }, { x: 900, y: 700, hits: 0 });
  assert.deepEqual(resolveCoverContacts(0, 0, 10, null, world), { x: 0, y: 0, nx: 0, ny: 0, depth: 0, hits: 0 });
});

// ─────────────────────────────────────────────────────── línea / segmentos

test('segmentBlocked detecta círculos, rectángulos y coberturas degeneradas', () => {
  const world = { w: 1000, h: 800 };
  const wall = { id: 'w', x: 500, y: 400, w: 24, h: 240, r: Math.hypot(24, 240) / 2 };
  const rock = { id: 'r', x: 400, y: 200, r: 50 };
  const cloud = { x: 600, y: 600, r: 145 }; // las nubes son círculos sin hp

  assert.equal(segmentBlocked(300, 400, 700, 400, [wall], world), true, 'el muro corta la línea');
  assert.equal(segmentBlocked(300, 700, 700, 700, [wall], world), false, 'por debajo del muro pasa');
  assert.equal(segmentBlocked(400, 200, 400, 600, [wall], world), false, 'el muro no llega tan al oeste');
  assert.equal(segmentBlocked(300, 200, 700, 200, [rock], world), true, 'la roca bloquea');
  assert.equal(segmentBlocked(300, 260, 700, 260, [rock], world), false, 'fuera del radio de la roca pasa');
  assert.equal(segmentBlocked(300, 600, 700, 600, [cloud], world), true, 'la nube de humo oculta la línea');
  assert.equal(segmentBlocked(300, 200, 700, 200, [cloud], world), false, 'fuera del humo no bloquea');
  assert.equal(segmentBlocked(100, 100, 400, 300, [], world), false, 'sin coberturas nunca bloquea');
  assert.equal(segmentBlocked(100, 100, 400, 300, null, world), false);
  assert.equal(segmentBlocked(100, 100, 400, 300, [{ x: 250, y: 200, w: -3, h: -4 }], world), false, 'cobertura degenerada');
  assert.equal(segmentBlocked(100, 100, 400, 300, [{ x: NaN, y: 2, r: 40 }], world), false, 'cobertura con datos sucios');

  // Sin tunneling: segmentos largos (justo por debajo del atajo del toro).
  assert.equal(segmentBlocked(0, 400, 499, 400, [wall], world), true, 'segmento larguísimo');
  assert.equal(segmentBlocked(500, 0, 500, 399, [wall], world), true, 'segmento vertical largo');
  assert.equal(segmentBlocked(0, 400, 3, 400, [wall], world), false, 'segmento corto lejos del muro');
});

test('segmentBlocked usa SIEMPRE el camino corto del toro', () => {
  const world = { w: 1000, h: 800 };
  const wrapWall = { id: 'wrap', x: 999, y: 400, w: 30, h: 300, r: Math.hypot(30, 300) / 2 };
  const centerWall = { id: 'mid', x: 500, y: 400, w: 30, h: 300, r: Math.hypot(30, 300) / 2 };
  // De 20 a 880 el atajo va hacia atrás (cruzando el borde oeste).
  assert.equal(segmentBlocked(20, 400, 880, 400, [wrapWall], world), true, 'bloquea por el atajo del borde');
  assert.equal(segmentBlocked(20, 400, 880, 400, [centerWall], world), false, 'el muro central NO está en el atajo');
  assert.equal(segmentBlocked(880, 400, 20, 400, [centerWall], world), false, 'el atajo es el mismo en ambos sentidos');
  // A distancia corta el muro central sí bloquea.
  assert.equal(segmentBlocked(300, 400, 700, 400, [centerWall], world), true, 'camino corto por el centro');
  assert.equal(segmentBlocked(40, 60, 60, 80, [{ x: 900, y: 700, r: 20 }], world), false, 'el atajo no inventa bloqueos');
  // El atajo del toro cruza el borde en vertical también.
  assert.equal(segmentBlocked(300, 20, 300, 780, [{ x: 300, y: 799, w: 200, h: 30 }], world), true, 'atajo vertical por el borde');
});

test('segmentBlocked trata los segmentos de longitud cero como test de punto', () => {
  const world = { w: 1000, h: 800 };
  const rect = { id: 'r', x: 500, y: 400, w: 120, h: 80, r: Math.hypot(120, 80) / 2 };
  const circle = { id: 'c', x: 200, y: 200, r: 40 };
  assert.equal(segmentBlocked(500, 400, 500, 400, [rect], world), true, 'punto dentro del rectángulo');
  assert.equal(segmentBlocked(500, 460, 500, 460, [rect], world), false, 'punto fuera (borde sur a 40)');
  assert.equal(segmentBlocked(200, 200, 200, 200, [circle], world), true, 'punto dentro del círculo');
  assert.equal(segmentBlocked(200, 245, 200, 245, [circle], world), false);
  // Punto justo en el borde del toro, a un paso del rectángulo.
  const edge = { id: 'e', x: 999, y: 100, w: 40, h: 60, r: 36 };
  assert.equal(segmentBlocked(1, 100, 1, 100, [edge], world), true, 'el punto cae dentro por el toro');
  assert.equal(segmentBlocked(30, 100, 30, 100, [edge], world), false);
  assert.equal(segmentBlocked(NaN, 0, 10, 10, [rect], world), false, 'entrada no finita no bloquea');
  for (const bad of [null, undefined, 'x', 3, {}]) {
    assert.equal(segmentBlocked(0, 0, 10, 10, bad, world), false);
  }
});

test('segmentBlocked coincide con la colisión real en las coberturas del mapa', () => {
  const world = { w: 1800, h: 1200 };
  const fb = buildBattlefield('citadel', world, 1);
  const wall = fb.covers.find((c) => c.key === 'wall-pav-w');
  // Dos puntos a los lados opuestos del muro: la línea los cruza.
  const left = { x: wall.x - wall.w / 2 - 30, y: wall.y };
  const right = { x: wall.x + wall.w / 2 + 30, y: wall.y };
  assert.equal(segmentBlocked(left.x, left.y, right.x, right.y, fb.covers, world), true);
  // El corredor del pabellón (y ≈ 450) está limpio de lado a lado.
  assert.equal(segmentBlocked(500, 450, 1300, 450, fb.covers, world), false, 'el corredor del pabellón está limpio');
  // La ruta oeste sube del jardín al patio sin muros de por medio.
  assert.equal(segmentBlocked(fb.spawns.cyan.x, fb.spawns.cyan.y, 355, 250, fb.covers, world), false, 'jardín→ruta oeste');
  // En cambio la línea recta del centro al spawn sí la corta el muro del
  // pabellón: la arquitectura obliga a rodearlo (el BFS lo demuestra arriba).
  assert.equal(segmentBlocked(900, 600, fb.spawns.cyan.x, fb.spawns.cyan.y, fb.covers, world), true, 'el pabellón obliga a rodear');
  assert.equal(segmentBlocked(900, 560, 900, 640, fb.covers, world), false, 'la colina no tiene muros dentro');
});

test('las coberturas de la Ciudadela heredan la colisión circular legacy en orbit', () => {
  // Un mapa orbit no trae coberturas propias: aquí se comprueba que el mismo
  // contrato sirve para los círculos legacy de 6 campos.
  const world = { w: 1800, h: 1200 };
  const legacy = [{ id: 1, x: 600, y: 600, r: 62, hp: 320, maxHp: 320 }];
  assert.ok(coverContact(600 + 62 + 10, 600, SHIP.radius, legacy[0], world));
  assert.equal(coverContact(600 + 62 + SHIP.radius + 1, 600, SHIP.radius, legacy[0], world), null, 'nunca más allá del diámetro');
  const res = resolveCoverContacts(600 + 62, 600, SHIP.radius, legacy, world);
  assert.ok(Math.abs(torusDistance(res.x, res.y, 600, 600, world) - (62 + SHIP.radius)) < 1e-6,
    'el círculo legacy se resuelve a distancia de contacto exacta');
  assert.equal(segmentBlocked(600, 400, 600, 800, legacy, world), true, 'y bloquea la línea');
  assert.equal(segmentBlocked(600, 400, 600, 520, legacy, world), false);
});

test('las posiciones de colina y el centro respetan el mundo clásico por defecto', () => {
  const spotsDefault = battlefieldHillSpots();
  assert.ok(spotsDefault.length >= 4, 'sin argumentos usa el mundo clásico y respaldo');
  for (const s of spotsDefault) {
    assert.ok(s.x > 0 && s.x < WORLD.w && s.y > 0 && s.y < WORLD.h);
  }
  const citadel = battlefieldHillSpots({ w: 1800, h: 1200 }, { clearance: HILL.radius + HILL.margin });
  assert.ok(citadel.length <= 6, 'el criterio estricto devuelve menos sitios');
  for (const s of citadel) {
    assert.ok(s.slack >= HILL.radius + HILL.margin - 1e-9, 'holgura declarada coherente');
  }
});
