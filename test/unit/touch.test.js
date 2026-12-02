import test from 'node:test';
import assert from 'node:assert/strict';
import { TouchState, TouchController } from '../../public/js/touch.js';

const idle = { rot: 0, thrust: false, brake: false, fire: false, boost: false };

test('la palanca solo gira, con zona muerta, y el eje vertical se ignora', () => {
  const state = new TouchState();
  assert.equal(state.beginStick(1, 0.2, -0.9), true);
  assert.deepEqual(state.read(), idle);
  state.moveStick(1, -0.7, -0.7);
  assert.deepEqual(state.read(), { ...idle, rot: -1 });
  state.moveStick(1, 0.7, 0.9);
  assert.deepEqual(state.read(), { ...idle, rot: 1 });
});

test('la palanca se limita y rechaza un segundo dedo', () => {
  const state = new TouchState();
  state.beginStick(7, 20, -20);
  assert.equal(state.axes.x, 1);
  assert.equal(state.axes.y, 0);
  assert.equal(state.beginStick(8, -1, 0), false);
  assert.equal(state.moveStick(8, -1, 0), false);
  state.release(8);
  assert.deepEqual(state.read(), { ...idle, rot: 1 });
});

test('empuje, freno, impulso y disparo son botones independientes', () => {
  const state = new TouchState();
  state.beginStick(1, -0.7, 0);
  state.press('thrust', 2);
  state.press('fire', 3);
  state.press('boost', 4);
  state.press('fire', 5);
  assert.deepEqual(state.read(), { ...idle, rot: -1, thrust: true, fire: true, boost: true });
  state.release(3);
  assert.equal(state.read().fire, true);
  state.release(1);
  state.release(2);
  assert.deepEqual(state.read(), { ...idle, fire: true, boost: true });
  state.press('brake', 6);
  assert.equal(state.read().brake, true);
  state.release(6);
  assert.equal(state.read().brake, false);
});

test('AUTO mantiene el disparo encendido y sobrevive a clear()', () => {
  const state = new TouchState();
  assert.equal(state.toggleAutofire(), true);
  assert.deepEqual(state.read(), { ...idle, fire: true });
  state.press('thrust', 1);
  state.clear();
  assert.deepEqual(state.read(), { ...idle, fire: true });
  state.setAutofire(false);
  assert.deepEqual(state.read(), idle);
});

test('clear resets every pointer and invalid coordinates remain neutral', () => {
  const state = new TouchState();
  state.beginStick(1, NaN, Infinity);
  assert.deepEqual(state.read(), idle);
  state.press('fire', 2);
  state.press('boost', 3);
  assert.equal(state.press('unknown', 4), false);
  state.clear();
  assert.deepEqual(state.read(), idle);
  assert.equal(state.beginStick(5, 0, -1), true);
});

class Surface extends EventTarget {
  constructor(document) {
    super();
    this.ownerDocument = document;
    this.style = {};
    this.classes = new Set();
    this.attributes = {};
    this.captured = new Set();
    this.classList = { toggle: (key, active) => active ? this.classes.add(key) : this.classes.delete(key) };
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; }
  setAttribute(key, value) { this.attributes[key] = value; }
  setPointerCapture(id) { this.captured.add(id); }
  hasPointerCapture(id) { return this.captured.has(id); }
  releasePointerCapture(id) { this.captured.delete(id); }
}

function fixture() {
  const document = new EventTarget();
  document.defaultView = new EventTarget();
  document.hidden = false;
  const root = new Surface(document), stick = new Surface(document), knob = new Surface(document);
  const buttons = { fire: new Surface(document), boost: new Surface(document), brake: new Surface(document), thrust: new Surface(document) };
  const auto = new Surface(document);
  let gestures = 0;
  const autoLog = [];
  const controller = new TouchController({ root, stick, knob, buttons, autofire: auto,
    onAutofire: on => autoLog.push(on), onGesture: () => gestures++ });
  function pointer(surface, type, pointerId, x = 50, y = 50) {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { pointerId, pointerType: 'touch', clientX: x, clientY: y, button: 0 });
    surface.dispatchEvent(event);
  }
  return { document, controller, stick, buttons, auto, autoLog, pointer, gestures: () => gestures };
}

