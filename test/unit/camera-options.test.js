// Opciones de cámara y contrato de mundo del servidor: presets de zoom con
// lectura en español, tamaños de sala, ajuste de colina, persistencia
// individual en localStorage, respaldo WORLD/HILL y aviso de la próxima colina.
// Comprueba además que nada muta las constantes compartidas.

import test from 'node:test';
import assert from 'node:assert/strict';

import * as C from '../../public/js/camera-options.js';
import {
  DEFAULT_HILL, DEFAULT_WORLD, HILL_WARN_SECONDS, fallbackHillRadius, hillTarget, hillTimerText,
  normalizeHill, normalizeSettings, normalizeWorld, sameConfig, sameWorld, viewConfig,
} from '../../public/js/worldview.js';
import { HILL, WORLD } from '../../shared/constants.js';

function memStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

test('el zoom es exactamente .55/.72/1/1.25 con lectura en español', () => {
  assert.deepEqual(C.ZOOM_VALUES, [0.55, 0.72, 1, 1.25]);
  assert.deepEqual(C.ZOOM_PRESETS.map((p) => p.label), ['Lejos', 'Medio', 'Cerca', 'Muy cerca']);
  assert.equal(C.zoomLabel(0.55), 'Lejos');
  assert.equal(C.zoomLabel(0.72), 'Medio');
  assert.equal(C.zoomLabel(1), 'Cerca');
  assert.equal(C.zoomLabel(1.25), 'Muy cerca');
  // Valores raros se ajustan al preset válido más cercano.
  assert.equal(C.normalizeZoom(0.9), 1);
  assert.equal(C.normalizeZoom('0.6'), 0.55);
  assert.equal(C.normalizeZoom(99), 1.25);
  assert.equal(C.normalizeZoom('basura'), C.DEFAULT_ZOOM);
  assert.equal(C.normalizeZoom(undefined), C.DEFAULT_ZOOM);
  assert.ok(C.ZOOM_VALUES.includes(C.DEFAULT_ZOOM));
  assert.equal(C.zoomPreset(NaN), null);
});

test('los modos de cámara son independientes del input y tienen lectura propia', () => {
  assert.deepEqual(C.CAMERA_MODES, ['overview', 'follow']);
  assert.equal(C.normalizeCameraMode('follow'), 'follow');
  assert.equal(C.normalizeCameraMode('overview'), 'overview');
  assert.equal(C.normalizeCameraMode('otro', 'follow'), 'follow');
  assert.equal(C.cameraModeLabel('overview'), 'Arena completa');
  assert.equal(C.cameraModeLabel('follow'), 'Seguimiento con zoom');
  assert.ok(C.CAMERA_MODE_HINT.follow.length > 0);
});

test('iPhone y pantallas táctiles arrancan en seguimiento; escritorio en arena completa', () => {
  const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari', platform: 'iPhone', maxTouchPoints: 5 };
  const android = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari', platform: 'Linux armv8l', maxTouchPoints: 5 };
  const ipad = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Safari', platform: 'MacIntel', maxTouchPoints: 5 };
  const mac = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', platform: 'MacIntel', maxTouchPoints: 0 };

  assert.equal(C.isIPhoneLike(iphone), true);
  assert.equal(C.isIPhoneLike(ipad), true);
  assert.equal(C.isIPhoneLike(mac), false);
  assert.deepEqual(C.defaultCameraPrefs(iphone), { mode: 'follow', zoom: C.DEFAULT_ZOOM });
  assert.deepEqual(C.defaultCameraPrefs(android), { mode: 'follow', zoom: C.DEFAULT_ZOOM });
  assert.equal(C.defaultCameraPrefs(mac).mode, 'overview');
  assert.equal(C.defaultCameraPrefs(mac, { coarsePointer: true }).mode, 'follow');
  assert.equal(C.defaultCameraPrefs({}, {}).mode, 'overview');
});

