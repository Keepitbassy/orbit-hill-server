// Humo HTTP: el servidor real sirve el juego, los módulos compartidos y /health,
// y no permite salir del directorio del proyecto.

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGameServer } from '../../server/server.js';

async function boot() {
  const server = createGameServer({ host: '127.0.0.1', port: 0, log: () => {} });
  const { port } = await server.listen();
  return { server, base: `http://127.0.0.1:${port}` };
}

test('sirve la página, el canvas JS, los estilos y los módulos compartidos', async () => {
  const { server, base } = await boot();
  try {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const html = await page.text();
    assert.match(html, /<canvas id="screen"/);
    assert.match(html, /Orbit Hill/);
    assert.match(html, /Crear sala/);
    assert.match(html, /Instrucciones de vuelo/);

    const checks = [
      ['/style.css', /text\/css/],
      ['/js/main.js', /javascript/],
      ['/js/render.js', /javascript/],
      ['/js/net.js', /javascript/],
      ['/js/audio.js', /javascript/],
      ['/js/fx.js', /javascript/],
      ['/shared/constants.js', /javascript/],
      ['/shared/physics.js', /javascript/],
      ['/shared/rules.js', /javascript/],
    ];
    for (const [path, type] of checks) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 200, `${path} debe existir`);
      assert.match(res.headers.get('content-type'), type, `${path} con tipo correcto`);
      const body = await res.text();
      assert.ok(body.length > 40, `${path} no debe estar vacío`);
    }

    const health = await fetch(`${base}/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.rooms, 0);
    assert.equal(typeof health.uptime, 'number');
  } finally {
    await server.close();
  }
});

test('sirve los WebP anteriores y los PNG transparentes de la clase Pesada', async () => {
  const { server, base } = await boot();
  try {
    const remaster = ['cyan', 'coral'].flatMap((team) => [128, 256].map((edge) => `guardiana-${team}-${edge}.webp`));
    const neon = ['precision', 'rafaga'].flatMap((id) => ['cyan', 'coral', 'charge']
      .flatMap((layer) => [256, 512].map((edge) => `neon/${id}-${layer}-${edge}.webp`)));
    for (const file of [...remaster, ...neon]) {
      const res = await fetch(`${base}/assets/ships/${file}`);
      assert.equal(res.status, 200, file);
      assert.equal(res.headers.get('content-type'), 'image/webp', file);
      const body = Buffer.from(await res.arrayBuffer());
      assert.equal(body.toString('ascii', 8, 12), 'WEBP', file);
    }
    for (const edge of [128, 256]) {
      for (const name of ['guardiana-cyan', 'guardiana-coral', 'tanque-cyan', 'tanque-coral']) {
        const file = `neon/${edge}/${name}.png`;
        const res = await fetch(`${base}/assets/ships/${file}`);
        assert.equal(res.status, 200, file);
        assert.equal(res.headers.get('content-type'), 'image/png', file);
        const body = Buffer.from(await res.arrayBuffer());
        assert.equal(body.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', file);
        assert.equal(Math.max(body.readUInt32BE(16), body.readUInt32BE(20)), edge, file);
        assert.equal(body[25], 6, `${file} debe contener RGBA`);
      }
    }
  } finally {
    await server.close();
  }
});

test('devuelve 404 y 403 sin filtrar archivos del proyecto', async () => {
  const { server, base } = await boot();
  try {
    const missing = await fetch(`${base}/no-existe.js`);
    assert.equal(missing.status, 404);

    const traversal = await fetch(`${base}/%2e%2e%2fpackage.json`);
    assert.notEqual(traversal.status, 200, 'no debe servir package.json');
    const body = await traversal.text();
    assert.ok(!body.includes('"dependencies"'), 'no debe filtrar el manifiesto');

    const pkg = await fetch(`${base}/package.json`).catch(() => null);
    if (pkg) assert.notEqual(pkg.status, 200, 'package.json no es un recurso público');

    const badUrl = await fetch(`${base}/bad%ZZ`).catch(() => null);
    if (badUrl) assert.equal(badUrl.status, 400);
  } finally {
    await server.close();
  }
});

test('rechaza métodos que no son GET/HEAD', async () => {
  const { server, base } = await boot();
  try {
    const res = await fetch(`${base}/`, { method: 'POST' });
    assert.equal(res.status, 405);
  } finally {
    await server.close();
  }
});

test('la cabecera de seguridad nosniff está presente', async () => {
  const { server, base } = await boot();
  try {
    const res = await fetch(`${base}/js/main.js`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  } finally {
    await server.close();
  }
});
