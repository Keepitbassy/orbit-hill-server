import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createStaticHandler } from '../../server/static.js';

const handle = createStaticHandler({
  publicDir: fileURLToPath(new URL('../../public/', import.meta.url)),
  sharedDir: fileURLToPath(new URL('../../shared/', import.meta.url)),
});
function response() {
  return {
    status: 0, ended: false,
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.ended = true; this.body = body; },
  };
}
test('rutas con escapes inválidos devuelven 400 sin interrumpir el servidor', () => {
  for (const url of ['/bad%ZZ', '/%00']) {
    const res = response();
    assert.equal(handle({ url, method: 'GET' }, res), true);
    assert.equal(res.status, 400);
    assert.equal(res.ended, true);
  }
});
test('HEAD sirve metadatos sin cuerpo', () => {
  const res = response();
  assert.equal(handle({ url: '/', method: 'HEAD' }, res), true);
  assert.equal(res.status, 200);
  assert.ok(res.headers['content-length'] > 0);
  assert.equal(res.body, undefined);
  assert.equal(res.ended, true);
});
test('las rutas codificadas no pueden escapar a archivos del proyecto', () => {
  const res = response();
  assert.equal(handle({ url: '/%2e%2e%2fpackage.json', method: 'GET' }, res), true);
  assert.equal(res.status, 403);
});