test('la preferencia se guarda por jugador y sobrevive a valores corruptos', () => {
  const storage = memStorage();
  assert.deepEqual(C.loadCameraPrefs(storage, C.defaultCameraPrefs({ userAgent: 'iPhone' })), { mode: 'follow', zoom: 0.72 });
  C.saveCameraPrefs(storage, { mode: 'overview', zoom: 1.25 });
  assert.deepEqual(JSON.parse(storage._map.get(C.STORAGE_KEYS.camera)), { mode: 'overview', zoom: 1.25 });
  assert.deepEqual(C.loadCameraPrefs(storage, { mode: 'follow', zoom: 1 }), { mode: 'overview', zoom: 1.25 });
  // JSON roto, valores planos antiguos y basura: nunca rompen el arranque.
  storage.setItem(C.STORAGE_KEYS.camera, '{roto');
  assert.deepEqual(C.loadCameraPrefs(storage, { mode: 'follow', zoom: 1 }), { mode: 'follow', zoom: 1 });
  storage.setItem(C.STORAGE_KEYS.camera, 'follow');
  assert.equal(C.loadCameraPrefs(storage, { mode: 'overview', zoom: 1 }).mode, 'follow');
  storage.setItem(C.STORAGE_KEYS.camera, '0.55');
  assert.equal(C.loadCameraPrefs(storage, { mode: 'overview', zoom: 1 }).zoom, 0.55);
  storage.setItem(C.STORAGE_KEYS.camera, '{"mode":"nope","zoom":"nope"}');
  assert.deepEqual(C.loadCameraPrefs(storage, { mode: 'follow', zoom: 0.72 }), { mode: 'follow', zoom: 0.72 });
  // Sin almacenamiento (modo privado) se usan los valores por defecto.
  assert.deepEqual(C.loadCameraPrefs(null, C.defaultCameraPrefs({ userAgent: 'iPhone' })), { mode: 'follow', zoom: 0.72 });
  assert.doesNotThrow(() => C.saveCameraPrefs(null, { mode: 'follow', zoom: 1 }));
});

test('tamaños de sala: Clásico/Ampliado/Grande/Enorme con Ampliado por defecto', () => {
  assert.deepEqual(C.ARENAS.map((a) => [a.id, a.label, a.w, a.h]), [
    ['classic', 'Clásico', 1800, 1200],
    ['wide', 'Ampliado', 2400, 1600],
    ['large', 'Grande', 3000, 2000],
    ['huge', 'Enorme', 3600, 2400],
  ]);
  assert.equal(C.DEFAULT_ARENA, 'wide');
  assert.deepEqual(C.arenaDims('wide'), { w: 2400, h: 1600 });
  assert.deepEqual(C.arenaDims('unknown'), null);
  assert.equal(C.normalizeArena('huge'), 'huge');
  assert.equal(C.normalizeArena('nope'), 'wide');
  assert.equal(C.arenaLabel('classic'), 'Clásico');
  assert.equal(C.arenaText('huge'), 'Enorme · 3600×2400');
  // El payload de creación viaja con arena y colina ya saneadas.
  assert.deepEqual(C.createRoomOptions(), { arena: 'wide', hillSeconds: 45, stocks: 3 });
  assert.deepEqual(C.createRoomOptions({ arena: 'huge', hillSeconds: 90 }), { arena: 'huge', hillSeconds: 90, stocks: 3 });
  assert.deepEqual(C.createRoomOptions({ arena: 'x', hillSeconds: 12 }), { arena: 'wide', hillSeconds: 45, stocks: 3 });
});

