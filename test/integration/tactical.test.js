import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameServer } from '../../server/server.js';
import { TestClient, sleep } from '../helpers/client.js';
import { DT, FLAG, NET } from '../../shared/constants.js';

// Servidor y ocho sockets reales. El reloj de simulación es manual para que
// el rescate no dependa de la velocidad de la máquina que ejecuta la prueba.
test('LAB: ocho clientes comparten plasma, cobertura, derribo, rescate y baja final', async () => {
  const server = createGameServer({ port: 0, autoTick: false });
  const { port } = await server.listen();
  const clients = [], welcomes = [];
  try {
    for (let i = 0; i < 8; i++) clients.push(await new TestClient(`ws://127.0.0.1:${port}`, `T${i}`).open());
    clients[0].send({ t: 'create', name: 'T0', mode: 'tdm', team: 'cyan', arena: 'wide' });
    welcomes.push(await clients[0].waitFor('welcome'));
    for (let i = 1; i < 8; i++) {
      clients[i].send({ t: 'join', name: `T${i}`, code: welcomes[0].code, team: i < 4 ? 'cyan' : 'coral' });
      welcomes.push(await clients[i].waitFor('welcome'));
    }
    const room = server.manager.getRoom(welcomes[0].code);
    const m = room.match;
    assert.equal(m.countHumans(), 8);
    assert.equal(m.list().filter(p => p.bot).length, 0);
    clients[0].send({ t: 'start' });
    await clients[0].waitFor(msg => msg.t === 'roster' && msg.phase === 'countdown');
    const pump = async frames => {
      for (let i = 0; i < frames; i++) {
        room.tick(DT);
        if (i % 30 === 0) await new Promise(resolve => setImmediate(resolve));
      }
      await sleep(15);
    };
    const all = async predicate => Promise.all(clients.map(c => c.waitFor(msg => msg.t === 'snap' && predicate(msg))));
    const player = i => m.getPlayer(welcomes[i].id);
    const place = (p, x, y) => Object.assign(p, { x, y, vx: 0, vy: 0, angle: 0, protectUntil: 0 });
    await pump(365); // cuenta atrás de 6 s
    assert.equal(m.phase, 'playing');
    m.asteroids = [];
    m.respawnTimer = -1000;
    for (let i = 0; i < 8; i++) place(player(i), 150 + i * 100, 200);

    // Una nave detrás de una cobertura no recibe los perdigones que esta
    // intercepta. La única forma de disparar aquí es el input por WebSocket.
    const shooter = place(player(0), 700, 800);
    const behind = place(player(4), 1100, 800);
    m.covers = [{ id: 900, x: 900, y: 800, r: 62, hp: 320, maxHp: 320 }];
    clients[0].send({ t: 'input', seq: 1, weapon: 'plasma', fire: true, rot: 0, thrust: false, boost: false, dash: 0, interact: false,
      x: 99999, hp: 99999 });
    await sleep(15);
    await pump(60);
    assert.equal(shooter.weapon, 'plasma');
    assert.equal(shooter.hp, 100, 'el input no puede escribir la vida');
    assert.equal(shooter.x, 700, 'el input no puede escribir la posición');
    assert.ok(m.covers[0].hp < 320 && m.covers[0].hp > 0);
    assert.equal(behind.hp, 100, 'la cobertura protege a la nave de detrás');
    const equipped = await all(s => s.ps.some(p => p[0] === shooter.id && p[14] >= 1) &&
      s.tac?.on && s.tac.ps.some(p => p[0] === shooter.id && p[1] === 'plasma'));
    for (const snap of equipped) {
      assert.equal(snap.ps.length, 8);
      assert.ok(Buffer.byteLength(JSON.stringify(snap)) <= NET.maxSnapshotBytes);
      assert.ok(snap.bs.every(b => b.length === 7 && ['auto', 'plasma'].includes(b[6])));
    }
    await pump(180);
    assert.equal(m.covers.length, 0, 'el fuego sostenido rompe la cobertura');
    await all(s => s.ev?.some(e => e.k === 'cover_break'));
    clients[0].send({ t: 'input', seq: 2, weapon: 'auto', fire: false, rot: 0, thrust: false, boost: false, dash: 0, interact: false });
    await sleep(15);
    await pump(3);
    m.bullets = [];

    // Nuevo escenario: el rival no puede rescatar y un aliado debe mantener
    // la acción. Ninguno de los ocho clientes decide vida ni progreso.
    const victim = player(6), helper = player(7);
    m.spawnPlayer(victim);
    m.spawnPlayer(helper);
    place(victim, 1500, 800);
    place(helper, 1550, 800);
    place(shooter, 1520, 800);
    const killsBefore = shooter.kills, deathsBefore = victim.deaths, scoreBefore = m.teamKills.cyan;
    m.damagePlayer(victim, 100, shooter.id);
    clients[0].send({ t: 'input', seq: 3, interact: true, fire: false, thrust: false, rot: 0 });
    await sleep(15);
    await pump(30);
    assert.equal(victim.reviveProgress, 0, 'un enemigo no puede rescatar');
    assert.equal(shooter.kills, killsBefore, 'el derribo todavía no es una baja');
    await all(s => s.tac?.ps.some(p => p[0] === victim.id && p[3] > 0) &&
      s.ps.some(p => p[0] === victim.id && !(p[8] & FLAG.ALIVE)));
    place(shooter, 200, 200);
    clients[0].send({ t: 'input', seq: 4, interact: false, fire: false, thrust: false, rot: 0 });
    clients[7].send({ t: 'input', seq: 1, interact: true, fire: false, thrust: false, rot: 0 });
    await sleep(15);
    await pump(60);
    assert.ok(victim.reviveProgress > 0 && victim.reviveProgress < 2.5);
    await all(s => s.tac?.ps.some(p => p[0] === victim.id && p[4] > 0 && p[4] < 1));
    await pump(96);
    assert.equal(victim.alive, true);
    assert.equal(victim.hp, 45);
    assert.equal(victim.deaths, deathsBefore);
    const rescued = await all(s => s.ev?.some(e => e.k === 'revived' && e.id === victim.id && e.by === helper.id));
    assert.equal(new Set(rescued.map(s => s.tk)).size, 1, 'los ocho reciben el mismo evento autoritativo');

    // Un segundo golpe letal tras el rescate es una muerte definitiva:
    // exactamente una baja, un punto y una reaparición, sin ciclo infinito.
    await pump(100);
    m.damagePlayer(victim, 100, shooter.id);
    await pump(3);
    assert.equal(victim.downed, false);
    assert.equal(victim.deaths, deathsBefore + 1);
    assert.equal(shooter.kills, killsBefore + 1);
    assert.equal(m.teamKills.cyan, scoreBefore + 1);
    await all(s => s.ev?.some(e => e.k === 'death' && e.id === victim.id && e.by === shooter.id));
  } finally {
    clients.forEach(c => c.close());
    await server.close();
  }
});
