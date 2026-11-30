// Tests de los 4 modos: reglas, objetivos, victoria/derrota y la autoridad del
// servidor (marcador acumulativo, daño aliado/enemigo, protección al arrancar).

import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { Room } from '../../server/room.js';
import { mulberry32 } from '../../shared/physics.js';
import { ARCADE_ROCKS, ENEMIES } from '../../shared/arcade2.js';
import { isEnemyTarget, areEnemies, listModes, modeInfo, sanitizeMode } from '../../shared/rules.js';
import {
  DT,
  MODES,
  MODE_DEFAULT,
  KILLS_TO_WIN,
  ARCADE,
  SCORE_TO_WIN,
  PROTECT_SECONDS,
  RESPAWN_SECONDS,
  SHIP,
  BULLET,
  FLAG,
  HILL,
  MAX_HUMANS_PER_ROOM,
  FFA_TEAMS,
} from '../../shared/constants.js';

function freshMatch(mode, seed = 11) {
  return new Match({ rng: mulberry32(seed), seed, mode });
}

function beginPlaying(m, { clearRocks = true } = {}) {
  m.startMatch();
  m.countdown = 0;
  if (clearRocks) m.asteroids = [];
  m.tick(DT); // consume la cuenta atrás -> playing
  if (clearRocks) m.asteroids = [];
  m.respawnTimer = -1e6;
  return m;
}

function advance(m, seconds) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) m.tick(DT);
}

function place(p, x, y, angle = 0) {
  p.x = x;
  p.y = y;
  p.angle = angle;
  p.vx = 0;
  p.vy = 0;
  return p;
}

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

// ─────────────────────────────────────────────── reglas y validación de modos

test('los modos previstos incluyen Asteroids clásico y el modo por defecto es koth', () => {
  assert.deepEqual(MODES, ['koth', 'tdm', 'ffa', 'arcade', 'asteroids', 'asteroids3', 'stocks', 'chaos']);
  assert.equal(MODE_DEFAULT, 'koth');
  assert.equal(sanitizeMode('TDM'), 'tdm');
  assert.equal(sanitizeMode('arcade'), 'arcade');
  assert.equal(sanitizeMode('battle-royale'), null);
  assert.equal(sanitizeMode(7), null);
  assert.equal(sanitizeMode(undefined), null);
});

test('modeInfo y listModes describen objetivo y reglas de cada modo', () => {
  const all = listModes();
  assert.equal(all.length, 8);
  assert.deepEqual(all.map((m) => m.mode), MODES);
  for (const m of all) {
    assert.ok(m.label && m.objective, `${m.mode} necesita rótulo y objetivo`);
    assert.equal(typeof m.teamBased, 'boolean');
    assert.equal(typeof m.bots, 'boolean');
  }
  assert.equal(modeInfo('arcade').bots, false, 'arcade nunca añade bots');
  assert.equal(modeInfo('ffa').teamBased, false, 'ffa no tiene equipos aliados');
  assert.equal(modeInfo('tdm').target, KILLS_TO_WIN.tdm);
  assert.equal(modeInfo('ffa').target, KILLS_TO_WIN.ffa);
  assert.equal(modeInfo('arcade').timeLimit, null, 'arcade no tiene límite de tiempo');
  assert.equal(modeInfo('desconocido').mode, MODE_DEFAULT, 'modo inválido cae en el por defecto');
});

test('cambiar de modo reinicia el estado y no deja naves de más', () => {
  const m = freshMatch('koth');
  m.addPlayer('h1', { name: 'Humano', team: 'cyan' });
  m.fillWithBots();
  assert.equal(m.list().length, 8);
  m.setMode('arcade');
  assert.equal(m.mode, 'arcade');
  assert.equal(m.list().filter((p) => p.bot).length, 0, 'arcade limpia los bots');
  assert.equal(m.list().length, 1, 'solo queda el humano');
  assert.equal(m.phase, 'lobby');
  assert.equal(m.timeLeft, 0, 'arcade no tiene tiempo de partida');
  assert.deepEqual(m.score, { cyan: 0, coral: 0 });
});

// ───────────────────────────────────────────────── daño aliado / enemigo