test('ajuste de colina: Fija/30/45/60/90 s con 45 por defecto', () => {
  assert.deepEqual(C.HILL_SECONDS_OPTIONS, [0, 30, 45, 60, 90]);
  assert.equal(C.DEFAULT_HILL_SECONDS, 45);
  assert.equal(C.hillSecondsLabel(0), 'Fija');
  assert.equal(C.hillSecondsLabel(30), '30 s');
  assert.equal(C.hillSecondsLabel(90), '90 s');
  assert.equal(C.hillSecondsText(0), 'Colina fija en el centro');
  assert.match(C.hillSecondsText(45), /45 s/);
  assert.equal(C.normalizeHillSeconds(0), 0, 'Fija es válido');
  assert.equal(C.normalizeHillSeconds('60'), 60);
  assert.equal(C.normalizeHillSeconds('12'), 45);
  assert.equal(C.normalizeHillSeconds(-30), 45);
  assert.equal(C.normalizeHillSeconds(undefined), 45);
});

test('el respaldo usa WORLD/HILL compartidos y nunca los muta', () => {
  const before = { world: { ...WORLD }, hill: { ...HILL } };
  const legacy = viewConfig({}, {}, { world: WORLD, settings: {}, hill: { x: HILL.x, y: HILL.y, radius: HILL.radius } });
  assert.deepEqual(legacy.world, { w: WORLD.w, h: WORLD.h });
  assert.equal(legacy.hill.x, HILL.x);
  assert.equal(legacy.hill.y, HILL.y);
  assert.equal(legacy.hill.r, HILL.radius, 'el radio interno se mapea tal cual con la arena clásica');
  assert.equal(legacy.hill.remaining, null, 'sin datos de movimiento la colina es fija');
  assert.equal(legacy.hill.nextX, null);
  assert.equal(legacy.settings.arena, C.DEFAULT_ARENA);
  assert.equal(legacy.settings.hillSeconds, C.DEFAULT_HILL_SECONDS);
  assert.deepEqual(WORLD, before.world, 'WORLD intacto');
  assert.deepEqual(HILL, before.hill, 'HILL intacto');
  assert.deepEqual(DEFAULT_WORLD, { w: 1800, h: 1200 });
  assert.equal(DEFAULT_HILL.radius, 215);

  // El respaldo del radio escala con el área (no se encoge en arenas grandes).
  assert.ok(fallbackHillRadius({ w: 3600, h: 2400 }) > HILL.radius);
  assert.ok(Math.abs(fallbackHillRadius({ w: 1800, h: 1200 }) - HILL.radius) < 1e-9);
});

test('welcome/roster/snap con contrato completo se normalizan iguales', () => {
  const payload = {
    settings: { arena: 'huge', hillSeconds: 30 },
    world: { w: 3600, h: 2400 },
    hill: { x: 1800, y: 1200, r: 380, remaining: 12.5, nextX: null, nextY: null },
  };
  const welcome = viewConfig(payload, {}, {});
  const snap = viewConfig(payload, welcome, {});
  assert.deepEqual(welcome.world, { w: 3600, h: 2400 });
  assert.deepEqual(welcome.settings, { arena: 'huge', hillSeconds: 30, stocks: 3 });
  assert.deepEqual(welcome.hill, { x: 1800, y: 1200, r: 380, remaining: 12.5, nextX: null, nextY: null });
  assert.deepEqual(snap, welcome, 'welcome, roster y snap describen el mismo mundo');
  assert.equal(sameConfig(welcome, snap), true);
  assert.equal(sameWorld(welcome.world, snap.world), true);
  assert.equal(sameConfig(welcome, viewConfig({ world: { w: 3000, h: 2000 }, settings: { arena: 'large', hillSeconds: 30 } }, welcome, {})), false);
  assert.equal(sameConfig(welcome, viewConfig({ settings: { arena: 'huge', hillSeconds: 60 } }, welcome, {})), false);
});

test('arena/hillSeconds sueltos en el mensaje también se aceptan', () => {
  const cfg = viewConfig({ arena: 'large', hillSeconds: 60, world: { w: 3000, h: 2000 } }, {}, {});
  assert.equal(cfg.settings.arena, 'large');
  assert.equal(cfg.settings.hillSeconds, 60);
  // Con settings pero sin world, se deduce el tamaño de la arena declarada.
  const hinted = viewConfig({ settings: { arena: 'huge', hillSeconds: 45 } }, {}, {});
  assert.deepEqual(hinted.world, { w: 3600, h: 2400 });
});

