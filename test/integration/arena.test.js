// Test de integración: arenas por sala y colina móvil con servidor real y
// clientes WebSocket reales.
// Cubre: contrato de welcome/roster/snapshot, 8 clientes sincronizados en la
// misma sala, aislamiento entre dos salas con arenas distintas, permisos del
// anfitrión, rechazo atómico de configuraciones inválidas y rematch.

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGameServer } from '../../server/server.js';
import { TestClient, sleep } from '../helpers/client.js';
import { MAX_HUMANS_PER_ROOM, HILL, DT } from '../../shared/constants.js';
import { torusDistance } from '../../shared/physics.js';
import { hillMinDistance } from '../../shared/rules.js';

const HILL_KEYS = ['nextX', 'nextY', 'r', 'remaining', 'x', 'y'];

async function startServer() {
  const server = createGameServer({ host: '127.0.0.1', port: 0, log: () => {} });
  const { port } = await server.listen();
  return { server, url: `ws://127.0.0.1:${port}` };
}

async function openClient(url, label) {
  const c = new TestClient(url, label);
  await c.open();
  return c;
}

const lastOf = (client, type, pred = () => true) => {
  for (let i = client.inbox.length - 1; i >= 0; i--) {
    const m = client.inbox[i];
    if (m.t === type && pred(m)) return m;
  }
  return null;
};

const lastSnapOf = (client, pred = () => true) => lastOf(client, 'snap', pred);

/** Espera a que todos los clientes tengan al menos un snapshot que cumpla `pred`. */
async function waitAllSnaps(clients, pred, timeoutMs = 8000, label = 'snap') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (clients.every((c) => lastSnapOf(c, pred))) return true;
    await sleep(25);
  }
  throw new Error(`timeout esperando un ${label} en los ${clients.length} clientes`);
}

function assertHillPayload(hill, source) {
  assert.deepEqual(Object.keys(hill).sort(), HILL_KEYS, `${source}: contrato de colina`);
  assert.equal(hill.r, HILL.radius, `${source}: radio de colina`);
  assert.ok(hill.x >= 0 && hill.y >= 0, `${source}: colina dentro de la arena`);
}

/**
 * Envía un mensaje y devuelve el error Y el snapshot posterior, registrando
 * las esperas ANTES de enviar (nada de mensajes viejos de rondas anteriores).
 */
async function sendAndSettle(client, payload, timeoutMs = 6000) {
  const errorP = client.waitNext((m) => m.t === 'error', timeoutMs);
  const snapP = client.waitNext((m) => m.t === 'snap', timeoutMs);
  client.send(payload);
  const [error, snap] = await Promise.all([errorP, snapP]);
  return { error, snap };
}

/** Snapshot idéntico (mismo tick) presente en los 8 clientes. */
async function commonTick(clients, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const counts = new Map();
    for (const c of clients) {
      for (const m of c.inbox) {
        if (m.t !== 'snap' || m.ph !== 'playing') continue;
        counts.set(m.tk, (counts.get(m.tk) ?? 0) + 1);
      }
    }
    for (const [tk, n] of counts) if (n === clients.length) return tk;
    await sleep(25);
  }
  throw new Error('ningún tick fue recibido por los 8 clientes');
}

