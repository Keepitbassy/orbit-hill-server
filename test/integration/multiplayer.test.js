// Test de integración: servidor real + 8 clientes WebSocket reales.
// Verifica equipos de 4, capacidad (8 humanos / 4 por equipo), aislamiento
// entre salas, autoridad del servidor y manejo de desconexiones.

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGameServer } from '../../server/server.js';
import { TestClient } from '../helpers/client.js';
import { TEAM_SIZE, MAX_HUMANS_PER_ROOM, SNAPSHOT_RATE, SCORE_TO_WIN } from '../../shared/constants.js';

async function startServer() {
  const server = createGameServer({ host: '127.0.0.1', port: 0, log: () => {} });
  const { port } = await server.listen();
  return { server, url: `ws://127.0.0.1:${port}` };
}

const findLast = (inbox, type) => {
  for (let i = inbox.length - 1; i >= 0; i--) if (inbox[i].t === type) return inbox[i];
  return null;
};

async function openClient(url, label) {
  const c = new TestClient(url, label);
  await c.open();
  return c;
}

test('integración: 8 clientes, equipos de 4, capacidad y aislamiento de salas', async (t) => {
  const { server, url } = await startServer();
  const clients = [];
  const all = async () => clients.forEach((c) => c.close());

  try {
    // ── El anfitrión crea la sala ────────────────────────────────────────
    const host = await openClient(url, 'host');
    clients.push(host);
    host.send({ t: 'create', name: 'Anfitrión', team: 'cyan' });
    const welcomeHost = await host.waitFor('welcome');
    assert.match(welcomeHost.code, /^[A-Z0-9]{4}$/, 'código de sala legible');
    assert.equal(welcomeHost.team, 'cyan');
    assert.equal(welcomeHost.maxPerTeam, TEAM_SIZE);
    assert.equal(welcomeHost.maxHumans, MAX_HUMANS_PER_ROOM);
    assert.equal(welcomeHost.scoreToWin, SCORE_TO_WIN);
    assert.ok(typeof welcomeHost.id === 'string' && welcomeHost.id.length > 0);

    // ── 3 cyan más + 1 rechazado por cupo, que acaba en coral ────────────
    for (let i = 1; i <= 3; i++) {
      const c = await openClient(url, `cyan${i}`);
      clients.push(c);
      c.send({ t: 'join', code: welcomeHost.code, name: `Cyan${i}`, team: 'cyan' });
      const w = await c.waitFor('welcome');
      assert.equal(w.team, 'cyan');
    }

    const quinto = await openClient(url, 'quinto');
    clients.push(quinto);
    quinto.send({ t: 'join', code: welcomeHost.code, name: 'Quinto', team: 'cyan' });
    const err = await quinto.waitFor('error');
    assert.equal(err.code, 'equipo_lleno', 'cyan ya tiene 4 humanos');
    quinto.send({ t: 'join', code: welcomeHost.code, name: 'Quinto' });
    const wQuinto = await quinto.waitFor('welcome');
    assert.equal(wQuinto.team, 'coral', 'entra automáticamente donde hay hueco');

    // ── 3 coral más (4 en total) ─────────────────────────────────────────
    for (let i = 1; i <= 3; i++) {
      const c = await openClient(url, `coral${i}`);
      clients.push(c);
      c.send({ t: 'join', code: welcomeHost.code, name: `Coral${i}`, team: 'coral' });
      const w = await c.waitFor('welcome');
      assert.equal(w.team, 'coral');
    }

    assert.equal(clients.length, 8, 'ocho clientes humanos conectados');

    // ── El roster refleja 4 vs 4 humanos (sala llena, sin bots) ──────────
    await host.waitUntil((inbox) => findLast(inbox, 'roster')?.teams.humanTotal === 8, 4000, 'roster con 8 humanos');
    const roster = findLast(host.inbox, 'roster');
    assert.equal(roster.teams.humans.cyan, 4);
    assert.equal(roster.teams.humans.coral, 4);
    const cyanHumans = roster.players.filter((p) => p.team === 'cyan' && !p.bot);
    const coralHumans = roster.players.filter((p) => p.team === 'coral' && !p.bot);
    assert.equal(cyanHumans.length, 4);
    assert.equal(coralHumans.length, 4);
    assert.equal(roster.players.filter((p) => p.bot).length, 0, 'con 8 humanos no hacen falta bots');
    assert.equal(roster.players.length, 8, 'cada equipo tiene exactamente 4');

    // ── Un noveno humano es rechazado ────────────────────────────────────
    const noveno = await openClient(url, 'noveno');
    clients.push(noveno);
    noveno.send({ t: 'join', code: welcomeHost.code, name: 'Noveno', team: 'cyan' });
    const err9 = await noveno.waitFor('error');
    assert.equal(err9.code, 'sala_llena');
    assert.match(err9.message, /llena/i);

    // ── Aislamiento: otra sala no ve nada de la primera ──────────────────
    const otro = await openClient(url, 'otra-sala');
    clients.push(otro);
    otro.send({ t: 'create', name: 'Solitario', team: 'coral' });
    const welcomeOtro = await otro.waitFor('welcome');
    assert.notEqual(welcomeOtro.code, welcomeHost.code, 'cada sala tiene su código');

    otro.send({ t: 'chat', text: 'hola desde la otra sala' });
    host.send({ t: 'chat', text: 'hola desde la sala 1' });

    await otro.waitUntil((inbox) => findLast(inbox, 'roster')?.players.length >= 8, 4000, 'roster propio');
    const rosterOtro = findLast(otro.inbox, 'roster');
    assert.equal(rosterOtro.code, welcomeOtro.code);
    assert.equal(rosterOtro.teams.humanTotal, 1, 'la sala 2 solo tiene a su humano');
    assert.equal(rosterOtro.teams.bots.cyan + rosterOtro.teams.bots.coral, 7, 'la sala 2 se completa con bots');
    assert.equal(rosterOtro.players.length, 8, 'la sala 2 queda en 4 vs 4');
    assert.equal(
      rosterOtro.players.some((p) => p.id === welcomeHost.id),
      false,
      'los jugadores de la sala 1 no aparecen en la sala 2',
    );

    // El chat no cruza entre salas.
    await new Promise((r) => setTimeout(r, 300));
    const chatOtro = findLast(otro.inbox, 'chat');
    const chatHost = findLast(host.inbox, 'chat');
    assert.equal(chatOtro.text, 'hola desde la otra sala');
    assert.equal(chatHost.text, 'hola desde la sala 1');
    assert.equal(otro.inbox.some((m) => m.t === 'chat' && m.text === 'hola desde la sala 1'), false);
    assert.equal(host.inbox.some((m) => m.t === 'chat' && m.text === 'hola desde la otra sala'), false);

    // ── Arrancar la partida: 8 humanos, 4 por equipo, sin bots ───────────
    host.send({ t: 'start' });
    await Promise.all(clients.slice(0, 8).map((c) => c.waitNext((m) => m.t === 'snap', 6000)));

    const playing = await host.waitFor((m) => m.t === 'snap' && m.ph === 'playing', 9000);
    assert.equal(playing.ph, 'playing');
    assert.equal(playing.ps.length, 8, '4 humanos por equipo en la sala llena');
    const cyanTeam = playing.ps.filter((p) => p[1] === 'cyan');
    const coralTeam = playing.ps.filter((p) => p[1] === 'coral');
    assert.equal(cyanTeam.length, 4);
    assert.equal(coralTeam.length, 4);
    assert.equal(cyanTeam.filter((p) => (p[8] & 4) !== 0).length, 0, 'sin humanos de sobra, sin bots');
    assert.ok(playing.ps.every((p) => Math.abs(p[6]) <= Math.PI + 0.01), 'ángulos válidos');
    assert.ok(playing.ps.every((p) => p[7] === 100), 'todos arrancan con vida completa');

    // ── Todos los clientes de la sala 1 reciben snapshots propios ────────
    const snapCounts = await Promise.all(
      clients.slice(0, 8).map(async (c) => {
        await c.waitUntil((inbox) => inbox.filter((m) => m.t === 'snap').length >= 5, 6000, 'snapshots');
        return c.inbox.filter((m) => m.t === 'snap').length;
      }),
    );
    assert.ok(snapCounts.every((n) => n >= 5), 'los 8 clientes reciben estado');

    // ── Ritmo de snapshots cercano a SNAPSHOT_RATE ───────────────────────
    const before = host.inbox.filter((m) => m.t === 'snap').length;
    await new Promise((r) => setTimeout(r, 1000));
    const after = host.inbox.filter((m) => m.t === 'snap').length;
    const rate = after - before;
    assert.ok(rate >= SNAPSHOT_RATE * 0.5 && rate <= SNAPSHOT_RATE * 2.2, `ritmo de snapshots inesperado: ${rate}/s`);

    // ── La sala 2 sigue en lobby: no se contagia el inicio ───────────────
    const snapOtro = findLast(otro.inbox, 'snap');
    assert.ok(!snapOtro || snapOtro.ph === 'lobby', 'la otra sala no arrancó');

    await all();
  } finally {
    await all();
    await server.close();
  }
});

