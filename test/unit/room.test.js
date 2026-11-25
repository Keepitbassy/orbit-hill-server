// Tests unitarios de salas: cupos, equipos, bots reemplazables y aislamiento.
import test from 'node:test';
import assert from 'node:assert/strict';

import { Room, RoomManager, defaultCodeGen, teamErrorES } from '../../server/room.js';
import { mulberry32 } from '../../shared/physics.js';
import { DT, MAX_HUMANS_PER_ROOM, TEAM_SIZE } from '../../shared/constants.js';

function fakeClient(id, name = id) {
  return {
    playerId: id,
    name,
    team: null,
    roomCode: null,
    rematchVote: false,
    sent: [],
    send(obj) {
      this.sent.push(obj);
    },
    sendRaw(payload) {
      this.sent.push(JSON.parse(payload));
    },
    last(type) {
      for (let i = this.sent.length - 1; i >= 0; i--) if (this.sent[i].t === type) return this.sent[i];
      return null;
    },
  };
}

function makeRoom(code = 'TEST') {
  return new Room(code, { rng: mulberry32(5) });
}

test('una sala admite 4 humanos por equipo y completa con bots', () => {
  const room = makeRoom();
  const clients = [];
  for (let i = 0; i < 4; i++) {
    const c = fakeClient(`p${i}`);
    clients.push(c);
    const res = room.addClient(c, { name: c.name, team: 'cyan' });
    assert.equal(res.ok, true, `p${i} debería entrar a cyan`);
    assert.equal(res.team, 'cyan');
  }
  assert.equal(room.match.listTeam('cyan').filter((p) => !p.bot).length, 4);

  const quinto = fakeClient('p4');
  const rechazado = room.addClient(quinto, { name: 'quinto', team: 'cyan' });
  assert.equal(rechazado.ok, false);
  assert.equal(rechazado.reason, 'equipo_lleno');

  // Sin equipo pedido, el servidor lo coloca donde hay hueco.
  const auto = room.addClient(quinto, { name: 'quinto' });
  assert.equal(auto.ok, true);
  assert.equal(auto.team, 'coral');
});