test('integración: 8 clientes sincronizados con arena y colina propias', async () => {
  const { server, url } = await startServer();
  const clients = [];
  try {
    const host = await openClient(url, 'host');
    clients.push(host);
    host.send({ t: 'create', name: 'Anfitrión', team: 'cyan', arena: 'wide', hillSeconds: 45 });
    const welcome = await host.waitFor('welcome');
    const code = welcome.code;
    assert.deepEqual(welcome.settings, { arena: 'wide', hillSeconds: 45 });
    assert.deepEqual(welcome.world, { w: 2400, h: 1600 });
    assertHillPayload(welcome.hill, 'welcome host');
    assert.equal(welcome.hill.remaining, 45);

    // 7 invitados más: 3 cyan y 4 coral → 8 humanos, 0 bots.
    for (let i = 1; i <= 3; i++) {
      const c = await openClient(url, `cyan${i}`);
      clients.push(c);
      c.send({ t: 'join', code, name: `Cyan${i}`, team: 'cyan' });
      const w = await c.waitFor('welcome');
      assert.deepEqual(w.settings, { arena: 'wide', hillSeconds: 45 }, 'el invitado hereda la configuración');
      assert.deepEqual(w.world, { w: 2400, h: 1600 });
      assertHillPayload(w.hill, `welcome cyan${i}`);
    }
    for (let i = 1; i <= 4; i++) {
      const c = await openClient(url, `coral${i}`);
      clients.push(c);
      c.send({ t: 'join', code, name: `Coral${i}`, team: 'coral' });
      const w = await c.waitFor('welcome');
      assert.deepEqual(w.settings, { arena: 'wide', hillSeconds: 45 });
    }
    assert.equal(clients.length, MAX_HUMANS_PER_ROOM);

    // El roster de TODOS lleva la misma configuración y 8 humanos sin bots.
    await sleep(80);
    for (const c of clients) {
      const roster = lastOf(c, 'roster');
      assert.ok(roster, 'debe llegar el roster');
      assert.deepEqual(roster.settings, { arena: 'wide', hillSeconds: 45 });
      assert.deepEqual(roster.world, { w: 2400, h: 1600 });
      assert.equal(roster.players.filter((p) => !p.bot).length, 8);
      assert.equal(roster.players.filter((p) => p.bot).length, 0, 'con 8 humanos no quedan bots');
    }

    const room = server.manager.getRoom(code);
    assert.deepEqual(room.settingsPayload(), { arena: 'wide', hillSeconds: 45 });
    assert.equal(room.humanCount(), 8);

    // Arranca la partida y esperamos a que todos estén en juego.
    host.send({ t: 'start' });
    await waitAllSnaps(clients, (m) => m.ph === 'playing', 8000, 'snapshot en juego');

    const tk = await commonTick(clients);
    const snaps = clients.map((c) => lastOf(c, 'snap', (m) => m.tk === tk));
    // Mismo tick ⇒ mismo payload para las 8 conexiones: sincronización real.
    for (let i = 1; i < snaps.length; i++) {
      assert.deepEqual(snaps[i], snaps[0], `el cliente ${i} ve un estado distinto en el tick ${tk}`);
    }
    const snap = snaps[0];
    assert.equal(snap.ps.length, 8, 'ocho naves en el snapshot');
    assert.equal(snap.gm, 'koth');
    assert.deepEqual(snap.world, { w: 2400, h: 1600 });
    assert.deepEqual(snap.settings, { arena: 'wide', hillSeconds: 45 });
    assertHillPayload(snap.hill, 'snapshot');
    assert.ok(snap.hill.remaining > 0 && snap.hill.remaining <= 45);
    assert.ok(snap.hill.nextX !== null && snap.hill.nextY !== null, 'aviso del próximo destino');
    for (const p of snap.ps) {
      assert.ok(p[2] >= 0 && p[2] < 2400, 'posición x dentro de la arena ancha');
      assert.ok(p[3] >= 0 && p[3] < 1600, 'posición y dentro de la arena ancha');
    }
    const ids = new Set(snap.ps.map((p) => p[0]));
    assert.equal(ids.size, 8);
  } finally {
    clients.forEach((c) => c.close());
    await server.close();
  }
});

