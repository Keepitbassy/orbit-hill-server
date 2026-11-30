// Test de integración: modo cooperativo (arcade) con 8 clientes humanos reales.
// Verifica que no aparecen bots, que se entra hasta 8, la entrada tardía y la
// salida sin repoblado, el cambio de modo validado en el servidor, el
// aislamiento entre salas, las plazas humanas estables (1P…8P) y que el
// snapshot más cargado cabe en el límite de red.

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGameServer } from '../../server/server.js';
import { TestClient } from '../helpers/client.js';
import {
  MAX_HUMANS_PER_ROOM,
  ARCADE,
  NET,
  DT,
} from '../../shared/constants.js';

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

/** Tamaño real en bytes de un mensaje tal y como viaja por el socket. */
const messageBytes = (msg) => Buffer.byteLength(JSON.stringify(msg));

test('integración: 8 humanos en cooperativo, entrada tardía y salida sin bots', async () => {
  const { server, url } = await startServer();
  const clients = [];
  const closeAll = () => clients.forEach((c) => c.close());

  try {
    // ── El anfitrión crea la sala directamente en modo cooperativo ────────
    const host = await openClient(url, 'host');
    clients.push(host);
    host.send({ t: 'create', name: 'Guía', team: 'coral', mode: 'arcade' });
    const welcomeHost = await host.waitFor('welcome');
    assert.equal(welcomeHost.mode, 'arcade', 'el modo se elige al crear la sala');
    assert.equal(welcomeHost.teamBased, false);
    assert.equal(welcomeHost.maxHumans, MAX_HUMANS_PER_ROOM);
    assert.equal(welcomeHost.maxPerTeam, 0, 'un modo sin equipos no anuncia cupo por equipo');

    // ── 7 aliados más (petición de equipo ignorada: todos al mismo bando) ─
    for (let i = 1; i < MAX_HUMANS_PER_ROOM; i++) {
      const c = await openClient(url, `aliado${i}`);
      clients.push(c);
      c.send({ t: 'join', code: welcomeHost.code, name: `Aliado${i}`, team: 'coral' });
      const w = await c.waitFor('welcome');
      assert.equal(w.mode, 'arcade');
      assert.equal(w.team, 'cyan', 'en cooperativo todos comparten bando aliado');
    }

    // ── El roster muestra 8 humanos, 0 bots y plazas 1..8 sin repetir ─────
    await host.waitUntil((inbox) => findLast(inbox, 'roster')?.players.filter((p) => !p.bot).length === 8, 5000, 'roster con 8 humanos');
    const roster = findLast(host.inbox, 'roster');
    assert.equal(roster.mode, 'arcade');
    assert.equal(roster.teamBased, false);
    assert.equal(roster.players.filter((p) => p.bot).length, 0, 'nunca hay bots en cooperativo');
    assert.equal(roster.arcadeLives, ARCADE.sharedLives);
    assert.equal(roster.arcadeWaves, ARCADE.wavesToWin);
    const slots = roster.players.map((p) => p.slot).sort((a, b) => a - b);
    assert.deepEqual(slots, [1, 2, 3, 4, 5, 6, 7, 8], 'una plaza humana estable por jugador');
    assert.ok(roster.players.every((p) => p.color), 'el roster trae color por jugador (ffa/coop)');

    // ── El noveno humano no cabe ─────────────────────────────────────────
    const noveno = await openClient(url, 'noveno');
    clients.push(noveno);
    noveno.send({ t: 'join', code: welcomeHost.code, name: 'Noveno' });
    const err = await noveno.waitFor('error');
    assert.equal(err.code, 'sala_llena');

    // ── Arranca la partida cooperativa ───────────────────────────────────
    host.send({ t: 'start' });
    await host.waitUntil((inbox) => findLast(inbox, 'snap')?.ph === 'playing', 10000, 'partida en curso');
    const playing = findLast(host.inbox, 'snap');
    assert.equal(playing.gm, 'arcade');
    assert.equal(playing.wv, 1, 'empieza en la oleada 1');
    assert.equal(playing.lv, ARCADE.sharedLives, 'reserva común de 12 reapariciones');
    assert.ok(playing.ps.length >= 8, 'las 8 naves humanas están en el snapshot');
    assert.equal(playing.ps.some((p) => p[8] & 32), false, 'ninguna nave marcada como bot (FLAG.BOT=32)');
    assert.ok(playing.ps.every((p) => p[1] === 'cyan'), 'todos los pilotos son aliados');

    // ── Oleada 1 finita: las rocas no se repueblan solas ─────────────────
    const countRockPeak = () => {
      let peak = 0;
      for (const s of host.inbox) {
        if (s.t === 'snap' && s.wv === 1) peak = Math.max(peak, s.as.length);
        if (s.t === 'snap' && s.wv > 1) break;
      }
      return peak;
    };
    const wavesSeen = new Set(host.inbox.filter((m) => m.t === 'snap').map((m) => m.wv));
    assert.ok(wavesSeen.has(1));
    // La oleada 1 son solo rocas pequeñas (sin fragmentos): el número de
    // asteroides nunca puede crecer por encima del inicial.
    assert.ok(countRockPeak() <= ARCADE.waveBase, `pico de rocas ${countRockPeak()} ≤ ${ARCADE.waveBase}`);

    // Las oleadas avanzan de una en una y nunca pasan de la quinta.
    const wvs = [...wavesSeen].sort((a, b) => a - b);
    for (let i = 1; i < wvs.length; i++) {
      assert.equal(wvs[i] - wvs[i - 1], 1, 'las oleadas son progresivas, sin saltos');
    }
    assert.ok(Math.max(...wvs) <= ARCADE.wavesToWin, 'no hay oleadas infinitas');

    // ── La reserva común nunca vuelve a subir (sin reinicios infinitos) ──
    const lives = host.inbox.filter((m) => m.t === 'snap' && m.ph === 'playing').map((m) => m.lv);
    for (let i = 1; i < lives.length; i++) {
      assert.ok(lives[i] <= lives[i - 1], 'las reapariciones solo se gastan');
    }

    // ── El snapshot más cargado cabe en el límite de red ────────────────
    const biggest = host.inbox
      .filter((m) => m.t === 'snap')
      .reduce((acc, m) => Math.max(acc, messageBytes(m)), 0);
    assert.ok(biggest > 0);
    assert.ok(biggest < NET.maxSnapshotBytes, `snapshot de ${biggest} bytes < ${NET.maxSnapshotBytes}`);

    // ── Entrada tardía en plena partida: sigue sin aparecer ningún bot ───
    const tardio = await openClient(url, 'tardio');
    clients.push(tardio);
    const liberado = clients.find((c) => c.label === 'aliado7');
    liberado.close(); // libera una plaza (como si se cayera la conexión)
    clients.splice(clients.indexOf(liberado), 1);
    await host.waitUntil((inbox) => {
      const r = findLast(inbox, 'roster');
      return r && r.players.filter((p) => !p.bot).length === MAX_HUMANS_PER_ROOM - 1;
    }, 5000, 'roster con 7 humanos tras la salida');

    tardio.send({ t: 'join', code: welcomeHost.code, name: 'Tardío' });
    const wTardio = await tardio.waitFor('welcome');
    assert.equal(wTardio.mode, 'arcade');
    assert.equal(wTardio.team, 'cyan');
    await host.waitUntil((inbox) => {
      const r = findLast(inbox, 'roster');
      return r && r.players.filter((p) => !p.bot).length === MAX_HUMANS_PER_ROOM;
    }, 5000, 'roster de nuevo con 8 humanos');
    const roster2 = findLast(host.inbox, 'roster');
    assert.equal(roster2.players.filter((p) => p.bot).length, 0, 'la entrada tardía tampoco añade bots');
    assert.equal(roster2.players.length, MAX_HUMANS_PER_ROOM, 'no se desborda el cupo');
    const slots2 = roster2.players.map((p) => p.slot).sort((a, b) => a - b);
    assert.deepEqual(slots2, [1, 2, 3, 4, 5, 6, 7, 8], 'la plaza liberada se reutiliza');

    // La partida sigue viva y con 8 naves (nadie se queda fuera).
    await host.waitUntil((inbox) => {
      const s = findLast(inbox, 'snap');
      return s && s.ps.length === MAX_HUMANS_PER_ROOM;
    }, 5000, 'snapshot con las 8 naves de nuevo');
  } finally {
    closeAll();
    await server.close();
  }
});

