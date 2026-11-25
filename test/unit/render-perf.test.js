// Rendimiento del dibujo en pleno Caos (v0.7.1): partículas por lotes,
// recorte por copia toroidal y calidad automática sin sombras difusas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// El cliente importa '/shared/…' (ruta del servidor web): se resuelve al repo.
const ROOT_URL = new URL('../../', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('/shared/')) {
    return next(new URL('shared/' + specifier.slice('/shared/'.length), '${ROOT_URL}').href, context);
  }
  return next(specifier, context);
}`)}`);
const { Particles } = await import('../../public/js/fx.js');

function fakeCtx() {
  const calls = { stroke: 0, fill: 0, arc: 0, lineTo: 0 };
  const ctx = {
    calls,
    _shadowBlur: 0,
    save() {}, restore() {}, beginPath() {}, moveTo() {},
    lineTo() { calls.lineTo += 1; },
    arc() { calls.arc += 1; },
    stroke() { calls.stroke += 1; },
    fill() { calls.fill += 1; },
  };
  return ctx;
}

test('partículas: mil chispas se pintan en un puñado de trazos', () => {
  const ps = new Particles();
  for (let i = 0; i < 20; i++) ps.burst(500, 500, 50, { color: i % 2 ? '#ff9f43' : '#ffffff' });
  const ctx = fakeCtx();
  ps.draw(ctx);
  assert.ok(ps.list.length >= 800);
  assert.equal(ctx.calls.lineTo, ps.list.length, 'todas se dibujan');
  assert.ok(ctx.calls.stroke <= 2 * 4 * 2, `trazos: ${ctx.calls.stroke}`);
});

test('partículas: tope fijo sin perder las nuevas y recorte por copia', () => {
  const ps = new Particles(100);
  ps.burst(100, 100, 150, { life: 5 });
  assert.equal(ps.list.length, 100);
  ps.burst(1500, 900, 10, { life: 5 });
  assert.equal(ps.list.filter((p) => p.x === 1500).length, 10, 'las últimas siempre entran');
  ps.update(0.001);
  const ctx = fakeCtx();
  ps.draw(ctx, { l: 1200, r: 1800, t: 600, b: 1200 });
  assert.equal(ctx.calls.lineTo, 10, 'solo las visibles en esta copia');
});

test('partículas: la calidad baja reduce la densidad de ráfagas', () => {
  const ps = new Particles();
  ps.density = 0.5;
  ps.burst(0, 0, 40);
  assert.equal(ps.list.length, 20);
});

test('calidad: el renderer anula shadowBlur en el propio contexto', async () => {
  const proto = {};
  let stored = 0;
  Object.defineProperty(proto, 'shadowBlur', { configurable: true, get() { return stored; }, set(v) { stored = v; } });
  const ctx = Object.create(proto);
  const { Renderer } = await import('../../public/js/render.js');
  const r = Object.create(Renderer.prototype);
  r.ctx = ctx;
  r.quality = 0;
  ctx.shadowBlur = 18;
  assert.equal(stored, 18);
  r.setQuality(1);
  ctx.shadowBlur = 18;
  assert.equal(stored, 0, 'sin sombras en calidad media');
  r.setQuality(0);
  ctx.shadowBlur = 12;
  assert.equal(stored, 12, 'vuelven al subir la calidad');
});

test('recorte: vis() respeta el rectángulo de la copia actual', async () => {
  const { Renderer } = await import('../../public/js/render.js');
  const r = Object.create(Renderer.prototype);
  r.cull = null;
  assert.equal(r.vis(-9999, -9999), true, 'sin recorte todo es visible');
  r.cull = { l: 0, r: 1000, t: 0, b: 600 };
  assert.equal(r.vis(500, 300), true);
  assert.equal(r.vis(1050, 300, 60), true, 'asoma por el borde');
  assert.equal(r.vis(1200, 300, 60), false);
});