test('integración: dos salas con arenas distintas viven aisladas', async () => {
  const { server, url } = await startServer();
  const clients = [];
  try {
    const hostA = await openClient(url, 'A-host');
    const hostB = await openClient(url, 'B-host');
    clients.push(hostA, hostB);

    hostA.send({ t: 'create', name: 'A', team: 'cyan', arena: 'huge', hillSeconds: 0 });
    const welcomeA = await hostA.waitFor('welcome');
    hostB.send({ t: 'create', name: 'B', team: 'cyan' });
    const welcomeB = await hostB.waitFor('welcome');

    assert.notEqual(welcomeA.code, welcomeB.code);
    assert.deepEqual(welcomeA.world, { w: 3600, h: 2400 });
    assert.deepEqual(welcomeA.settings, { arena: 'huge', hillSeconds: 0 });
    assert.equal(welcomeA.hill.nextX, null, 'colina fija: sin destino anunciado');
    assert.deepEqual(welcomeB.world, { w: 1800, h: 1200 }, 'la sala antigua sigue siendo clásica');
    assert.deepEqual(welcomeB.settings, { arena: 'classic', hillSeconds: 45 });
    assert.ok(welcomeB.hill.nextX !== null);

    hostA.send({ t: 'start' });
    hostB.send({ t: 'start' });
    await waitAllSnaps([hostA], (m) => m.ph === 'playing');
    await waitAllSnaps([hostB], (m) => m.ph === 'playing');

    const snapA = lastSnapOf(hostA, (m) => m.ph === 'playing');
    const snapB = lastSnapOf(hostB, (m) => m.ph === 'playing');
    assert.deepEqual(snapA.world, { w: 3600, h: 2400 });
    assert.deepEqual(snapB.world, { w: 1800, h: 1200 });
    assert.deepEqual(snapA.hill, { x: 1800, y: 1200, r: HILL.radius, remaining: 0, nextX: null, nextY: null });
    assert.equal(snapB.hill.remaining, 45);
    assert.ok(snapB.hill.nextX !== null);

    // La sala B no ve nada de la A (ni jugadores ni configuración) y sigue a 20 Hz.
    await sleep(400);
    const snapB2 = lastSnapOf(hostB, (m) => m.ph === 'playing');
    assert.deepEqual(snapB2.settings, { arena: 'classic', hillSeconds: 45 });
    assert.deepEqual(snapB2.world, { w: 1800, h: 1200 });
    const roomA = server.manager.getRoom(welcomeA.code);
    const roomB = server.manager.getRoom(welcomeB.code);
    assert.equal(roomA.match.world.w, 3600);
    assert.equal(roomB.match.world.w, 1800);
    assert.notEqual(roomA.match.world, roomB.match.world);
    assert.notEqual(roomA.match.hill, roomB.match.hill);
    // Los humanos de cada sala solo existen en la suya.
    assert.equal(roomB.match.getPlayer(welcomeA.id), null, 'el host de A no está en B');
    assert.equal(roomA.match.getPlayer(welcomeB.id), null, 'el host de B no está en A');
    assert.deepEqual(roomA.match.getPlayer(welcomeA.id).team, 'cyan');
    assert.equal(snapB2.hill.x, 900, 'la colina de B no se movió por lo que hiciera A');
  } finally {
    clients.forEach((c) => c.close());
    await server.close();
  }
});