test('la sala tiene un tope de 8 humanos y el noveno es rechazado', () => {
  const room = makeRoom('CAP');
  const clients = [];
  for (let i = 0; i < MAX_HUMANS_PER_ROOM; i++) {
    const c = fakeClient(`p${i}`);
    clients.push(c);
    const team = i % 2 === 0 ? 'cyan' : 'coral';
    const res = room.addClient(c, { name: c.name, team });
    assert.equal(res.ok, true, `p${i} debería entrar a ${team}`);
  }
  const roster = room.rosterPayload();
  assert.equal(roster.teams.humans.cyan, 4);
  assert.equal(roster.teams.humans.coral, 4);
  assert.equal(roster.teams.humanTotal, 8);

  const noveno = fakeClient('p9');
  const res = room.addClient(noveno, { name: 'noveno', team: 'cyan' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'sala_llena');
  assert.equal(room.humanCount(), 8);
});

test('los bots se añaden para completar y se retiran cuando llega un humano', () => {
  const room = makeRoom('BOTS');
  const host = fakeClient('p0', 'Anfitrión');
  room.addClient(host, { name: 'Anfitrión', team: 'cyan' });

  assert.equal(room.match.listTeam('cyan').length, TEAM_SIZE);
  assert.equal(room.match.listTeam('coral').length, TEAM_SIZE);
  assert.equal(room.match.countHumans(), 1);
  assert.equal(room.match.list().filter((p) => p.bot).length, 7);

  const segundo = fakeClient('p1', 'Segundo');
  const res = room.addClient(segundo, { name: 'Segundo', team: 'cyan' });
  assert.equal(res.ok, true);
  const cyan = room.match.listTeam('cyan');
  assert.equal(cyan.length, TEAM_SIZE, 'sigue habiendo 4 en cyan');
  assert.equal(cyan.filter((p) => p.bot).length, 2, 'un bot fue reemplazado por el humano');
  assert.equal(room.match.countHumans(), 2);
});

test('cuando un humano sale, su puesto se cubre con un bot', () => {
  const room = makeRoom('SALIDA');
  const a = fakeClient('p0');
  const b = fakeClient('p1');
  room.addClient(a, { name: 'a', team: 'cyan' });
  room.addClient(b, { name: 'b', team: 'coral' });
  room.removeClient('p0');
  assert.equal(room.match.countHumans(), 1);
  assert.equal(room.match.listTeam('cyan').length, TEAM_SIZE);
  assert.equal(room.match.listTeam('cyan').every((p) => p.bot), true);
});

test('cambiar de equipo respeta el cupo y reemplaza bots', () => {
  const room = makeRoom('EQUIPO');
  const a = fakeClient('p0');
  const b = fakeClient('p1');
  room.addClient(a, { name: 'a', team: 'cyan' });
  room.addClient(b, { name: 'b', team: 'coral' });

  const change = room.changeTeam(a, 'coral');
  assert.equal(change.ok, true);
  assert.equal(a.team, 'coral');
  assert.equal(room.match.listTeam('cyan').length, TEAM_SIZE, 'cyan se rellena con bots');
  assert.equal(room.match.listTeam('cyan').every((p) => p.bot), true);

  assert.equal(room.changeTeam(a, 'verde').reason, 'equipo_invalido');
});

test('el anfitrión pasa al siguiente humano si se desconecta', () => {
  const room = makeRoom('HOST');
  const a = fakeClient('p0');
  const b = fakeClient('p1');
  room.addClient(a, { name: 'a', team: 'cyan' });
  room.addClient(b, { name: 'b', team: 'coral' });
  assert.equal(room.hostId, 'p0');
  room.removeClient('p0');
  assert.equal(room.hostId, 'p1');
});

test('solo el anfitrión puede iniciar la partida', () => {
  const room = makeRoom('START');
  const host = fakeClient('p0');
  const otro = fakeClient('p1');
  room.addClient(host, { name: 'host', team: 'cyan' });
  room.addClient(otro, { name: 'otro', team: 'coral' });

  room.handleMessage(otro, { t: 'start' });
  assert.equal(room.match.phase, 'lobby');
  assert.equal(otro.last('error')?.code, 'no_eres_host');

  room.handleMessage(host, { t: 'start' });
  assert.equal(room.match.phase, 'countdown');
  assert.equal(room.match.list().length, 8, 'arranca 4 vs 4 con bots');

  room.handleMessage(host, { t: 'start' });
  assert.equal(host.last('error')?.code, 'no_se_puede');
});

test('el input del cliente se sanea antes de tocar la simulación', () => {
  const room = makeRoom('INPUT');
  const c = fakeClient('p0');
  room.addClient(c, { name: 'a', team: 'cyan' });
  room.handleMessage(c, { t: 'input', seq: 12, rot: 99, thrust: 1, fire: 'sí', x: 99999, hp: 9999 });
  const p = room.match.getPlayer('p0');
  assert.equal(p.ack, 12);
  assert.deepEqual(p.input, { seq: 12, rot: 1, thrust: false, brake: false, fire: false, boost: false });
  assert.equal(p.hp, 100, 'el cliente no puede tocar su vida');

  room.handleMessage(c, { t: 'input' });
  const p2 = room.match.getPlayer('p0');
  assert.deepEqual(p2.input, { seq: 0, rot: 0, thrust: false, brake: false, fire: false, boost: false });
  assert.equal(p2.hp, 100, 'sin vida manipulable desde el cliente');
});

test('los mensajes desconocidos no se procesan', () => {
  const room = makeRoom('BASURA');
  const c = fakeClient('p0');
  room.addClient(c, { name: 'a', team: 'cyan' });
  const before = JSON.stringify(room.match.snapshot());
  room.handleMessage(c, { t: 'setScore', score: [100, 0] });
  room.handleMessage(c, { t: 'teleport', x: 10, y: 10 });
  assert.equal(c.last('error')?.code, 'mensaje_desconocido');
  const after = JSON.stringify(room.match.snapshot());
  assert.equal(after.split('"sc"')[1], before.split('"sc"')[1], 'el marcador no cambió');
});

test('el chat se sanea y se difunde a toda la sala', () => {
  const room = makeRoom('CHAT');
  const a = fakeClient('p0');
  const b = fakeClient('p1');
  room.addClient(a, { name: 'a', team: 'cyan' });
  room.addClient(b, { name: 'b', team: 'coral' });
  room.handleMessage(a, { t: 'chat', text: '  hola\u0000  equipo  ' });
  const recibido = b.last('chat');
  assert.ok(recibido);
  assert.equal(recibido.text, 'hola equipo');
  assert.equal(recibido.from, 'a');
  assert.equal(recibido.team, 'cyan');
});

test('cada sala mantiene su propio estado: aislamiento total', () => {
  const manager = new RoomManager({ rng: mulberry32(9), codeGen: () => `R${manager.rooms.size}` });
  const roomA = manager.createRoom();
  const roomB = manager.createRoom();
  assert.notEqual(roomA.code, roomB.code);

  const a1 = fakeClient('pA');
  const b1 = fakeClient('pB');
  roomA.addClient(a1, { name: 'A', team: 'cyan' });
  roomB.addClient(b1, { name: 'B', team: 'coral' });

  roomA.handleMessage(a1, { t: 'start' });
  roomA.tick(DT);
  roomA.tick(DT);
  roomA.tick(DT);

  assert.equal(roomA.match.phase, 'countdown');
  assert.equal(roomB.match.phase, 'lobby', 'la otra sala no arranca');

  const snapA = a1.last('snap');
  assert.ok(snapA, 'la sala A emite snapshots');
  assert.equal(b1.last('snap'), null, 'la sala B no recibe snapshots de A');
  assert.equal(snapA.ps.some((p) => p[0] === 'pB'), false, 'no se filtran jugadores de otra sala');

  const rosterA = a1.last('roster');
  assert.equal(rosterA.players.some((p) => p.name === 'B'), false);
  assert.equal(roomA.humanCount(), 1);
  assert.equal(roomB.humanCount(), 1);

  // Las salas vacías se limpian.
  roomA.removeClient('pA');
  manager.sweep();
  assert.equal(manager.getRoom(roomA.code), null);
  assert.ok(manager.getRoom(roomB.code));
});

test('la revancha arranca cuando votan todos los humanos', () => {
  const room = makeRoom('REVANCHA');
  const a = fakeClient('p0');
  const b = fakeClient('p1');
  room.addClient(a, { name: 'a', team: 'cyan' });
  room.addClient(b, { name: 'b', team: 'coral' });
  room.handleMessage(a, { t: 'start' });
  room.match.phase = 'ended';
  room.match.endedTimer = 10;

  room.handleMessage(a, { t: 'rematch' });
  assert.equal(room.match.phase, 'ended', 'con un voto todavía no arranca');
  assert.equal(b.last('votes')?.votes, 1);

  room.handleMessage(b, { t: 'rematch' });
  assert.equal(room.match.phase, 'countdown', 'con todos los votos arranca');
  assert.equal(room.match.roundNumber, 2);
});

test('los códigos de sala son únicos y legibles', () => {
  const manager = new RoomManager({ codeGen: defaultCodeGen });
  const codes = new Set();
  for (let i = 0; i < 30; i++) codes.add(manager.createRoom().code);
  assert.equal(codes.size, 30);
  for (const code of codes) assert.match(code, /^[A-Z0-9]{4}$/);
});

test('los mensajes de error están en español', () => {
  assert.match(teamErrorES('equipo_lleno'), /equipo/i);
  assert.match(teamErrorES('sala_llena'), /llena/i);
});
