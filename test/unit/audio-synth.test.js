import test from 'node:test';
import assert from 'node:assert/strict';
import { Sfx } from '../../public/js/audio.js';

test('el sonido sintetizado conserva disparos, silencio y controles de volumen', () => {
  const sfx = new Sfx();
  let calls = 0;
  sfx.voice = () => { calls++; return null; };
  sfx.shoot('auto');
  assert.equal(calls, 1);
  sfx.setEffectsVolume(0.4);
  sfx.setMusicVolume(0.3);
  sfx.setEngineLevel(0.5);
  assert.equal(sfx.fxVolume, 0.4);
  assert.equal(sfx.musicVolume, 0.3);
  assert.equal(sfx.engineLevel, 0.5);
  assert.equal(sfx.setMuted(true), true);
  assert.equal(sfx.setMuted(false), false);
});

test('la música cambia de ritmo y se detiene correctamente', () => {
  const originalWindow = globalThis.window;
  let nextTimer = 0;
  const live = new Set();
  globalThis.window = { setInterval: () => { live.add(++nextTimer); return nextTimer; }, clearInterval: id => live.delete(id) };
  try {
    const sfx = new Sfx();
    sfx.musicPulse = () => {};
    sfx.startMusic('chaos');
    assert.equal(live.size, 1);
    sfx.setFinal(true);
    assert.equal(live.size, 1);
    sfx.stopMusic();
    assert.equal(live.size, 0);
    assert.equal(sfx.musicMode, null);
  } finally { globalThis.window = originalWindow; }
});