test('integración: host, rechazos atómicos y rematch con la misma configuración', async () => {
  const { server, url } = await startServer();
  const clients = [];
  try {
    const host = await openClient(url, 'host');
    const guest = await openClient(url, 'guest');
    clients.push(host, guest);
    host.send({ t: 'create', name: 'Host', team: 'cyan' });
    const welcome = await host.waitFor('welcome');
    const code = welcome.code;
    guest.send({ t: 'join', code, name: 'Guest', team: 'coral' });
    await guest.waitFor('welcome');
    // Primer snapshot de sala (en lobby llegan a ~2 Hz).
    await host.waitNext((m) => m.t === 'snap', 4000);

    // Solo el anfitrión configura.
    const denied = await sendAndSettle(guest, { t: 'settings', arena: 'wide', hillSeconds: 30 });
    assert.equal(denied.error.code, 'no_eres_host');
    assert.deepEqual(denied.snap.settings, { arena: 'classic', hillSeconds: 45 });

    // Configuraciones inválidas: error y NADA cambia (validación atómica).
    const invalids = [
      [{ arena: 'wide', hillSeconds: 7 }, 'hill_seconds_invalido'],
      [{ arena: null, hillSeconds: 30 }, 'arena_invalida'],
      [{ arena: '__proto__' }, 'arena_invalida'],
      [{ hillSeconds: '45' }, 'hill_seconds_invalido'],
      [{}, 'sin_cambios'],
    ];
    for (const [payload, expected] of invalids) {
      const { error, snap } = await sendAndSettle(host, { t: 'settings', ...payload });
      assert.equal(error.code, expected, `${JSON.stringify(payload)} → ${expected}`);
      assert.deepEqual(snap.settings, { arena: 'classic', hillSeconds: 45 }, 'sigue la config clásica');
      assert.deepEqual(snap.world, { w: 1800, h: 1200 });
    }

    // Configuración válida parcial: solo cambia la arena.
    host.send({ t: 'settings', arena: 'large' });
    await waitAllSnaps([host, guest], (m) => m.settings?.arena === 'large', 5000, 'settings large');
    let snap = lastSnapOf(host, (m) => m.settings?.arena === 'large');
    assert.deepEqual(snap.settings, { arena: 'large', hillSeconds: 45 });
    assert.deepEqual(snap.world, { w: 3000, h: 2000 });
    assert.deepEqual(lastOf(guest, 'roster').settings, { arena: 'large', hillSeconds: 45 }, 'el invitado lo ve');

    // En partida no se puede configurar.
    host.send({ t: 'start' });
    await waitAllSnaps([host, guest], (m) => m.ph === 'playing', 8000, 'playing');
    const busy = await sendAndSettle(host, { t: 'settings', arena: 'classic', hillSeconds: 0 });
    assert.equal(busy.error.code, 'en_partida');
    assert.deepEqual(busy.snap.settings, { arena: 'large', hillSeconds: 45 }, 'nada cambió en partida');
    assert.deepEqual(busy.snap.world, { w: 3000, h: 2000 });
    assert.equal(busy.snap.ph, 'playing');

    // Terminamos la partida desde el servidor y pedimos revancha.
    const room = server.manager.getRoom(code);
    assert.equal(room.match.roundNumber, 1);
    room.match.score.cyan = 100;
    const endedSnap = await host.waitNext((m) => m.t === 'snap' && m.ph === 'ended' && m.rn === 1, 6000);
    assert.equal(endedSnap.win, 'cyan');

    // Revancha: esperamos EVIDENCIA nueva de la ronda 2 (no snapshots viejos).
    host.send({ t: 'rematch', force: true });
    const round2Roster = (m) => m.t === 'roster' && m.round === 2;
    const round2Countdown = (m) => m.t === 'snap' && m.rn === 2 && m.ph === 'countdown';
    const [peopleWhoAsked, countdownHost, countdownGuest] = await Promise.all([
      guest.waitNext(round2Roster, 6000),
      host.waitNext(round2Countdown, 6000),
      guest.waitNext(round2Countdown, 6000),
    ]);
    assert.deepEqual(peopleWhoAsked.settings, { arena: 'large', hillSeconds: 45 }, 'el invitado recibe la ronda 2');

    for (const [snap, who] of [
      [countdownHost, 'host'],
      [countdownGuest, 'guest'],
    ]) {
      assert.deepEqual(snap.settings, { arena: 'large', hillSeconds: 45 }, `${who}: la revancha conserva la config`);
      assert.deepEqual(snap.world, { w: 3000, h: 2000 }, `${who}: misma arena en la ronda 2`);
      assert.equal(snap.hill.x, 1500, `${who}: la colina vuelve al centro de la arena grande`);
      assert.equal(snap.hill.y, 1000);
      assert.equal(snap.hill.r, HILL.radius);
      assert.equal(snap.hill.remaining, 45, `${who}: el temporizador arranca entero en la ronda 2`);
      assert.ok(snap.hill.nextX !== null && snap.hill.nextY !== null, `${who}: colina lista para rotar`);
      assert.ok(
        snap.hill.nextX !== snap.hill.x || snap.hill.nextY !== snap.hill.y,
        `${who}: el destino predeterminado no es la posición actual`,
      );
    }

    // Y solo ahora (ronda 2 observada) el estado del servidor debe reflejarlo.
    assert.equal(room.match.roundNumber, 2, 'la revancha cuenta como ronda nueva');
    assert.equal(room.match.hillMoves, 0, 'el contador de movimientos se reinicia');
    assert.deepEqual(room.settingsPayload(), { arena: 'large', hillSeconds: 45 });
  } finally {
    clients.forEach((c) => c.close());
    await server.close();
  }
});

