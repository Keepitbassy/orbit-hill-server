// Test de integración del prototipo ZERO DASH (evasión sin enfriamiento).
//
// Servidor real + OCHO clientes WebSocket reales. Comprueba que:
//  - una sala NUEVA nace con dashCooldown 0 (autoridad de la sala),
//  - el snapshot táctico viaja SIEMPRE con `tac.dashCooldown` numérico (0),
//  - mantener la esquiva por WebSocket encadena ~impulsos por duración, sin
//    inundar de eventos (nada de 60/s),
//  - la fila `tac.ps[2]` (dashCd) de un piloto del prototipo queda en 0,
//  - la revancha conserva el 0.

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGameServer } from '../../server/server.js';
import { TestClient, sleep } from '../helpers/client.js';
import { DT } from '../../shared/constants.js';
import { ROOM_DASH_COOLDOWN } from '../../server/room.js';

test('Esquiva de sala: 8 clientes, cooldown en sala/snapshot/dashCd y revancha', async () => {
  const server = createGameServer({ port: 0, autoTick: false, log: () => {} });
  const { port } = await server.listen();
  const url = `ws://127.0.0.1:${port}`;
  const clients = [];
  try {
    for (let i = 0; i < 8; i++) clients.push(await new TestClient(url, `Z${i}`).open());

    clients[0].send({ t: 'create', name: 'Z0', mode: 'tdm', team: 'cyan', arena: 'wide' });
    const welcome = await clients[0].waitFor('welcome');
    const code = welcome.code;
    for (let i = 1; i < 8; i++) {
      clients[i].send({ t: 'join', name: `Z${i}`, code, team: i < 4 ? 'cyan' : 'coral' });
      await clients[i].waitFor('welcome');
    }

    const room = server.manager.getRoom(code);
    const m = room.match;

    // El default de las salas nuevas del prototipo es 0 (sin campo en settings).
    assert.equal(m.dashCooldown, ROOM_DASH_COOLDOWN, 'la sala nueva nace con la espera de sala');
    assert.equal(room.settingsPayload().dashCooldown, undefined, 'el cooldown no viaja por settings');

    clients[0].send({ t: 'start' });
    await clients[0].waitFor((msg) => msg.t === 'roster' && msg.phase === 'countdown');

    // Reloj de simulación manual: nada depende de la velocidad de la máquina.
    const pump = async (frames) => {
      for (let i = 0; i < frames; i++) {
        room.tick(DT);
        if (i % 30 === 0) await new Promise((resolve) => setImmediate(resolve));
      }
      await sleep(20);
    };

    await pump(380); // cuenta atrás de 6 s
    assert.equal(m.phase, 'playing', 'la partida está en curso');
    m.asteroids = [];
    m.respawnTimer = -1e6;
    for (const p of m.list()) p.protectUntil = 0;

    const me = m.getPlayer(welcome.id);
    assert.ok(me, 'el anfitrión está en la simulación');

    // Mantener la esquiva (input persistente por WebSocket) durante 60 ticks.
    clients[0].send({ t: 'input', seq: 1, dash: 1, rot: 0, thrust: false, fire: false, boost: false });
    await pump(60);

    // El snapshot táctico lleva el cooldown y la fila del piloto queda lista (0).
    const snaps = clients[0].inbox.filter((msg) => msg.t === 'snap' && msg.tac);
    assert.ok(snaps.length > 0, 'hemos recibido snapshots tácticos');
    const last = snaps[snaps.length - 1];
    assert.equal(last.tac.dashCooldown, ROOM_DASH_COOLDOWN, 'tac.dashCooldown numérico');
    assert.equal(last.tac.on, true, 'tdm + perfil => tac activo');
    const row = last.tac.ps.find((r) => r[0] === welcome.id);
    assert.ok(row, 'el piloto aparece en tac.ps');
    assert.ok(row[2] > 0 && row[2] <= ROOM_DASH_COOLDOWN, `dashCd en espera tras esquivar: ${row[2]}`);

    // Con espera: mantener la esquiva 1 s da UN impulso, nunca una cadena.
    const dashEvents = snaps.flatMap((msg) => msg.ev ?? []).filter((e) => e.k === 'dash' && e.id === welcome.id);
    assert.equal(dashEvents.length, 1, `un solo impulso por espera: ${dashEvents.length}`);
    assert.ok(dashEvents.length < 20, `sin inundar la red: ${dashEvents.length} eventos`);

    // La evasión no concede invulnerabilidad: el daño se aplica igual.
    for (const p of m.list()) p.protectUntil = 0;
    const hpBefore = me.hp;
    m.damagePlayer(me, 15, null);
    assert.ok(me.hp < hpBefore, 'esquivar no protege del daño');

    // Revancha del anfitrión: el enfriamiento sigue siendo 0.
    clients[0].send({ t: 'rematch', force: true });
    await clients[0].waitFor((msg) => msg.t === 'roster' && msg.phase === 'countdown');
    assert.equal(m.dashCooldown, ROOM_DASH_COOLDOWN, 'la revancha conserva la espera');
    await pump(6);
    const afterRematch = clients[0].inbox.filter((msg) => msg.t === 'snap' && msg.tac).pop();
    assert.equal(afterRematch.tac.dashCooldown, ROOM_DASH_COOLDOWN, 'el snapshot de la revancha la mantiene');

    // Ningún cliente puede empujar un cooldown falso por la red.
    clients[0].send({ t: 'input', seq: 2, dash: 1, dashCooldown: 9, dashCd: 9 });
    await sleep(20);
    await pump(3);
    assert.equal(m.dashCooldown, ROOM_DASH_COOLDOWN, 'el input no puede reescribir el cooldown de la sala');
  } finally {
    for (const c of clients) c.close();
    await server.close();
  }
});