test('adapter captures independent touches and cancels only the lost pointer', () => {
  const f = fixture();
  f.controller.setEnabled(true);
  f.pointer(f.stick, 'pointerdown', 1, 50, 50);
  assert.equal(f.controller.read().rot, 0, 'tocar no gira: se mide desde el dedo');
  f.pointer(f.stick, 'pointermove', 1, 20, 50);
  f.pointer(f.buttons.fire, 'pointerdown', 2);
  f.pointer(f.buttons.boost, 'pointerdown', 3);
  assert.deepEqual(f.controller.read(), { ...idle, rot: -1, fire: true, boost: true });
  assert.equal(f.gestures(), 3);
  assert.ok(f.stick.captured.has(1));
  f.pointer(f.stick, 'pointercancel', 1);
  assert.deepEqual(f.controller.read(), { ...idle, fire: true, boost: true });
  f.pointer(f.buttons.fire, 'lostpointercapture', 2);
  assert.deepEqual(f.controller.read(), { ...idle, boost: true });
  f.controller.destroy();
});

test('adapter follows captured stick and retains a button held by another finger', () => {
  const f = fixture();
  f.controller.setEnabled(true);
  f.pointer(f.stick, 'pointerdown', 1);
  f.pointer(f.stick, 'pointerdown', 9, 100, 100);
  f.pointer(f.stick, 'pointermove', 9, 100, 100);
  assert.deepEqual(f.controller.read(), idle);
  f.pointer(f.stick, 'pointermove', 1, 100, 0);
  f.pointer(f.buttons.fire, 'pointerdown', 2);
  f.pointer(f.buttons.fire, 'pointerdown', 3);
  f.pointer(f.buttons.fire, 'pointerup', 2);
  f.pointer(f.buttons.thrust, 'pointerdown', 4);
  assert.deepEqual(f.controller.read(), { ...idle, rot: 1, thrust: true, fire: true });
  assert.equal(f.buttons.fire.attributes['aria-pressed'], 'true');
  f.pointer(f.buttons.fire, 'pointerup', 3);
  assert.equal(f.buttons.fire.attributes['aria-pressed'], 'false');
  f.controller.destroy();
});

test('blur, backgrounding, disabling and destruction release all held touches', () => {
  const f = fixture();
  f.pointer(f.buttons.fire, 'pointerdown', 1);
  assert.deepEqual(f.controller.read(), idle);
  f.controller.setEnabled(true);
  f.pointer(f.buttons.fire, 'pointerdown', 2);
  f.document.defaultView.dispatchEvent(new Event('blur'));
  assert.deepEqual(f.controller.read(), idle);
  assert.equal(f.buttons.fire.captured.size, 0);
  f.pointer(f.buttons.boost, 'pointerdown', 3);
  f.document.hidden = true;
  f.document.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(f.controller.read(), idle);
  f.pointer(f.buttons.fire, 'pointerdown', 4);
  f.controller.setEnabled(false);
  assert.equal(f.buttons.fire.captured.size, 0);
  f.controller.setEnabled(true);
  f.pointer(f.buttons.fire, 'pointerdown', 5);
  f.controller.destroy();
  assert.deepEqual(f.controller.read(), idle);
  f.controller.setEnabled(true);
  f.pointer(f.buttons.fire, 'pointerdown', 6);
  assert.deepEqual(f.controller.read(), idle);
});

test('unchanged enabled state does not measure or repaint controls', () => {
  const f = fixture();
  let reads = 0;
  f.stick.getBoundingClientRect = () => {
    reads++;
    return { left: 0, top: 0, width: 100, height: 100 };
  };
  for (let i = 0; i < 120; i++) f.controller.setEnabled(false);
  assert.equal(reads, 0);
  f.controller.setEnabled(true);
  for (let i = 0; i < 120; i++) f.controller.setEnabled(true);
  assert.equal(reads, 0);
  f.controller.setEnabled(false);
  assert.equal(reads, 1);
  f.controller.destroy();
});

test('window release clears inputs when native pointer capture fails', () => {
  const f = fixture();
  f.buttons.fire.setPointerCapture = () => { throw new Error('capture unavailable'); };
  f.controller.setEnabled(true);
  f.pointer(f.buttons.fire, 'pointerdown', 21);
  assert.equal(f.controller.read().fire, true);
  f.pointer(f.document.defaultView, 'pointerup', 21);
  assert.deepEqual(f.controller.read(), idle);
  f.pointer(f.buttons.fire, 'pointerdown', 22);
  f.pointer(f.document.defaultView, 'pointercancel', 22);
  assert.deepEqual(f.controller.read(), idle);
  f.controller.destroy();
});