test('integración: mover la colina y avisarlo a todos en el mismo tick', async () => {
  const { server, url } = await startServer();
  const clients = [];
  try {
    const host = await openClient(url, 'host');
    const guest = await openClient(url, 'guest');
    clients.push(host, guest);
    host.send({ t: 'create', name: 'Host', team: 'cyan', arena: 'large', hillSeconds: 30 });
    const welcome = await host.waitFor('welcome');
    guest.send({ t: 'join', code: welcome.code, name: 'Guest', team: 'coral' });
    await guest.waitFor('welcome');

    host.send({ t: 'start' });
    await waitAllSnaps(clients, (m) => m.ph === 'playing', 8000, 'playing');
    const before = lastSnapOf(host, (m) => m.ph === 'playing');
    assert.deepEqual(before.settings, { arena: 'large', hillSeconds: 30 });
    assert.ok(before.hill.remaining > 29.5 && before.hill.remaining <= 30, `arranca completo (${before.hill.remaining})`);
    assert.ok(before.hill.nextX !== null && before.hill.nextY !== null);
    const announced = { x: before.hill.nextX, y: before.hill.nextY };
    assert.ok(
      before.hill.nextX !== before.hill.x || before.hill.nextY !== before.hill.y,
      'el destino anunciado no es la posición actual',
    );

    // Forzamos el final del periodo (evita esperar 30 s reales).
    const room = server.manager.getRoom(welcome.code);
    room.match.hillRemaining = DT * 0.5;

    // El snapshot del movimiento se identifica por su EVENTO (no por las
    // coordenadas): otros snapshots posteriores ya no llevan hill_move.
    const movedSnap = (m) => m.t === 'snap' && Array.isArray(m.ev) && m.ev.some((e) => e.k === 'hill_move');
    const [snapHost, snapGuest] = await Promise.all([
      host.waitNext(movedSnap, 6000),
      guest.waitNext(movedSnap, 6000),
    ]);
    // Mismo tick, mismo contenido: el aviso llega a la vez a los dos clientes.
    assert.equal(snapHost.tk, snapGuest.tk, 'el evento llega en el mismo tick a ambos clientes');
    assert.deepEqual(snapHost, snapGuest);

    for (const [snap, who] of [
      [snapHost, 'host'],
      [snapGuest, 'guest'],
    ]) {
      assert.deepEqual(
        { x: snap.hill.x, y: snap.hill.y },
        announced,
        `${who}: la colina aterriza en el destino ya anunciado`,
      );
      assert.equal(snap.hill.remaining, 30, `${who}: el contador se reinicia al mover`);
      assert.ok(snap.hill.nextX !== null && snap.hill.nextY !== null, `${who}: siempre hay próximo destino`);
      assert.ok(
        snap.hill.nextX !== snap.hill.x || snap.hill.nextY !== snap.hill.y,
        `${who}: el nuevo destino no es el actual`,
      );
      const move = snap.ev.find((e) => e.k === 'hill_move');
      assert.equal(move.x, Math.round(snap.hill.x), `${who}: el evento anuncia la posición real`);
      assert.equal(move.y, Math.round(snap.hill.y));
    }

    // Estado autoritativo: el destino anunciado se respeta y se aleja del actual.
    assert.equal(Math.round(room.match.hill.x), Math.round(announced.x));
    assert.equal(Math.round(room.match.hill.y), Math.round(announced.y));
    assert.equal(room.match.hillMoves, 1);
    const nextDist = torusDistance(
      room.match.hillNext.x,
      room.match.hillNext.y,
      room.match.hill.x,
      room.match.hill.y,
      room.match.world,
    );
    assert.ok(
      nextDist >= hillMinDistance(room.match.world) - 1e-6,
      `el próximo destino está lejos del actual (${nextDist.toFixed(1)} px)`,
    );
  } finally {
    clients.forEach((c) => c.close());
    await server.close();
  }
});