test('en arcade nadie se hace daño entre sí: el enemigo son las rocas', () => {
  const bullet = { owner: 'p1', team: 'cyan' };
  assert.equal(isEnemyTarget('arcade', bullet, { id: 'p2', team: 'cyan', alive: true }), false);
  assert.equal(isEnemyTarget('arcade', bullet, { id: 'p1', team: 'cyan', alive: true }), false);
  assert.equal(areEnemies('arcade', { id: 'p1', team: 'cyan' }, { id: 'p2', team: 'cyan' }), false);

  // Y con balas reales: la nave aliada no pierde vida.
  const m = freshMatch('arcade');
  const a = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const b = m.addPlayer('p2', { name: 'B', team: 'cyan' });
  beginPlaying(m);
  advance(m, PROTECT_SECONDS + 0.3); // se acaba la protección de reaparición
  place(b, 600, 600);
  place(a, 600 - 120, 600, 0); // apuntando a B
  m.bullets = [];
  m.firePlayer(a);
  assert.equal(m.bullets.length, 1);
  advance(m, 0.5);
  assert.equal(b.hp, SHIP.maxHp, 'el aliado conserva la vida entera');
  assert.equal(b.alive, true);
});

test('en ffa solo el propio dueño es inmune a su bala (sin fuego amigo)', () => {
  const m = freshMatch('ffa');
  const a = m.addPlayer('p1', { name: 'A', team: 'f0' });
  const b = m.addPlayer('p2', { name: 'B', team: 'f1' });
  beginPlaying(m);
  advance(m, PROTECT_SECONDS + 0.3);

  assert.equal(isEnemyTarget('ffa', { owner: 'p1' }, b), true);
  assert.equal(isEnemyTarget('ffa', { owner: 'p1' }, a), false, 'su propia bala no le daña');

  place(b, 800, 600);
  place(a, 800 - 130, 600, 0);
  m.bullets = [];
  assert.equal(m.firePlayer(a), 1);
  advance(m, 0.6);
  assert.ok(b.hp < SHIP.maxHp, 'el rival de ffa sí recibe el impacto');
});

test('en koth/tdm solo cruza el daño entre equipos distintos', () => {
  const cyan = { id: 'c1', team: 'cyan', alive: true };
  const coral = { id: 'o1', team: 'coral', alive: true };
  for (const mode of ['koth', 'tdm']) {
    assert.equal(isEnemyTarget(mode, { owner: 'c1', team: 'cyan' }, coral), true);
    assert.equal(isEnemyTarget(mode, { owner: 'c1', team: 'cyan' }, cyan), false);
    assert.equal(areEnemies(mode, cyan, coral), true);
    assert.equal(areEnemies(mode, cyan, { id: 'c2', team: 'cyan' }), false);
  }
});

// ─────────────────────────────────────────────── koth / tdm / ffa: victoria

test('koth gana al llegar a la meta de puntos de colina', () => {
  const m = freshMatch('koth');
  const c = m.addPlayer('c1', { name: 'C', team: 'cyan' });
  m.addPlayer('o1', { name: 'O', team: 'coral' });
  beginPlaying(m);
  // Solo cyan dentro de la colina: suma puntos hasta cruzar la meta.
  place(c, HILL.x, HILL.y);
  m.score.cyan = SCORE_TO_WIN - 0.1;
  advance(m, 0.3);
  assert.equal(m.phase, 'ended');
  assert.equal(m.winner, 'cyan');
  assert.equal(m.winReason, 'meta');
  assert.equal(m.score.cyan, SCORE_TO_WIN, 'el marcador se recorta a la meta');
});

test('tdm suma las bajas de equipo y gana al alcanzar la meta', () => {
  const m = freshMatch('tdm');
  const a = m.addPlayer('c1', { name: 'C', team: 'cyan' });
  const b = m.addPlayer('o1', { name: 'O', team: 'coral' });
  beginPlaying(m);
  advance(m, PROTECT_SECONDS + 0.2);

  // Cinco bajas de cyan (protección ya caducada).
  for (let i = 0; i < 5; i++) {
    b.protectUntil = 0;
    m.damagePlayer(b, 100, a.id);
    assert.equal(b.alive, false);
    advance(m, RESPAWN_SECONDS + 0.1);
    b.protectUntil = 0;
  }
  advance(m, 0.1);
  assert.equal(m.score.cyan, 5, 'el marcador refleja las 5 bajas');
  assert.equal(m.score.coral, 0);

  m.teamKills.cyan = KILLS_TO_WIN.tdm;
  advance(m, 0.1);
  assert.equal(m.winner, 'cyan');
  assert.equal(m.winReason, 'meta');
});