test('integración: el servidor mantiene la autoridad y corta los abusos', async (t) => {
  const { server, url } = await startServer();
  const clients = [];
  try {
    const host = await openClient(url, 'host');
    clients.push(host);
    host.send({ t: 'create', name: 'Jefe', team: 'cyan' });
    const w = await host.waitFor('welcome');

    // El cliente manda posiciones, vida y marcador falsos: se ignoran.
    host.send({ t: 'input', seq: 1, rot: 99, thrust: true, x: 12345, y: 12345, hp: 9999, score: [999, 999] });
    host.send({ t: 'score', sc: [100, 0] });
    host.send({ t: 'setHp', hp: 5000 });
    await new Promise((r) => setTimeout(r, 200));

    host.send({ t: 'start' });
    const playing = await host.waitFor((m) => m.t === 'snap' && m.ph === 'playing', 9000);
    assert.deepEqual(playing.sc, [0, 0], 'el marcador sigue siendo del servidor');

    const mine = playing.ps.find((p) => p[0] === w.id);
    assert.ok(mine, 'el servidor conoce al jugador');
    assert.ok(mine[2] >= 0 && mine[2] <= 1800, `posición X autoritativa, obtuve ${mine[2]}`);
    assert.ok(mine[3] >= 0 && mine[3] <= 1200, `posición Y autoritativa, obtuve ${mine[3]}`);
    assert.equal(mine[7], 100, 'la vida la fija el servidor');

    // El rot exagerado se normaliza a ±1 (no gira más rápido que lo permitido).
    host.send({ t: 'input', seq: 2, rot: 99, thrust: false, fire: false, boost: false });
    const afterRot = await host.waitNext((m) => m.t === 'snap' && m.ph === 'playing', 3000);
    const mine2 = afterRot.ps.find((p) => p[0] === w.id);
    assert.ok(mine2[14] >= 2, 'el servidor reconoce la secuencia del input');

    // Disparar: el servidor genera las balas (el cliente solo pide).
    host.send({ t: 'input', seq: 3, rot: 0, thrust: false, fire: true, boost: false });
    const conBalas = await host.waitNext((m) => m.t === 'snap' && m.bs.some((b) => b[5] === w.id), 4000);
    assert.ok(conBalas.bs.length > 0, 'hay balas creadas por el servidor');
    // LAB: los seis campos originales se conservan; el séptimo identifica el arma.
    assert.ok(conBalas.bs.every((b) => b.length === 7 && ['auto', 'plasma'].includes(b[6]) && typeof b[5] === 'string'), 'formato compacto con dueño y tipo de proyectil');

    // Ráfaga absurda: el servidor impone el límite de balas vivas por jugador.
    await new Promise((r) => setTimeout(r, 1600));
    const late = await host.waitNext((m) => m.t === 'snap', 3000);
    const mias = late.bs.filter((b) => b[5] === w.id);
    assert.ok(mias.length <= 6, `demasiadas balas vivas propias: ${mias.length}`);
    assert.ok(late.bs.length <= 6 * late.ps.length, `demasiadas balas en total: ${late.bs.length}`);

    // Abuso: muchos frames basura -> la conexión se cierra con 1008.
    const abusivo = await openClient(url, 'abusivo');
    clients.push(abusivo);
    for (let i = 0; i < 60; i++) abusivo.send('{"t":"noexiste"');
    await new Promise((r) => setTimeout(r, 800));
    assert.ok(abusivo.closed, 'la conexión abusiva debe cerrarse');
    assert.equal(abusivo.closed.code, 1008);

    // Y el servidor sigue vivo para el resto.
    const health = await fetch(`http://127.0.0.1:${server.address.port}/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.ok(health.rooms >= 1);
  } finally {
    clients.forEach((c) => c.close());
    await server.close();
  }
});

test('integración: las desconexiones liberan el puesto y los bots lo cubren', async (t) => {
  const { server, url } = await startServer();
  const clients = [];
  try {
    const host = await openClient(url, 'host');
    clients.push(host);
    host.send({ t: 'create', name: 'Anfitrión', team: 'cyan' });
    const w = await host.waitFor('welcome');

    const b = await openClient(url, 'b');
    clients.push(b);
    b.send({ t: 'join', code: w.code, name: 'Compañero', team: 'cyan' });
    await b.waitFor('welcome');

    await host.waitUntil((inbox) => findLast(inbox, 'roster')?.teams.humanTotal === 2, 4000, 'dos humanos');

    b.close();
    await host.waitUntil(
      (inbox) => {
        const r = findLast(inbox, 'roster');
        return r && r.teams.humanTotal === 1;
      },
      5000,
      'roster tras desconexión',
    );
    const roster = findLast(host.inbox, 'roster');
    assert.equal(roster.teams.humans.cyan, 1);
    assert.equal(roster.teams.bots.cyan, 3, 'el puesto liberado lo cubre un bot');

    // El anfitrión sigue pudiendo arrancar y ahora tiene un puesto de nuevo libre.
    host.send({ t: 'start' });
    const snap = await host.waitFor((m) => m.t === 'snap' && m.ph === 'countdown', 6000);
    assert.equal(snap.ps.length, 8, '4 vs 4 con bots');

    const recambio = await openClient(url, 'recambio');
    clients.push(recambio);
    recambio.send({ t: 'join', code: w.code, name: 'Recambio', team: 'coral' });
    const wRecambio = await recambio.waitFor('welcome');
    assert.equal(wRecambio.team, 'coral');
    const snap2 = await host.waitFor(
      (m) => m.t === 'snap' && m.ps.some((p) => p[0] === wRecambio.id),
      5000,
    );
    const coralBots = snap2.ps.filter((p) => p[1] === 'coral' && (p[8] & 4) !== 0).length;
    assert.equal(coralBots, 3, 'el humano entró en lugar de un bot, también a mitad de partida');
  } finally {
    clients.forEach((c) => c.close());
    await server.close();
  }
});