test('colina: remaining, aviso de 5 s y destino válido', () => {
  const world = { w: 2400, h: 1600 };
  const fixed = normalizeHill({ x: 1200, y: 800, r: 300, remaining: 0, nextX: null, nextY: null }, world);
  assert.equal(fixed.remaining, null, 'remaining 0 sin aviso significa fija');
  assert.equal(fixed.nextX, null, 'sin movimiento no se anuncia destino');
  assert.equal(fixed.nextY, null);
  assert.equal(hillTarget(fixed).next, false);
  assert.equal(hillTimerText(fixed), 'COLINA FIJA');

  // Salto inminente: la rotación envía 0 con nextX/nextY unos frames antes.
  const imminent = normalizeHill({ x: 1200, y: 800, r: 300, remaining: 0, nextX: 300, nextY: 400 }, world);
  assert.equal(imminent.remaining, 0, 'remainin 0 con aviso es móvil');
  assert.equal(imminent.nextX, 300);
  assert.equal(imminent.nextY, 400);
  assert.deepEqual(hillTarget(imminent), { x: 300, y: 400, next: true, seconds: 0 });
  assert.equal(hillTimerText(imminent), '¡SE MUEVE YA!');
  assert.equal(hillTimerText(normalizeHill({ remaining: 0.1, nextX: 1, nextY: 1 }, world)), '¡SE MUEVE EN 1s!');
  assert.notEqual(hillTimerText(normalizeHill({ remaining: 0.1, nextX: 1, nextY: 1 }, world)), 'COLINA FIJA');
  assert.equal(hillTimerText(normalizeHill({ remaining: 0, nextX: null, nextY: null }, world)), 'COLINA FIJA');

  const moving = normalizeHill({ x: 1200, y: 800, r: 300, remaining: 40, nextX: 100, nextY: 100 }, world);
  assert.equal(moving.remaining, 40);
  assert.equal(moving.nextX, null, 'fuera de la ventana de 5 s no hay aviso');
  assert.equal(hillTarget(moving).next, false);
  assert.match(hillTimerText(moving), /SE MUEVE EN 40s/);

  const warned = normalizeHill({ x: 1200, y: 800, r: 300, remaining: 4.2, nextX: 100, nextY: 200 }, world);
  assert.equal(warned.nextX, 100);
  const target = hillTarget(warned);
  assert.deepEqual(target, { x: 100, y: 200, next: true, seconds: 4.2 });
  assert.match(hillTimerText(warned), /¡SE MUEVE EN 5s!/);
  assert.equal(HILL_WARN_SECONDS, 5);

  // Coordenadas fuera del mundo se envuelven (torus) y los basura no rompen.
  const wrapped = normalizeHill({ x: 2500, y: -100, r: 0, remaining: null, nextX: 'x', nextY: 'y' }, world);
  assert.equal(wrapped.x, 100);
  assert.equal(wrapped.y, 1500);
  assert.ok(wrapped.r > 0, 'radio siempre positivo');
  assert.equal(wrapped.nextX, null);
  assert.equal(wrapped.remaining, null, 'sin datos de movimiento la colina es fija');
  assert.equal(hillTimerText(wrapped), 'COLINA FIJA');
  const empty = normalizeHill(undefined, world);
  assert.equal(empty.x, DEFAULT_HILL.x);
  assert.equal(empty.y, DEFAULT_HILL.y);
  assert.equal(normalizeWorld(undefined, undefined).w, DEFAULT_WORLD.w);
  assert.deepEqual(normalizeSettings(undefined, {}), { arena: 'wide', hillSeconds: 45, stocks: 3 });
  assert.deepEqual(normalizeSettings({ arena: 'large' }, { arena: 'classic', hillSeconds: 90 }), { arena: 'large', hillSeconds: 90, stocks: 3 });
});