test('regresión tdm: el punto es del equipo y sobrevive a desconexión o cambio de equipo', () => {
  const m = freshMatch('tdm');
  const killer = m.addPlayer('c1', { name: 'C', team: 'cyan' });
  const victim = m.addPlayer('o1', { name: 'O', team: 'coral' });
  beginPlaying(m);
  advance(m, PROTECT_SECONDS + 0.2);
  victim.protectUntil = 0;
  killer.protectUntil = 0;

  m.damagePlayer(victim, 100, killer.id);
  advance(m, 0.1);
  assert.equal(m.score.cyan, 1, 'suma el punto al matar a un rival');

  // 1) El autor se desconecta: el punto sigue siendo de cyan.
  m.removePlayer(killer.id);
  advance(m, 0.2);
  assert.equal(m.score.cyan, 1, 'no se pierde el punto al desconectar el autor');
  assert.equal(m.list().some((p) => p.id === killer.id), false);

  // 2) Otro jugador entra, mata y luego cambia de equipo: sus puntos quedan
  //    donde los sumó, no se mueven con él.
  const tarde = m.addPlayer('c2', { name: 'C2', team: 'cyan' });
  advance(m, RESPAWN_SECONDS + 0.2);
  victim.protectUntil = 0;
  tarde.protectUntil = 0;
  m.damagePlayer(victim, 100, tarde.id);
  advance(m, 0.1);
  assert.equal(m.score.cyan, 2);
  m.setTeam(tarde.id, 'coral');
  advance(m, 0.2);
  assert.equal(m.score.cyan, 2, 'el crédito no se traslada al cambiar de equipo');
  assert.equal(m.score.coral, 0);
});

test('ffa corona al piloto con más bajas y expone su id', () => {
  const m = freshMatch('ffa');
  const a = m.addPlayer('p1', { name: 'A', team: 'f0' });
  const b = m.addPlayer('p2', { name: 'B', team: 'f1' });
  m.addPlayer('p3', { name: 'C', team: 'f2' });
  beginPlaying(m);
  advance(m, PROTECT_SECONDS + 0.2);

  for (let i = 0; i < KILLS_TO_WIN.ffa; i++) {
    b.protectUntil = 0;
    m.damagePlayer(b, 100, a.id);
    advance(m, RESPAWN_SECONDS + 0.1);
  }
  advance(m, 0.2);
  assert.equal(m.phase, 'ended');
  assert.equal(m.winner, 'cyan'); // columna A del marcador = líder
  assert.equal(m.winnerId, 'p1', 'el ganador individual viaja en el snapshot');
  assert.equal(m.getPlayer('p1').kills, KILLS_TO_WIN.ffa);
});

test('ffa reparte facciones distintas y completa hasta 8 con bots', () => {
  const room = new Room('FFA1', { rng: mulberry32(3) });
  const host = fakeClient('p0');
  room.addClient(host, { name: 'p0' });
  assert.equal(room.setMode(host, 'ffa').ok, true, 'el anfitrión pone el modo ffa');

  const teams = new Set([room.match.getPlayer('p0').team]);
  for (let i = 1; i < MAX_HUMANS_PER_ROOM; i++) {
    const c = fakeClient(`p${i}`);
    const res = room.addClient(c, { name: c.name, team: 'cyan' }); // el equipo pedido se ignora
    assert.equal(res.ok, true);
    teams.add(res.team);
  }
  assert.equal(teams.size, MAX_HUMANS_PER_ROOM, 'cada humano tiene su propia facción');
  assert.ok([...teams].every((t) => FFA_TEAMS.includes(t)));
  const roster = room.rosterPayload();
  assert.equal(roster.teamBased, false);
  assert.equal(roster.players.length, MAX_HUMANS_PER_ROOM);
  assert.equal(roster.players.filter((p) => p.bot).length, 0, 'sala llena de humanos, sin bots');
});

test('ffa con pocos humanos rellena hasta 8 con bots reemplazables', () => {
  const room = new Room('FFA2', { rng: mulberry32(4) });
  const host = fakeClient('host');
  room.addClient(host, { name: 'host' });
  assert.equal(room.setMode(host, 'ffa').ok, true);
  room.refillBots();
  assert.equal(room.match.list().length, MAX_HUMANS_PER_ROOM);
  assert.equal(room.match.list().filter((p) => p.bot).length, MAX_HUMANS_PER_ROOM - 1);
  const late = fakeClient('late');
  room.addClient(late, { name: 'late' });
  assert.equal(room.match.list().length, MAX_HUMANS_PER_ROOM, 'el humano ocupa el puesto de un bot');
  assert.equal(room.match.list().filter((p) => p.bot).length, MAX_HUMANS_PER_ROOM - 2);
});