test('integración: solo el anfitrión cambia el modo y nunca en partida', async () => {
  const { server, url } = await startServer();
  const clients = [];
  const closeAll = () => clients.forEach((c) => c.close());

  try {
    const host = await openClient(url, 'host');
    const otro = await openClient(url, 'otro');
    clients.push(host, otro);
    host.send({ t: 'create', name: 'Anfitrión' });
    const welcome = await host.waitFor('welcome');
    assert.equal(welcome.mode, 'koth', 'el modo por defecto es koth');
    otro.send({ t: 'join', code: welcome.code, name: 'Otro' });
    await otro.waitFor('welcome');
    // El invitado es host de sí mismo hasta que llega el roster real.
    await otro.waitUntil((inbox) => findLast(inbox, 'roster')?.host === welcome.id, 4000, 'roster con el anfitrión');

    // El invitado no puede cambiar el modo.
    otro.send({ t: 'mode', mode: 'arcade' });
    const e1 = await otro.waitFor((m) => m.t === 'error');
    assert.equal(e1.code, 'no_eres_host');
    assert.equal(findLast(host.inbox, 'roster').mode, 'koth', 'la sala no cambia de modo');

    // Un modo inventado tampoco.
    host.send({ t: 'mode', mode: 'survival' });
    const e2 = await host.waitFor((m) => m.t === 'error');
    assert.equal(e2.code, 'modo_invalido');

    // El anfitrión sí puede, en lobby, y el cambio llega a todos.
    host.send({ t: 'mode', mode: 'tdm' });
    await otro.waitUntil((inbox) => findLast(inbox, 'roster')?.mode === 'tdm', 4000, 'roster con el modo nuevo');
    const roster = findLast(otro.inbox, 'roster');
    assert.equal(roster.mode, 'tdm');
    assert.equal(roster.teamBased, true);
    assert.equal(roster.target, 25);
    assert.equal(roster.players.filter((p) => p.bot).length, 6, 'tdm completa 4v4 con bots reemplazables');

    // Durante la partida el cambio queda bloqueado por el servidor.
    host.send({ t: 'start' });
    await host.waitUntil((inbox) => findLast(inbox, 'snap')?.ph === 'playing', 10000, 'partida en curso');
    host.send({ t: 'mode', mode: 'arcade' });
    const e3 = await host.waitFor((m) => m.t === 'error' && m.code === 'en_partida');
    assert.equal(e3.code, 'en_partida');
    assert.equal(findLast(host.inbox, 'snap').gm, 'tdm', 'la partida sigue en tdm');
  } finally {
    closeAll();
    await server.close();
  }
});

