// Contrato estático entre cliente y servidor.
// No hay bundler: un id mal escrito o un import inexistente rompería el juego
// solo en el navegador. Este test lo detecta en Node.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const html = read('public/index.html');
const mainSrc = read('public/js/main.js');
const clientFiles = readdirSync(join(ROOT, 'public/js')).filter((f) => f.endsWith('.js'));
const sharedFiles = readdirSync(join(ROOT, 'shared')).filter((f) => f.endsWith('.js'));
const serverFiles = readdirSync(join(ROOT, 'server')).filter((f) => f.endsWith('.js'));

const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

test('todos los ids que usa el cliente existen en el HTML', () => {
  const used = new Set([...mainSrc.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]));
  assert.ok(used.size > 20, 'el cliente debe usar el DOM');
  const missing = [...used].filter((id) => !htmlIds.has(id));
  assert.deepEqual(missing, [], `ids inexistentes en index.html: ${missing.join(', ')}`);
});

test('los plantillas dinámicas del lobby apuntan a ids reales', () => {
  for (const id of ['lobby-cyan-list', 'lobby-coral-list', 'lobby-cyan-count', 'lobby-coral-count']) {
    assert.ok(htmlIds.has(id), `falta #${id}`);
  }
});

function exportsOf(source) {
  const names = new Set();
  for (const m of source.matchAll(/export\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z0-9_$]+)/g)) names.add(m[1]);
  for (const m of source.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name) names.add(name.trim());
    }
  }
  if (/export\s+default/.test(source)) names.add('default');
  return names;
}

function resolveSpecifier(fromFile, spec) {
  if (spec.startsWith('/shared/')) return join(ROOT, 'shared', spec.slice('/shared/'.length));
  if (spec.startsWith('/')) return join(ROOT, 'public', spec.slice(1));
  return resolve(dirname(fromFile), spec);
}

test('todos los imports del cliente resuelven a archivos y nombres existentes', () => {
  const files = [
    ...clientFiles.map((f) => join(ROOT, 'public/js', f)),
    ...sharedFiles.map((f) => join(ROOT, 'shared', f)),
  ];
  const problems = [];
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/import\s+(?:[\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      const target = resolveSpecifier(file, spec);
      if (!existsSync(target)) {
        problems.push(`${file}: no existe el módulo ${spec}`);
        continue;
      }
      const head = src.slice(m.index, m.index + 200);
      const named = head.match(/import\s*\{([^}]*)\}/);
      if (named) {
        const exported = exportsOf(readFileSync(target, 'utf8'));
        for (const part of named[1].split(',')) {
          const name = part.trim().split(/\s+as\s+/)[0].trim();
          if (name && !exported.has(name)) problems.push(`${file}: '${name}' no está exportado por ${spec}`);
        }
      }
    }
  }
  assert.deepEqual(problems, []);
});

test('el cliente y el servidor hablan el mismo protocolo', () => {
  const clientTypes = new Set([...mainSrc.matchAll(/net\.on\('([a-z]+)'/g)].map((m) => m[1]));
  const serverToClient = new Set(['welcome', 'roster', 'snap', 'chat', 'error', 'votes']);
  for (const type of serverToClient) {
    assert.ok(clientTypes.has(type), `el cliente no escucha '${type}'`);
  }
  assert.ok(!clientTypes.has('pong'), 'pong lo consume la capa de red, no el juego');

  // Tipos que el cliente envía: deben existir en el servidor (fuente única).
  const declared = new Set(
    [...read('server/validate.js').matchAll(/CLIENT_MESSAGE_TYPES[\s\S]*?new Set\(\[([\s\S]*?)\]\)/g)]
      .flatMap((m) => [...m[1].matchAll(/'([a-z]+)'/g)].map((x) => x[1])),
  );
  assert.ok(declared.has('input'), 'el servidor debe declarar el tipo input');
  const sent = new Set([...mainSrc.matchAll(/net\.send\(\{\s*t:\s*'([a-z]+)'/g)].map((m) => m[1]));
  assert.ok(sent.size > 5, 'el cliente debe enviar varios tipos de mensaje');
  for (const type of sent) {
    assert.ok(declared.has(type), `el cliente envía un tipo que el servidor no acepta: ${type}`);
  }
});

test('el servidor no confía en campos de posición del cliente', () => {
  // El handler de 'input' solo lee control; cualquier campo extra se descarta.
  const room = read('server/room.js');
  assert.match(room, /sanitizeInput/, 'la sala debe sanear el input');
  const rules = read('shared/rules.js');
  const fn = rules.slice(rules.indexOf('export function sanitizeInput'), rules.indexOf('/** Cuenta cuantas'));
  assert.ok(!/x\s*:|y\s*:|hp\s*:|score\s*:/.test(fn), 'sanitizeInput no debe aceptar estado del juego');
  assert.match(fn, /rot/, 'debe leer controles');
  assert.match(fn, /fire/, 'debe leer controles');
});

test('los archivos estáticos referenciados por el HTML existen', () => {
  const refs = [...html.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map((m) => m[1]);
  for (const ref of refs) {
    const file = join(ROOT, 'public', ref.slice(1).split(/[?#]/)[0]);
    assert.ok(existsSync(file), `falta el recurso ${ref}`);
  }
});

test('el servidor no sirve archivos fuera de public/ y shared/', () => {
  const staticSrc = read('server/static.js');
  assert.match(staticSrc, /startsWith\(root\.dir \+ sep\)/, 'debe validar el confinamiento de rutas');
});

test('ningún módulo del servidor importa dependencias no declaradas', () => {
  const pkg = JSON.parse(read('package.json'));
  const declared = new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]);
  const builtins = new Set(['node:http', 'node:url', 'node:fs', 'node:path', 'node:events', 'node:test']);
  for (const f of serverFiles) {
    const src = read(`server/${f}`);
    for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      if (spec.startsWith('.') || spec.startsWith('/')) continue;
      if (builtins.has(spec) || spec.startsWith('node:')) continue;
      assert.ok(declared.has(spec), `dependencia no declarada: ${spec} en server/${f}`);
    }
  }
});