test('el interruptor AUTO alterna con cada toque y avisa el cambio', () => {
  const f = fixture();
  f.controller.setEnabled(true);
  f.pointer(f.auto, 'pointerdown', 1);
  assert.equal(f.controller.read().fire, true);
  assert.equal(f.auto.attributes['aria-pressed'], 'true');
  assert.ok(f.buttons.fire.classes.has('is-auto'));
  f.controller.setEnabled(false);
  assert.deepEqual(f.controller.read(), idle, 'en pausa no dispara');
  f.controller.setEnabled(true);
  assert.equal(f.controller.read().fire, true, 'AUTO sigue encendido al volver');
  f.pointer(f.auto, 'pointerup', 1);
  f.pointer(f.auto, 'pointerdown', 2);
  assert.equal(f.controller.read().fire, false);
  assert.deepEqual(f.autoLog, [true, false]);
  f.controller.destroy();
});

test('sin parámetros, EMPUJE y AUTO se buscan en la página y AUTO se recuerda', () => {
  const document = new EventTarget();
  const store = new Map();
  document.defaultView = Object.assign(new EventTarget(), {
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
  });
  document.hidden = false;
  const thrust = new Surface(document), auto = new Surface(document);
  document.getElementById = id => ({ 'touch-thrust': thrust, 'touch-auto': auto })[id] ?? null;
  const root = new Surface(document), stick = new Surface(document), knob = new Surface(document);
  const controller = new TouchController({ root, stick, knob, buttons: { fire: new Surface(document) } });
  controller.setEnabled(true);
  const tap = (surface, type, pointerId) => {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { pointerId, pointerType: 'touch', clientX: 50, clientY: 50, button: 0 });
    surface.dispatchEvent(event);
  };
  tap(thrust, 'pointerdown', 1);
  assert.equal(controller.read().thrust, true);
  tap(auto, 'pointerdown', 2);
  assert.equal(controller.read().fire, true);
  assert.equal(store.get('orbit-hill-autofire'), '1');
  controller.destroy();
  const again = new TouchController({ root, stick, knob, buttons: {} });
  again.setEnabled(true);
  assert.equal(again.read().fire, true, 'AUTO encendido se recuerda');
  again.destroy();
});

test('palanca flotante: aparece bajo el dedo en la zona izquierda y vuelve al soltar', () => {
  const document = new EventTarget();
  document.defaultView = Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 400 });
  document.hidden = false;
  const root = new Surface(document), zone = new Surface(document), knob = new Surface(document);
  const stick = new Surface(document);
  stick.getBoundingClientRect = () => ({ left: 20, top: 300, width: 150, height: 60 });
  knob.getBoundingClientRect = () => ({ left: 70, top: 305, width: 50, height: 50 });
  const controller = new TouchController({ root, stick, knob, zone, buttons: {} });
  controller.setEnabled(true);
  const touch = (type, id, x, y) => {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, button: 0 });
    zone.dispatchEvent(event);
  };
  touch('pointerdown', 1, 300, 150);
  assert.equal(stick.style.transform, 'translate(205px, -180px)', 'la palanca se centra en el dedo');
  assert.ok(stick.classes.has('is-floating'));
  assert.equal(controller.read().rot, 0);
  touch('pointermove', 1, 360, 150);
  assert.equal(controller.read().rot, 1);
  touch('pointermove', 1, 260, 150);
  assert.equal(controller.read().rot, -1);
  assert.equal(controller.state.beginStick(2, 0, 0), false, 'un segundo dedo no roba la palanca');
  touch('pointerup', 1, 260, 150);
  assert.equal(controller.read().rot, 0);
  assert.equal(stick.style.transform, '', 'vuelve a su sitio');
  assert.ok(!stick.classes.has('is-floating'));
  // Junto al borde: el dibujo no se sale, pero tocar no gira.
  touch('pointerdown', 3, 5, 395);
  assert.equal(controller.read().rot, 0);
  assert.equal(stick.style.transform, 'translate(-16px, 36px)');
  controller.destroy();
});