test('integración: dos salas aisladas con modos distintos no se ven entre sí', async () => {
  const { server, url } = await startServer();
  const clients = [];
  const closeAll = () => clients.forEach((c) => c.close());

  try {
    const a1 = await openClient(url, 'a1');
    const a2 = await openClient(url, 'a2');
    const b1 = await openClient(url, 'b1');
    clients.push(a1, a2, b1);

    a1.send({ t: 'create', name: 'Alfa', team: 'cyan', mode: 'ffa' });
    const wa = await a1.waitFor('welcome');
    b1.send({ t: 'create', name: 'Beta', mode: 'arcade' });
    const wb = await b1.waitFor('welcome');
    assert.notEqual(wa.code, wb.code);
    a2.send({ t: 'join', code: wa.code, name: 'Alfa2' });
    const wa2 = await a2.waitFor('welcome');
    assert.equal(wa2.mode, 'ffa');

    // Cada sala arranca su propia partida sin afectar a la otra.
    a1.send({ t: 'start' });
    await a1.waitUntil((inbox) => findLast(inbox, 'snap')?.ph === 'playing', 10000, 'ffa en curso');
    await b1.waitUntil((inbox) => findLast(inbox, 'snap')?.ph === 'lobby', 4000, 'beta sigue en la sala');
    assert.equal(findLast(b1.inbox, 'snap').ph, 'lobby', 'la otra sala sigue en lobby');

    const snapA = findLast(a1.inbox, 'snap');
    assert.equal(snapA.gm, 'ffa');
    const idsA = new Set(snapA.ps.map((p) => p[0]));
    assert.ok([...idsA].every((id) => typeof id === 'string' && id.length > 0), 'los ids de la sala son válidos');
    assert.equal(idsA.has(wa2.id), true, 'la sala Alfa ve a sus dos humanos');
    assert.equal(idsA.has(wb.id), false, 'y no ve a nadie de la sala Beta');

    const rosterB = findLast(b1.inbox, 'roster');
    assert.equal(rosterB.mode, 'arcade');
    assert.equal(rosterB.players.length, 1, 'Beta solo tiene a su anfitrión');

    // Y todas las snapshots siguen dentro del presupuesto de bytes.
    for (const c of [a1, a2, b1]) {
      for (const s of c.inbox) {
        if (s.t === 'snap') assert.ok(messageBytes(s) < NET.maxSnapshotBytes);
      }
    }
  } finally {
    closeAll();
    await server.close();
  }
});

test('integración: la cuenta atrás protege y el snapshot publica la protección', async () => {
  const { server, url } = await startServer();
  const clients = [];
  const closeAll = () => clients.forEach((c) => c.close());
  try {
    const host = await openClient(url, 'host');
    clients.push(host);
    host.send({ t: 'create', name: 'Host', team: 'cyan', mode: 'tdm' });
    const welcome = await host.waitFor('welcome');
    const otro = await openClient(url, 'otro');
    clients.push(otro);
    otro.send({ t: 'join', code: welcome.code, name: 'Otro', team: 'coral' });
    await otro.waitFor('welcome');

    host.send({ t: 'start' });
    await host.waitUntil((inbox) => findLast(inbox, 'snap')?.ph === 'playing', 10000, 'partida en curso');

    // En la cuenta atrás las naves ya estaban protegidas; al empezar a jugar
    // la protección se reinicia (2.5 s completos) y es visible en el snapshot.
    const atGo = host.inbox.filter((m) => m.t === 'snap' && m.ph === 'playing')[0];
    const mine = atGo.ps.find((p) => p[0] === welcome.id);
    assert.ok(mine, 'la nave propia está en el snapshot');
    assert.ok(mine[10] > 2, `protección al arrancar (${mine[10]} s) mayor que 2`);
  } finally {
    closeAll();
    await server.close();
  }
});