// ───────────────────────────────────────────────────── arcade cooperativo

test('arcade no añade bots y admite hasta 8 humanos aliados', () => {
  const room = new Room('COOP', { rng: mulberry32(6) });
  const host = fakeClient('host');
  room.addClient(host, { name: 'host', team: 'coral' });
  room.setMode(host, 'arcade');
  room.refillBots();
  assert.equal(room.match.list().filter((p) => p.bot).length, 0, 'nunca hay bots en cooperativo');

  for (let i = 1; i < MAX_HUMANS_PER_ROOM; i++) {
    const c = fakeClient(`p${i}`);
    const res = room.addClient(c, { name: c.name, team: 'coral' });
    assert.equal(res.ok, true, `el humano ${i} entra como aliado`);
    assert.equal(res.team, 'cyan', 'todos comparten bando aliado');
  }
  assert.equal(room.match.countHumans(), MAX_HUMANS_PER_ROOM);
  assert.equal(room.match.list().filter((p) => p.bot).length, 0);
  assert.equal(room.rosterPayload().arcadeLives, ARCADE.sharedLives);
});

test('arcade arranca sin límite de tiempo y con 5 oleadas y 12 reapariciones', () => {
  const m = freshMatch('arcade');
  m.addPlayer('p1', { name: 'A', team: 'cyan' });
  m.addPlayer('p2', { name: 'B', team: 'cyan' });
  beginPlaying(m, { clearRocks: false });
  assert.equal(m.timeLeft, 0, 'sin reloj: cooperativo no se pierde por tiempo');
  assert.equal(m.wave, 1);
  assert.equal(m.lives, ARCADE.sharedLives);
  // v0.8: las rocas son decorado/cobertura (no cuentan para limpiar la oleada).
  assert.equal(m.asteroids.length, ARCADE_ROCKS);
  assert.ok(m.spawnQueue.length > 0, 'la oleada son enemigos');
  const snap = m.snapshot();
  assert.equal(snap.gm, 'arcade');
  assert.equal(snap.wv, 1);
  assert.equal(snap.lv, ARCADE.sharedLives);
});

test('arcade avanza oleadas finitas: las rocas son decorado y no bloquean la oleada', () => {
  const m = freshMatch('arcade');
  m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m, { clearRocks: false });
  // Arcade 2.0: una oleada se limpia cuando no quedan enemigos ni jefe; las
  // rocas siguen ahí como cobertura y NO cuentan.
  const clearWave = () => {
    m.enemies = [];
    m.spawnQueue = [];
    m.enemyShots = [];
    m.boss = null;
  };

  // Limpiamos los enemigos con las rocas aún en pie: la oleada avanza igual.
  clearWave();
  assert.ok(m.asteroids.length > 0);
  advance(m, 1.2);
  assert.equal(m.wave, 1);

  // Pasado el retardo, empieza la oleada 2; las rocas se reponen hasta el tope.
  advance(m, ARCADE.waveDelay + 0.2);
  assert.equal(m.wave, 2);
  assert.ok(m.asteroids.length >= ARCADE_ROCKS);
  assert.ok(m.asteroids.length <= ARCADE_ROCKS * 4, 'sin crecer sin control');

  // Vaciamos las oleadas restantes (con sus pausas de mejora): se gana al
  // completar la decimoquinta (jefe final).
  for (let guard = 0; guard < 60 && m.phase !== 'ended'; guard++) {
    clearWave();
    advance(m, ARCADE.waveDelay + 0.2);
    if (m.arcadePhase === 'intermission') advance(m, 10);
  }
  assert.equal(m.wave, ARCADE.wavesToWin);
  assert.equal(m.phase, 'ended');
  assert.equal(m.winner, 'victory');
  assert.equal(m.winReason, 'oleadas');

  // Sin reinicios infinitos: pasado mucho tiempo sigue terminada.
  advance(m, 30);
  assert.equal(m.phase, 'ended', 'la victoria no se reinicia sola');
});

