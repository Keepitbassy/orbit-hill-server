import test from 'node:test';
import assert from 'node:assert/strict';
import { TouchState, TouchController } from '../../public/js/touch.js';

const idle = { rot: 0, thrust: false, brake: false, fire: false, boost: false };

test('touch stick has discrete turn axes and a deadzone', () => {
  const state = new TouchState();
  assert.equal(state.beginStick(1, 0.2, -0.2), true);
  assert.deepEqual(state.read(), idle);
  state.moveStick(1, -0.7, -0.7);
  assert.deepEqual(state.read(), { ...idle, rot: -1, thrust: true });
  state.moveStick(1, 0.7, 0.7);
  assert.deepEqual(state.read(), { ...idle, rot: 1, brake: true });
});

test('stick clamps displacement and rejects a second controlling finger', () => {
  const state = new TouchState();
  state.beginStick(7, 20, -20);
  assert.ok(Math.abs(Math.hypot(state.axes.x, state.axes.y) - 1) < 1e-10);
  assert.equal(state.beginStick(8, 0, 1), false);
  assert.equal(state.moveStick(8, 0, 1), false);
  state.release(8);
  assert.deepEqual(state.read(), { ...idle, rot: 1, thrust: true });
});

test('multiple fingers fire, boost and steer independently', () => {
  const state = new TouchState();
  state.beginStick(1, -0.7, -0.7);
  state.press('fire', 2);
  state.press('boost', 3);
  state.press('fire', 4);
  assert.deepEqual(state.read(), { ...idle, rot: -1, thrust: true, fire: true, boost: true });
  state.release(2);
  assert.equal(state.read().fire, true);
  state.release(1);
  assert.deepEqual(state.read(), { ...idle, fire: true, boost: true });
  state.release(4);
  assert.deepEqual(state.read(), { ...idle, boost: true });
});

test('releasing brake button leaves stick braking active', () => {
  const state = new TouchState();
  state.beginStick(1, 0, 0.9);
  state.press('brake', 2);
  state.release(2);
  assert.equal(state.read().brake, true);
  state.release(1);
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
  const buttons = { fire: new Surface(document), boost: new Surface(document), brake: new Surface(document) };
  let gestures = 0;
  const controller = new TouchController({ root, stick, knob, buttons, onGesture: () => gestures++ });
  function pointer(surface, type, pointerId, x = 50, y = 50) {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { pointerId, pointerType: 'touch', clientX: x, clientY: y, button: 0 });
    surface.dispatchEvent(event);
  }
  return { document, controller, stick, buttons, pointer, gestures: () => gestures };
}

test('adapter captures independent touches and cancels only the lost pointer', () => {
  const f = fixture();
  f.controller.setEnabled(true);
  f.pointer(f.stick, 'pointerdown', 1, 0, 0);
  f.pointer(f.buttons.fire, 'pointerdown', 2);
  f.pointer(f.buttons.boost, 'pointerdown', 3);
  assert.deepEqual(f.controller.read(), { ...idle, rot: -1, thrust: true, fire: true, boost: true });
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