test('arcade pierde al agotar la reserva común con todos fuera', () => {
  const m = freshMatch('arcade');
  const a = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const b = m.addPlayer('p2', { name: 'B', team: 'cyan' });
  beginPlaying(m, { clearRocks: false });
  m.lives = 1; // queda una sola reaparición en la reserva

  a.protectUntil = 0;
  b.protectUntil = 0;
  m.damagePlayer(a, 100, null); // gasta la reserva: A espera su reaparición
  assert.equal(m.lives, 0);
  advance(m, 0.1);
  assert.equal(m.phase, 'playing', 'con una nave en la cola de espera aún no se pierde');

  // A vuelve (la reaparición ya estaba pagada antes de agotar la reserva).
  advance(m, RESPAWN_SECONDS + 0.2);
  assert.equal(a.alive, true, 'la última reaparición pagada se respeta');

  // Ahora ya no hay reserva: cada baja es definitiva.
  a.protectUntil = 0;
  b.protectUntil = 0;
  m.damagePlayer(a, 100, null);
  m.damagePlayer(b, 100, null);
  const snap = m.snapshot();
  assert.equal(snap.lv, 0);
  assert.ok(snap.ps.some((p) => (p[8] & FLAG.ELIMINATED) !== 0), 'las naves quedan marcadas como eliminadas');
  advance(m, 0.2);
  assert.equal(m.phase, 'ended');
  assert.equal(m.winner, 'defeat');
  assert.equal(m.winReason, 'reserva');

  advance(m, 20);
  assert.equal(m.phase, 'ended', 'la derrota no se reinicia sola');
});

test('arcade suma puntos compartidos por rocas destruidas', () => {
  const m = freshMatch('arcade');
  m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m, { clearRocks: false });
  const before = m.score.cyan;
  const rock = m.asteroids[0];
  assert.ok(rock, 'la oleada arranca con rocas');
  m.destroyAsteroid(rock, 'p1', { byShot: true });
  assert.ok(m.score.cyan > before, 'destruir rocas da puntos al equipo');
  assert.equal(m.score.coral, 0, 'no hay marcador rival en cooperativo');
});

// ─────────────────────────────────────────── autoridad del cambio de modo

test('solo el anfitrión cambia el modo y solo fuera de partida', () => {
  const room = new Room('MOD1', { rng: mulberry32(9) });
  const host = fakeClient('host');
  const otro = fakeClient('otro');
  room.addClient(host, { name: 'host' });
  room.addClient(otro, { name: 'otro' });

  // Otro jugador no puede.
  assert.deepEqual(room.setMode(otro, 'ffa'), { ok: false, reason: 'no_eres_host' });
  assert.equal(room.match.mode, MODE_DEFAULT);

  // Un modo inventado tampoco.
  assert.deepEqual(room.setMode(host, 'survival'), { ok: false, reason: 'modo_invalido' });

  // El anfitrión sí, en lobby.
  const ok = room.setMode(host, 'tdm');
  assert.equal(ok.ok, true);
  assert.equal(room.match.mode, 'tdm');
  assert.equal(otro.last('roster')?.mode, 'tdm', 'el roster informa del modo a todos');

  // En partida (countdown/playing) queda bloqueado.
  room.startMatch();
  assert.equal(room.match.phase, 'countdown');
  assert.deepEqual(room.setMode(host, 'ffa'), { ok: false, reason: 'en_partida' });
  assert.equal(room.match.mode, 'tdm');

  room.match.countdown = 0;
  room.match.tick(DT);
  assert.equal(room.match.phase, 'playing');
  assert.deepEqual(room.setMode(host, 'arcade'), { ok: false, reason: 'en_partida' });
  assert.equal(room.match.mode, 'tdm');

  // Al terminar vuelve a permitirse.
  room.match.endMatch('cyan', 'meta');
  assert.equal(room.setMode(host, 'arcade').ok, true);
  assert.equal(room.match.mode, 'arcade');
});

test('cambiar de equipo solo se permite en lobby o al terminar', () => {
  const room = new Room('MOD2', { rng: mulberry32(10) });
  const host = fakeClient('host');
  room.addClient(host, { name: 'host', team: 'cyan' });
  assert.equal(room.changeTeam(host, 'coral').ok, true);
  assert.equal(room.match.getPlayer('host').team, 'coral');

  room.startMatch();
  assert.deepEqual(room.changeTeam(host, 'cyan'), { ok: false, reason: 'en_partida' });
  room.match.countdown = 0;
  room.match.tick(DT);
  assert.deepEqual(room.changeTeam(host, 'cyan'), { ok: false, reason: 'en_partida' });
  assert.equal(room.match.getPlayer('host').team, 'coral', 'el equipo no se mueve en partida');

  room.match.endMatch('coral', 'meta');
  assert.equal(room.changeTeam(host, 'cyan').ok, true);
});

// ────────────────────────────────────── protección de spawn al empezar

test('la protección de spawn no se consume en la cuenta atrás y arranca al jugar', () => {
  const m = freshMatch('koth');
  m.addPlayer('p1', { name: 'A', team: 'cyan' });
  m.startMatch();
  assert.equal(m.phase, 'countdown');
  advance(m, 5.9); // casi toda la cuenta atrás de 6 s
  assert.equal(m.phase, 'countdown');
  const p = m.getPlayer('p1');
  assert.ok(p.protectUntil > m.time, 'seguimos protegidos durante la cuenta atrás');

  // Termina la cuenta atrás: la protección se reactiva entera.
  const atGo = m.time + DT;
  advance(m, 0.2);
  assert.equal(m.phase, 'playing');
  assert.ok(
    p.protectUntil >= atGo + PROTECT_SECONDS - 0.05,
    'al empezar a jugar la nave queda protegida los 2.5 s completos',
  );

  // Y caduca: sin protección, un impacto hace daño.
  advance(m, PROTECT_SECONDS + 0.2);
  const hpBefore = p.hp;
  m.damagePlayer(p, BULLET.damage, null);
  assert.ok(p.hp < hpBefore, 'pasada la protección el daño entra');
});

test('caos orbital publica el piloto ganador (wi) igual que ffa', () => {
  for (const [mode, target] of [['chaos', 30], ['ffa', 15]]) {
    const m = new Match({ rng: mulberry32(3), mode });
    m.addPlayer('a', { name: 'A' });
    m.addPlayer('b', { name: 'B' });
    m.startMatch();
    for (let i = 0; i < 400 && m.phase !== 'playing'; i++) m.tick(1 / 30);
    m.getPlayer('a').kills = 1;
    m.getPlayer('b').kills = target;
    for (let i = 0; i < 3 && m.phase !== 'ended'; i++) m.tick(1 / 30);
    assert.equal(m.phase, 'ended', `${mode}: termina al llegar a la meta`);
    assert.equal(m.snapshot().wi, 'b', `${mode}: el ganador es el piloto con ${target} bajas`);
  }
});

test('ffa y caos: a igualdad de bajas lidera quien tiene menos muertes', () => {
  for (const mode of ['ffa', 'chaos']) {
    const m = new Match({ rng: mulberry32(5), mode });
    m.addPlayer('a', { name: 'A' });
    m.addPlayer('b', { name: 'B' });
    m.startMatch();
    for (let i = 0; i < 400 && m.phase !== 'playing'; i++) m.tick(1 / 30);
    Object.assign(m.getPlayer('a'), { kills: 4, deaths: 1 });
    Object.assign(m.getPlayer('b'), { kills: 4, deaths: 6 });
    m.tick(1 / 30);
    assert.equal(m.ffaLeader, 'a', `${mode}: menos muertes desempata a favor`);
  }
});

test('caos orbital: el respawn evita a los rivales y nunca cae en una cobertura', async () => {
  const { pointInCover } = await import('../../shared/battlefield.js');
  const { torusDistance } = await import('../../shared/physics.js');
  const m = new Match({ rng: mulberry32(9), mode: 'chaos', battlefield: 'citadel', tactical: true });
  const ids = ['a', 'b', 'c', 'd'];
  for (const id of ids) m.addPlayer(id, { name: id.toUpperCase() });
  m.startMatch();
  for (let i = 0; i < 400 && m.phase !== 'playing'; i++) m.tick(1 / 30);
  const victim = m.getPlayer('a');
  // Tres rivales acampan justo en el ancla de spawn del equipo de la víctima.
  const camp = m.spawns?.[victim.team] ?? { x: m.world.w / 4, y: m.world.h / 2 };
  for (const id of ['b', 'c', 'd']) Object.assign(m.getPlayer(id), { x: camp.x, y: camp.y, alive: true });
  let nearest = Infinity;
  for (let i = 0; i < 40; i++) {
    m.spawnPlayer(victim);
    for (const c of m.covers) assert.ok(!pointInCover(victim.x, victim.y, c, m.world), 'nunca dentro de una cobertura');
    nearest = Math.min(nearest, torusDistance(victim.x, victim.y, camp.x, camp.y, m.world));
  }
  assert.ok(nearest > 400, `ningún respawn junto a los campeadores (mínimo ${Math.round(nearest)} px)`);
});
