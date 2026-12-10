// Tests unitarios de la autoridad de combate táctico (servidor).
//
// Cubren: contrato de coberturas, escopeta de plasma, esquiva lateral, derribo
// y rescate, doble contador de bajas, protocolo del snapshot `tac` y la
// separación estricta entre perfil táctico (koth/tdm) y juego clásico
// (ffa/arcade).
//
// Ninguno de estos tests modifica el comportamiento histórico: los tests
// clásicos construyen `new Match(...)` sin `tactical` y deben seguir igual.

import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { Room } from '../../server/room.js';
import { TACTICAL, isTacticalMode, tacticalActive, coverLayout } from '../../shared/tactical.js';
import { buildBattlefield } from '../../shared/battlefield.js';
import { sanitizeInput, sanitizeWeapon, arenaWorld, spawnArea } from '../../shared/rules.js';
import { mulberry32, torusDistance } from '../../shared/physics.js';
import {
  DT,
  SHIP,
  BULLET,
  HILL,
  ARENAS,
  RESPAWN_SECONDS,
  PROTECT_SECONDS,
  WEAPON_DEFAULT,
  NET,
} from '../../shared/constants.js';

// ─────────────────────────────────────────────────────────────────── helpers

function freshTactical(mode = 'koth', seed = 7) {
  return new Match({ rng: mulberry32(seed), seed, mode, tactical: true });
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
  const steps = Math.max(0, Math.round(seconds / DT));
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

/** Deja a todos los supervivientes sin ventana de protección de aparición. */
function dropProtection(m) {
  for (const p of m.list()) p.protectUntil = 0;
}

const eventsOf = (m, kind) => m.snapshot().ev?.filter?.((e) => e.k === kind) ?? [];

// ────────────────────────────────────────────────────────── contrato táctico

test('TACTICAL conserva los valores del contrato y añade solo topes', () => {
  assert.deepEqual(
    { ...TACTICAL.shotgun },
    {
      pellets: 7,
      damage: 16,
      speed: 2200, // Plasma v2: 302.5 px de recorrido desde el spawn, llegada mucho antes
      life: .1375,
      cooldown: .85,
      spread: .12,
      maxLive: 14,
      maxPellets: 9,
      rapidFactor: .65,
      spreadBonus: 2,
    },
  );
  assert.equal(TACTICAL.dash.speed, 520);
  assert.equal(TACTICAL.dash.cooldown, 2.6);
  assert.equal(TACTICAL.cover.count, 12);
  assert.equal(TACTICAL.cover.radius, 62);
  assert.equal(TACTICAL.cover.hp, 320);
  assert.equal(TACTICAL.downed.seconds, 12);
  assert.equal(TACTICAL.downed.hp, 50);
  assert.equal(TACTICAL.downed.reviveSeconds, 2.5);
  assert.equal(TACTICAL.downed.reviveHp, 45);
});

test('isTacticalMode y tacticalActive: perfil Y modo, nunca uno solo', () => {
  assert.equal(isTacticalMode('koth'), true);
  assert.equal(isTacticalMode('tdm'), true);
  assert.equal(isTacticalMode('ffa'), false);
  assert.equal(isTacticalMode('arcade'), false);
  assert.equal(tacticalActive(true, 'koth'), true);
  assert.equal(tacticalActive(true, 'tdm'), true);
  assert.equal(tacticalActive(true, 'ffa'), false, 'perfil sí, modo no');
  assert.equal(tacticalActive(false, 'koth'), false, 'modo sí, perfil no');
  assert.equal(tacticalActive(undefined, 'koth'), false);
});

test('Match sin `tactical` conserva el juego clásico (API directa intacta)', () => {
  const classic = new Match({ rng: mulberry32(3), mode: 'koth' });
  classic.addPlayer('p1', { name: 'A', team: 'cyan' });
  assert.equal(classic.tacticalProfile, false);
  assert.equal(classic.tacticalActive, false);
  assert.deepEqual(classic.covers, [], 'sin coberturas en el juego clásico');
  const snap = classic.snapshot();
  assert.equal(snap.tac.on, false);
  assert.deepEqual(snap.tac.cs, []);
  assert.equal(snap.ps[0].length, 15, 'el array clásico de jugador no cambia');
});

test('la sala del prototipo activa el perfil táctico y respeta el modo', () => {
  const room = new Room('TAC1', { rng: mulberry32(5) });
  assert.equal(room.match.tacticalProfile, true, 'Room => perfil táctico');
  assert.equal(room.tacticalActive, true, 'koth es táctico');
  // v0.2: la sala nueva juega en la Ciudadela, así que su parque de coberturas
  // es el del MAPA (se compara contra la geometría real, no contra el 12 legacy
  // de `orbit`).
  assert.equal(room.battlefield, 'citadel');
  assert.equal(
    room.match.covers.length,
    buildBattlefield('citadel', room.match.world, room.match.seed).covers.length,
  );
  assert.ok(room.match.covers.length > 0);

  const host = { playerId: 'h', name: 'h', team: null, roomCode: null, rematchVote: false, sent: [], send(o) { this.sent.push(o); }, sendRaw(s) { this.sent.push(JSON.parse(s)); }, last(t) { for (let i = this.sent.length - 1; i >= 0; i--) if (this.sent[i].t === t) return this.sent[i]; return null; } };
  room.addClient(host, { name: 'h', team: 'cyan' });

  assert.equal(room.setMode(host, 'ffa').ok, true);
  assert.equal(room.tacticalActive, false, 'ffa no es táctico aunque el perfil siga');
  assert.deepEqual(room.match.covers, [], 'ffa conserva su juego clásico');

  assert.equal(room.setMode(host, 'tdm').ok, true);
  assert.equal(room.tacticalActive, true);
  assert.equal(
    room.match.covers.length,
    buildBattlefield('citadel', room.match.world, room.match.seed).covers.length,
    'vuelven las coberturas',
  );
  assert.equal(room.rosterPayload().tactical, true, 'el roster informa del perfil');
});

// ────────────────────────────────────────────────────────────── coberturas

test('coverLayout es determinista, equilibrado y sin solapes en las 4 arenas', () => {
  for (const arena of Object.keys(ARENAS)) {
    const w = arenaWorld(arena);
    for (const seed of [1, 7, 12345, 777, 90210]) {
      const covers = coverLayout(w, seed, { count: TACTICAL.cover.count, radius: TACTICAL.cover.radius });
      assert.equal(covers.length, TACTICAL.cover.count, `${arena}/${seed} debe tener 12`);
      // Determinista.
      assert.deepEqual(coverLayout(w, seed, { count: TACTICAL.cover.count, radius: TACTICAL.cover.radius }), covers);
      for (let i = 0; i < covers.length; i++) {
        const c = covers[i];
        assert.ok(c.x >= 0 && c.x < w.w && c.y >= 0 && c.y < w.h, 'dentro de la arena');
        // No encima de la colina.
        assert.ok(
          torusDistance(c.x, c.y, w.w / 2, w.h / 2, w) >= TACTICAL.cover.radius + HILL.radius,
          `${arena}/${seed}: cobertura sobre la colina`,
        );
        // Ni en la zona de aparición de ningún equipo.
        for (const team of ['cyan', 'coral']) {
          const s = spawnArea(team, w);
          assert.ok(
            torusDistance(c.x, c.y, s.x, s.y, w) >= TACTICAL.cover.radius,
            `${arena}/${seed}: cobertura en el spawn ${team}`,
          );
        }
        for (let j = i + 1; j < covers.length; j++) {
          assert.ok(
            torusDistance(c.x, c.y, covers[j].x, covers[j].y, w) >= TACTICAL.cover.radius * 2,
            `${arena}/${seed}: coberturas solapadas`,
          );
        }
      }
    }
  }
});

test('las coberturas se regeneran al cambiar de arena y al remachar', () => {
  const m = freshTactical('koth', 21);
  const before = m.covers.map((c) => [c.x, c.y]);
  assert.equal(m.covers.length, TACTICAL.cover.count);

  assert.equal(m.applySettings({ arena: 'huge' }), true);
  assert.equal(m.world.w, ARENAS.huge.w);
  assert.equal(m.covers.length, TACTICAL.cover.count, 'otra arena, otras coberturas');
  assert.ok(m.covers.every((c) => c.x < ARENAS.huge.w && c.y < ARENAS.huge.h));
  assert.notDeepEqual(m.covers.map((c) => [c.x, c.y]), before);

  // Dañar una cobertura y empezar partida: el parque vuelve entero.
  m.covers[0].hp = 1;
  m.startMatch();
  assert.ok(m.covers.every((c) => c.hp === c.maxHp), 'el rematch reconstruye las coberturas');
});

// ─────────────────────────────────────────────────────────────── sanitizeInput

test('sanitizeInput acepta los campos tácticos de forma estricta', () => {
  assert.deepEqual(sanitizeInput({ seq: 1, weapon: 'plasma', dash: -1, interact: true }), {
    seq: 1,
    rot: 0,
    thrust: false,
    brake: false,
    fire: false,
    boost: false,
    weapon: 'plasma',
    dash: -1,
    interact: true,
  });
  // Valores basura se normalizan a algo seguro.
  const junk = sanitizeInput({ seq: 2, weapon: 'láser', dash: 9, interact: 'sí' });
  assert.equal(junk.weapon, WEAPON_DEFAULT);
  assert.equal(junk.dash, 1);
  assert.equal(junk.interact, false);
  assert.equal(sanitizeWeapon('AUTO'), 'auto');
  assert.equal(sanitizeWeapon('plasma'), 'plasma');
  assert.equal(sanitizeWeapon('nuke'), null);
});

test('sin campos tácticos el input sigue teniendo exactamente los 6 clásicos', () => {
  const input = sanitizeInput({ seq: 4, rot: 1, thrust: true, fire: true, boost: false });
  assert.deepEqual(Object.keys(input).sort(), ['boost', 'brake', 'fire', 'rot', 'seq', 'thrust']);
  assert.equal(input.weapon, undefined);
  assert.equal(input.dash, undefined);
  assert.equal(input.interact, undefined);
});

// ───────────────────────────────────────────────────────────── escopeta plasma

test('la escopeta dispara 7 perdigones de daño 16 con vida y cooldown propios', () => {
  const m = freshTactical('koth', 31);
  const p = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 400, 400, 0);
  beginPlaying(m);
  dropProtection(m);
  p.weapon = 'plasma';
  const shots = m.firePlayer(p);
  assert.equal(shots, TACTICAL.shotgun.pellets);
  assert.equal(m.bullets.length, 7);
  for (const b of m.bullets) {
    assert.equal(b.kind, 'plasma');
    assert.equal(b.damage, TACTICAL.shotgun.damage);
    assert.equal(b.life, TACTICAL.shotgun.life);
    assert.ok(Math.hypot(b.vx, b.vy) >= TACTICAL.shotgun.speed - 1, 'vuela a la velocidad del contrato');
  }
  assert.ok(Math.abs(p.fireCd - TACTICAL.shotgun.cooldown) < 1e-9, 'cooldown .85 s');

  // A corto alcance los perdigones caen antes de 0.2 s (vida .1375).
  advance(m, 0.2);
  assert.equal(m.bullets.length, 0, 'los perdigones caducan solos');
});

test('Plasma v2 conserva alcance y no pierde el impacto del último tick fraccional (offset real de spawn)', () => {
  const m = freshTactical('koth', 311);
  const shooter = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const enemy = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  m.covers = [];
  m.asteroids = [];
  shooter.assist = false;
  place(shooter, 400, 600, 0);
  // Geometría real (shared/physics.js, spawnBullet): el perdigón central
  // (offset angular 0, índice 3 de 7) nace SHIP.radius+6 = 19 px por delante
  // del centro del tirador y recorre speed*life = 302.5 px desde ahí. Su punto
  // final queda a 19+302.5 = 321.5 px del tirador; el centro enemigo puede
  // estar como mucho otros SHIP.radius+BULLET.radius = 16.5 px más allá.
  const spawnOffset = SHIP.radius + 6;
  const travel = TACTICAL.shotgun.speed * TACTICAL.shotgun.life;
  const hitDist = SHIP.radius + BULLET.radius;
  // Centro enemigo a hitDist-0.1 del punto final: el subpaso anterior está
  // ~5.93 px antes (302.5/ceil(302.5/6)) y queda fuera de radio; solo el
  // último punto, ya con la vida agotada, puede tocar.
  place(enemy, 400 + spawnOffset + travel + hitDist - 0.1, 600, Math.PI);
  shooter.weapon = 'plasma';
  m.firePlayer(shooter);
  assert.equal(m.bullets[3].x, 400 + spawnOffset, 'spawn real: 19 px desde el centro, 6 más allá del morro');
  assert.equal(m.bullets[3].y, 600, 'el perdigón central sale sobre el eje');
  // Un paso de simulación deliberadamente mayor que la vida del perdigón debe
  // recorrer solo esa vida, comprobar el punto final y no regalar alcance.
  m.stepBullets(1);
  assert.equal(enemy.hp, SHIP.maxHp - TACTICAL.shotgun.damage, 'solo el perdigón central toca en el punto final');
  assert.equal(m.bullets.length, 0, 'el perdigón caduca tras ese último punto');
});

test('Plasma v2 no atraviesa cobertura ni asteroide a 2200 px/s', () => {
  const coverMatch = freshTactical('koth', 312);
  const shooter = coverMatch.addPlayer('p1', { name: 'A', team: 'cyan' });
  const enemy = coverMatch.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(coverMatch);
  dropProtection(coverMatch);
  place(shooter, 400, 600, 0);
  place(enemy, 790, 600, Math.PI);
  coverMatch.covers = [{ id: 1, x: 620, y: 600, r: 8, hp: 320, maxHp: 320 }];
  shooter.weapon = 'plasma';
  coverMatch.firePlayer(shooter);
  advance(coverMatch, 0.1);
  assert.ok(coverMatch.covers[0].hp < 320, 'la cobertura fina intercepta el barrido');
  assert.equal(enemy.hp, SHIP.maxHp, 'la nave detrás de la cobertura queda intacta');

  const rockMatch = freshTactical('koth', 313);
  const rockShooter = rockMatch.addPlayer('p1', { name: 'A', team: 'cyan' });
  const rockEnemy = rockMatch.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(rockMatch);
  dropProtection(rockMatch);
  place(rockShooter, 400, 600, 0);
  place(rockEnemy, 790, 600, Math.PI);
  rockMatch.covers = [];
  rockMatch.asteroids = [{ id: 1, x: 620, y: 600, vx: 0, vy: 0, size: 0, hp: 320, shape: [] }];
  rockShooter.weapon = 'plasma';
  rockMatch.firePlayer(rockShooter);
  advance(rockMatch, 0.1);
  assert.ok(rockMatch.asteroids[0].hp < 320, 'el asteroide intercepta el barrido');
  assert.equal(rockEnemy.hp, SHIP.maxHp, 'la nave detrás del asteroide queda intacta');
});

test('Plasma v2 impacta justo dentro del alcance (338 px centro a centro, tirador quieto)', () => {
  const m = freshTactical('koth', 314);
  const shooter = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const enemy = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  m.covers = [];
  m.asteroids = [];
  shooter.assist = false;
  place(shooter, 400, 600, 0);
  // Alcance máximo centro a centro del perdigón central: spawn (19 px) +
  // recorrido (2200*.1375 = 302.5 px) + radios al tocar (13+3.5 px) = 338 px.
  const maxCentreDist = (SHIP.radius + 6) + TACTICAL.shotgun.speed * TACTICAL.shotgun.life + SHIP.radius + BULLET.radius;
  place(enemy, 400 + maxCentreDist - 0.1, 600, Math.PI);
  shooter.weapon = 'plasma';
  m.firePlayer(shooter);
  advance(m, 0.2);
  assert.equal(enemy.hp, SHIP.maxHp - TACTICAL.shotgun.damage, 'solo el perdigón central alcanza el borde interior');
  assert.equal(m.bullets.length, 0, 'los perdigones caducan en su vida .1375');
});

test('Plasma v2 no impacta justo fuera del alcance (338 px centro a centro, tirador quieto)', () => {
  const m = freshTactical('koth', 315);
  const shooter = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const enemy = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  m.covers = [];
  m.asteroids = [];
  shooter.assist = false;
  place(shooter, 400, 600, 0);
  // 0.1 px más allá del alcance del test anterior: el punto final del
  // perdigón central queda a 16.6 px del centro enemigo (> 13+3.5).
  const maxCentreDist = (SHIP.radius + 6) + TACTICAL.shotgun.speed * TACTICAL.shotgun.life + SHIP.radius + BULLET.radius;
  place(enemy, 400 + maxCentreDist + 0.1, 600, Math.PI);
  shooter.weapon = 'plasma';
  m.firePlayer(shooter);
  advance(m, 0.2);
  assert.equal(enemy.hp, SHIP.maxHp, 'ningún perdigón regala alcance extra');
  assert.equal(m.bullets.length, 0, 'los perdigones caducan antes de llegar');
});

test('Plasma v2 hereda la velocidad del tirador (hacia delante, atrás y lateral)', () => {
  // spawnBullet suma BULLET.inherited (0.35) de la velocidad de la nave a la
  // del perdigón central: se comprueba el vector resultante en tres direcciones.
  const velocityCases = [
    ['hacia delante', 400, 0],
    ['hacia atrás', -400, 0],
    ['lateral', 0, 400],
  ];
  velocityCases.forEach(([name, vx, vy], idx) => {
    const m = freshTactical('koth', 316 + idx);
    const shooter = m.addPlayer('p1', { name: 'A', team: 'cyan' });
    m.addPlayer('p2', { name: 'B', team: 'coral' });
    beginPlaying(m);
    dropProtection(m);
    m.covers = [];
    m.asteroids = [];
    shooter.assist = false;
    place(shooter, 400, 600, 0);
    shooter.vx = vx;
    shooter.vy = vy;
    shooter.weapon = 'plasma';
    assert.equal(m.firePlayer(shooter), TACTICAL.shotgun.pellets);
    const centre = m.bullets[3];
    assert.ok(
      Math.abs(centre.vx - (TACTICAL.shotgun.speed + vx * BULLET.inherited)) < 1e-9,
      `${name}: vx heredada ${centre.vx}`,
    );
    assert.ok(
      Math.abs(centre.vy - vy * BULLET.inherited) < 1e-9,
      `${name}: vy heredada ${centre.vy}`,
    );
  });

  // Consecuencia sobre el recorrido (stepBullets(1) aísla el vuelo: tras el
  // spawn ni el tirador ni el blanco avanzan). Avanzando a 400 px/s el centro
  // va a 2340 px/s y recorre 321.75 px desde el spawn: alcanza a un enemigo a
  // 350 px (> 338 px quieto). Retrocediendo va a 2060 px/s y recorre 283.25 px:
  // ya no alcanza a uno a 336 px (< 338 px quieto).
  const reachCases = [
    { name: 'tirador avanzando', vx: 400, enemyDist: 350, expectedHp: SHIP.maxHp - TACTICAL.shotgun.damage },
    { name: 'tirador retrocediendo', vx: -400, enemyDist: 336, expectedHp: SHIP.maxHp },
  ];
  reachCases.forEach(({ name, vx, enemyDist, expectedHp }, idx) => {
    const m = freshTactical('koth', 319 + idx);
    const shooter = m.addPlayer('p1', { name: 'A', team: 'cyan' });
    const enemy = m.addPlayer('p2', { name: 'B', team: 'coral' });
    beginPlaying(m);
    dropProtection(m);
    m.covers = [];
    m.asteroids = [];
    shooter.assist = false;
    place(shooter, 400, 600, 0);
    shooter.vx = vx;
    place(enemy, 400 + enemyDist, 600, Math.PI);
    shooter.weapon = 'plasma';
    m.firePlayer(shooter);
    m.stepBullets(1);
    assert.equal(enemy.hp, expectedHp, name);
    assert.equal(m.bullets.length, 0, 'los perdigones caducan tras su vida');
  });
});

test('Plasma v2 no atraviesa una pared rectangular fina (4 px) a 2200 px/s', () => {
  const m = freshTactical('koth', 321);
  const shooter = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const enemy = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  // Pared axis-aligned de 4 px de grosor (eje x) x 200 px de alto, centrada en
  // (620,600): en un tick DT el perdigón avanza 2200/60 = 36.7 px, muy por
  // encima de la ventana de contacto (4+2*3.5 = 11 px). Sin subpasos, túnel.
  const wall = {
    id: 99, x: 620, y: 600, w: 4, h: 200,
    r: Math.hypot(4, 200) / 2, hp: 1000, maxHp: 1000, kind: 'wall',
  };
  m.covers = [wall];
  m.asteroids = [];
  shooter.assist = false;
  place(shooter, 400, 600, 0);
  // A 300 px del tirador: dentro del alcance quieto (338 px); si hubiera
  // túnel, el perdigón central lo tocaría.
  place(enemy, 700, 600, Math.PI);
  shooter.weapon = 'plasma';
  m.firePlayer(shooter);
  advance(m, 0.2);
  assert.ok(wall.hp < 1000, 'la pared fina intercepta el barrido');
  assert.equal(m.covers.length, 1, 'la pared aguanta la volea');
  assert.equal(enemy.hp, SHIP.maxHp, 'la nave detrás de la pared queda intacta');
  assert.equal(m.bullets.length, 0, 'ningún perdigón sigue vivo tras la pared');
});

test('Plasma v2 impacta a un rival que se acerca aunque parta fuera del alcance quieto', () => {
  const m = freshTactical('koth', 322);
  const shooter = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const enemy = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  m.covers = [];
  m.asteroids = [];
  shooter.assist = false;
  place(shooter, 400, 600, 0);
  // Enemigo a 355 px (fuera de los 338 px quietos) acercándose a -300 px/s:
  // el cierre acorta el encuentro dentro de la vida .1375 del perdigón.
  place(enemy, 755, 600, Math.PI);
  enemy.vx = -300;
  shooter.weapon = 'plasma';
  m.firePlayer(shooter);
  advance(m, 0.2);
  assert.equal(enemy.hp, SHIP.maxHp - TACTICAL.shotgun.damage, 'el perdigón central intercepta al rival que se acerca');
  assert.equal(m.bullets.length, 0);
});

test('Plasma v2 no alcanza a un rival que se aleja aunque parta dentro del alcance quieto', () => {
  const m = freshTactical('koth', 323);
  const shooter = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const enemy = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  m.covers = [];
  m.asteroids = [];
  shooter.assist = false;
  place(shooter, 400, 600, 0);
  // Enemigo a 320 px (dentro de los 338 px quietos) alejándose a +300 px/s:
  // el perdigón caduca antes de cerrar la distancia.
  place(enemy, 720, 600, Math.PI);
  enemy.vx = 300;
  shooter.weapon = 'plasma';
  m.firePlayer(shooter);
  advance(m, 0.2);
  assert.equal(enemy.hp, SHIP.maxHp, 'el rival en retirada sale del alcance antes del impacto');
  assert.equal(m.bullets.length, 0, 'los perdigones caducan sin tocarlo');
});

test('Plasma v2 impacta a un rival que cruza el eje en el instante del disparo central', () => {
  const m = freshTactical('koth', 324);
  const shooter = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const enemy = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  m.covers = [];
  m.asteroids = [];
  shooter.assist = false;
  place(shooter, 400, 600, 0);
  // Rival en (650,570) cruzando hacia abajo a +300 px/s: a los ~0.1 s (6
  // ticks) está a ~1.5 px del eje y el perdigón central barre x 602-639 en
  // ese tick, dentro de su radio de impacto (13+3.5 px).
  place(enemy, 650, 570, Math.PI);
  enemy.vy = 300;
  shooter.weapon = 'plasma';
  m.firePlayer(shooter);
  advance(m, 0.2);
  assert.equal(enemy.hp, SHIP.maxHp - TACTICAL.shotgun.damage, 'el cruce por el eje recibe el perdigón central');
  assert.equal(m.bullets.length, 0);
});

test('con el arma automática el juego clásico sigue intacto', () => {
  const m = freshTactical('koth', 32);
  const p = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 400, 400, 0);
  beginPlaying(m);
  dropProtection(m);
  assert.equal(m.firePlayer(p), 1, 'auto = una bala');
  assert.equal(m.bullets[0].kind, 'auto');
  assert.equal(m.bullets[0].damage, BULLET.damage);
  assert.equal(m.bullets[0].life, BULLET.life);
});

test('los buffs no disparan el daño del plasma a niveles absurdos', () => {
  const m = freshTactical('koth', 33);
  const p = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 400, 400, 0);
  beginPlaying(m);
  dropProtection(m);
  p.weapon = 'plasma';
  p.buffs.rapid = 8;
  p.buffs.spread = 8;
  const n = m.firePlayer(p);
  assert.equal(n, TACTICAL.shotgun.maxPellets, 'tope duro de perdigones por volea');
  assert.ok(n <= TACTICAL.shotgun.maxPellets);
  const cd = p.fireCd;
  assert.ok(cd < TACTICAL.shotgun.cooldown && cd > TACTICAL.shotgun.cooldown * 0.5, `cooldown razonable: ${cd}`);

  // El tope de balas vivas también se respeta en plasma.
  m.bullets = [];
  p.fireCd = 0;
  for (let i = 0; i < 6; i++) {
    m.firePlayer(p);
    p.fireCd = 0;
  }
  const live = m.bullets.filter((b) => b.owner === 'p1').length;
  assert.ok(live <= TACTICAL.shotgun.maxLive, `perdigones vivos ${live} > ${TACTICAL.shotgun.maxLive}`);
});

// ────────────────────────────────────────────────── cobertura vs balas y naves

test('las coberturas interceptan la bala antes que la nave', () => {
  const m = freshTactical('koth', 41);
  const shooter = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const enemy = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  m.covers = [{ id: 1, x: 700, y: 600, r: TACTICAL.cover.radius, hp: TACTICAL.cover.hp, maxHp: TACTICAL.cover.hp }];
  place(shooter, 400, 600, 0);
  place(enemy, 900, 600, Math.PI);
  shooter.weapon = 'auto';
  m.firePlayer(shooter);
  advance(m, 0.6);
  assert.equal(m.covers.length, 1, 'la cobertura aguanta un impacto automático');
  assert.ok(m.covers[0].hp < TACTICAL.cover.hp, 'la cobertura recibe el daño');
  assert.equal(enemy.hp, SHIP.maxHp, 'la nave detrás sale ilesa');
  assert.equal(m.bullets.length, 0, 'la bala se consume en la cobertura');
});

test('una cobertura destruida desaparece y emite cover_break sin soltar drops', () => {
  const m = freshTactical('koth', 42);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  dropProtection(m);
  const cover = { id: 1, x: 700, y: 600, r: TACTICAL.cover.radius, hp: 20, maxHp: TACTICAL.cover.hp };
  m.covers = [cover];
  m.pickups = [];
  place(p, 600, 600, 0);
  p.weapon = 'auto';
  m.firePlayer(p);
  advance(m, 0.4);
  assert.equal(m.covers.length, 0, 'la cobertura cae');
  assert.equal(m.pickups.length, 0, 'sin drops de cobertura');

  const ev = m.drainEvents();
  assert.equal(ev.some((e) => e.k === 'cover_break'), true, 'emite cover_break');
});

test('ninguna bala rápida atraviesa una cobertura (sin túneles)', () => {
  const m = freshTactical('koth', 43);
  const shooter = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  dropProtection(m);
  // Cobertura cerca del cañón y nave enemiga justo detrás: si hubiera túnel,
  // los perdigones (2200 px/s) pasarían de largo y tocarían a la nave.
  const cover = { id: 1, x: 700, y: 600, r: TACTICAL.cover.radius, hp: 3200, maxHp: 3200 };
  m.covers = [cover];
  const enemy = m.addPlayer('p2', { name: 'B', team: 'coral' });
  place(shooter, 520, 600, 0);
  place(enemy, 800, 600, Math.PI);
  shooter.weapon = 'plasma';
  const before = cover.hp;
  shooter.fireCd = 0;
  m.firePlayer(shooter);
  advance(m, 0.35);
  assert.ok(cover.hp < before, 'los perdigones impactan en la cobertura');
  assert.equal(enemy.hp, SHIP.maxHp, 'ninguno atraviesa hasta la nave');
  assert.equal(m.covers.length, 1, 'la cobertura sigue en pie');
});

test('la nave no puede atravesar una cobertura, tampoco con la esquiva', () => {
  const m = freshTactical('koth', 44);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  dropProtection(m);
  const cover = { id: 1, x: 700, y: 600, r: TACTICAL.cover.radius, hp: 320, maxHp: 320 };
  m.covers = [cover];
  // A la izquierda de la cobertura, mirando hacia ella (dash hacia delante).
  place(p, 700 - TACTICAL.cover.radius - 20, 600, 0);
  m.setInput('p1', sanitizeInput({ seq: 1, dash: 1, thrust: true }));
  advance(m, 0.6);
  const d = torusDistance(p.x, p.y, cover.x, cover.y, m.world);
  assert.ok(d >= TACTICAL.cover.radius + SHIP.radius - 0.5, `atravesó la cobertura: d=${d.toFixed(1)}`);

  // La esquiva lateral no da inmunidad.
  dropProtection(m);
  const hp = p.hp;
  m.damagePlayer(p, 25, null);
  assert.ok(p.hp < hp, 'la esquiva no protege del daño');
});

test('la resolución nave-cobertura es toroidal (costura del mundo)', () => {
  const m = freshTactical('koth', 45);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  dropProtection(m);
  // Cobertura justo en la costura: la nave debe salir por el otro lado.
  m.covers = [{ id: 1, x: 2, y: 600, r: TACTICAL.cover.radius, hp: 320, maxHp: 320 }];
  place(p, 5, 600, Math.PI);
  m.tick(DT);
  const d = torusDistance(p.x, p.y, 2, 600, m.world);
  assert.ok(d >= TACTICAL.cover.radius + SHIP.radius - 0.5, `sin resolver en el toro: d=${d.toFixed(1)}`);
});

// ────────────────────────────────────────────────────────────────── esquiva

test('la esquiva va lateral a la orientación, con cooldown y repetible', () => {
  const m = freshTactical('koth', 51);
  const p = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 900, 600, 0);
  beginPlaying(m);
  dropProtection(m);
  place(p, 900, 600, 0);

  // Orientación 0 -> dash +1 va hacia +y (derecha relativa).
  m.setInput('p1', sanitizeInput({ seq: 1, dash: 1 }));
  const y0 = p.y;
  m.tick(DT);
  assert.ok(p.y > y0, 'la esquiva derecha desplaza lateralmente');
  assert.ok(p.dashCd > TACTICAL.dash.cooldown - 0.1, 'arranca el cooldown');
  const ev = m.drainEvents();
  assert.equal(ev.some((e) => e.k === 'dash' && e.id === 'p1'), true, 'emite dash');

  // Mientras se mantiene NO repite hasta que pasa el cooldown.
  let dashes = 0;
  for (let i = 0; i < 120; i++) {
    m.setInput('p1', sanitizeInput({ seq: 2 + i, dash: 1 }));
    m.tick(DT);
    dashes += m.drainEvents().filter((e) => e.k === 'dash').length;
  }
  assert.equal(dashes, 0, 'mantener la esquiva no la repite antes del cooldown');

  // Pasado el cooldown (2.6 s) vuelve a estar disponible (soltando antes).
  m.setInput('p1', sanitizeInput({ seq: 200, dash: 0 }));
  advance(m, TACTICAL.dash.cooldown);
  assert.equal(p.dashCd, 0);
  m.setInput('p1', sanitizeInput({ seq: 999, dash: -1 }));
  const x0 = p.x;
  m.tick(DT);
  assert.ok(p.x < x0 || p.y !== y0, 'vuelve a esquivar');
});

// ───────────────────────────────────────────────────────────── derribo/revive

test('el golpe letal derriba una vez por vida y no cuenta la baja todavía', () => {
  const m = freshTactical('tdm', 61);
  const killer = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const victim = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);

  m.damagePlayer(victim, 100, 'p1');
  assert.equal(victim.downed, true, 'queda derribado');
  assert.equal(victim.alive, false);
  assert.equal(victim.downedHp, TACTICAL.downed.hp);
  assert.equal(victim.deaths, 0, 'derribado no es una baja');
  assert.equal(killer.kills, 0, 'ni un punto para el asesino');
  assert.equal(m.teamKills.cyan, 0, 'tdm sin contador movido');

  const snap = m.snapshot();
  const row = snap.tac.ps.find((r) => r[0] === 'p2');
  assert.equal(row.length, 16, '[id,weapon,dashCd,downedRemaining,reviveProgress,downedHp,v0.2…,aimTime,abilityCd]');
  assert.equal(row[1], 'auto');
  assert.ok(row[3] > 0, 'downedRemaining > 0 distingue de muerto');
  assert.equal(row[5], TACTICAL.downed.hp);
  const flags = snap.ps.find((r) => r[0] === 'p2')[8];
  assert.equal((flags & 1) !== 0, false, 'ALIVE apagado mientras derribado');
  assert.ok(snap.tac.on, 'koth/tdm con perfil => tac.on');

  // Dentro de la ventana sigue derribado, sin morir.
  advance(m, 5);
  assert.equal(victim.downed, true);
  assert.equal(victim.deaths, 0);

  // Y solo se derriba UNA vez por vida: antes de revivir, otro letal mata.
  m.damagePlayer(victim, 200, 'p1');
  assert.equal(victim.downed, false);
  assert.equal(victim.deaths, 1);
  assert.equal(killer.kills, 1);
  assert.equal(m.teamKills.cyan, 1);
});

test('un derribado no puntúa en la colina ni dispara, ni boostea, ni recoge', () => {
  const m = freshTactical('koth', 62);
  const a = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const b = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  m.asteroids = [];
  dropProtection(m);
  m.damagePlayer(b, 100, 'p1');
  assert.equal(b.downed, true);

  // Dentro de la colina, sin sumar.
  place(b, m.hill.x, m.hill.y, 0);
  place(a, 100, 100, 0);
  const score = { ...m.score };
  advance(m, 1);
  assert.equal(m.score.cyan, score.cyan);
  assert.equal(m.score.coral, score.coral);
  assert.equal(m.hillStatus, 'idle', 'el derribado no cuenta como ocupante');

  // No dispara ni esquiva ni boostea.
  m.asteroids = [];
  m.bullets = [];
  m.setInput('p2', sanitizeInput({ seq: 2, fire: true, dash: 1, boost: true }));
  advance(m, 0.5);
  assert.equal(m.bullets.filter((x) => x.owner === 'p2').length, 0, 'un derribado no dispara');
  assert.equal(b.dashTimer, 0);
  assert.equal(b.boostTimer, 0);

  // No recoge powerups.
  m.spawnPickup(b.x, b.y, 'repair');
  const pu = m.pickups.length;
  advance(m, 0.3);
  assert.equal(m.pickups.length, pu, 'el derribado no recoge');
});

test('el rescate exige 2.5 s de interact, un solo ayudante y se reinicia', () => {
  const m = freshTactical('tdm', 63);
  const victim = m.addPlayer('p1', { name: 'V', team: 'coral' });
  const helper = m.addPlayer('p2', { name: 'H', team: 'coral' });
  const helper2 = m.addPlayer('p3', { name: 'H2', team: 'coral' });
  const enemy = m.addPlayer('p4', { name: 'E', team: 'cyan' });
  beginPlaying(m);
  dropProtection(m);
  place(victim, 600, 600, 0);
  place(helper, 640, 600, 0);
  place(helper2, 660, 600, 0);
  place(enemy, 100, 100, 0);
  m.damagePlayer(victim, 100, 'p4');
  assert.equal(victim.downed, true);

  // Dos ayudantes NO aceleran: sigue necesitando 2.5 s.
  for (let i = 0; i < Math.round(2.2 / DT); i++) {
    victim.x = 600; victim.y = 600;
    m.setInput('p2', sanitizeInput({ seq: i, interact: true }));
    m.setInput('p3', sanitizeInput({ seq: i, interact: true }));
    m.tick(DT);
  }
  assert.equal(victim.downed, true, 'a los 2.2 s todavía no está reanimado');
  assert.ok(victim.reviveProgress > 2 && victim.reviveProgress < 2.5);

  // Se reinicia si el ayudante suelta.
  m.setInput('p2', sanitizeInput({ seq: 500, interact: false }));
  m.setInput('p3', sanitizeInput({ seq: 500, interact: false }));
  m.tick(DT);
  assert.equal(victim.reviveProgress, 0, 'soltar reinicia el progreso');

  // Se reinicia si el ayudante se aleja.
  for (let i = 0; i < 30; i++) {
    m.setInput('p2', sanitizeInput({ seq: 600 + i, interact: true }));
    m.tick(DT);
  }
  assert.ok(victim.reviveProgress > 0.4);
  helper.x = 1200;
  helper.y = 1000;
  m.tick(DT);
  assert.equal(victim.reviveProgress, 0, 'alejarse reinicia el progreso');

  // Cambio de ayudante: el progreso del primero no se aprovecha.
  victim.x = 600; victim.y = 600;
  helper.x = 640; helper.y = 600;
  for (let i = 0; i < 45; i++) {
    m.setInput('p2', sanitizeInput({ seq: 700 + i, interact: true }));
    m.tick(DT);
  }
  assert.ok(victim.reviveProgress > 0.5);
  m.setInput('p2', sanitizeInput({ seq: 900, interact: false }));
  helper.x = 1000; helper.y = 1000; // el otro ayudante sigue lejos
  m.tick(DT);
  assert.equal(victim.reviveProgress, 0);

  // Rescate completo: 45 de vida y protección breve.
  helper.x = 630; helper.y = 600;
  for (let i = 0; i < Math.round(2.7 / DT); i++) {
    victim.x = 600; victim.y = 600;
    m.setInput('p2', sanitizeInput({ seq: 1000 + i, interact: true }));
    m.tick(DT);
  }
  assert.equal(victim.downed, false);
  assert.equal(victim.alive, true);
  assert.equal(victim.hp, TACTICAL.downed.reviveHp);
  assert.ok(victim.protectUntil > m.time, 'protección breve tras el rescate');
  assert.equal(victim.deaths, 0, 'un rescate no es una baja');

  // Y el SIGUIENTE letal ya es muerte real (derribo una vez por vida).
  dropProtection(m);
  m.damagePlayer(victim, 100, 'p4');
  assert.equal(victim.downed, false);
  assert.equal(victim.deaths, 1);
  assert.equal(m.getPlayer('p4').kills, 1);
  assert.equal(m.teamKills.cyan, 1, 'el punto es de la muerte final');
});

test('el derribo caduca por desangrado y acredita al asesino reservado', () => {
  const m = freshTactical('tdm', 64);
  const killer = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const victim = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  place(victim, 600, 600, 0);
  m.damagePlayer(victim, 100, 'p1');
  assert.equal(victim.reserveKiller, 'p1');

  advance(m, TACTICAL.downed.seconds - 0.3);
  assert.equal(victim.downed, true, 'aguanta los 12 s');
  advance(m, 0.6);
  assert.equal(victim.downed, false);
  assert.equal(victim.deaths, 1);
  assert.equal(killer.kills, 1);
  assert.ok(victim.respawnAt > m.time, 'programa reaparición');
});

test('rematar a un derribado cuenta UNA sola baja y solo para enemigos', () => {
  const m = freshTactical('tdm', 65);
  const downer = m.addPlayer('p1', { name: 'D', team: 'cyan' });
  const finisher = m.addPlayer('p2', { name: 'F', team: 'cyan' });
  const victim = m.addPlayer('p3', { name: 'V', team: 'coral' });
  const ally = m.addPlayer('p4', { name: 'AL', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  place(victim, 600, 600, 0);
  m.damagePlayer(victim, 100, 'p1');
  assert.equal(victim.downed, true);

  // Fase 1: un ALIADO dispara de frente al derribado; sus balas lo atraviesan.
  place(ally, 700, 600, Math.PI);
  place(finisher, 1500, 1500, 0);
  m.covers = [];
  m.bullets = [];
  for (let i = 0; i < Math.round(0.6 / DT); i++) {
    m.setInput('p4', sanitizeInput({ seq: 1000 + i, fire: true }));
    m.tick(DT);
  }
  assert.equal(victim.deaths, 0, 'el aliado no remata');
  assert.equal(ally.kills, 0);
  assert.equal(victim.downed, true);

  // Fase 2: un ENEMIGO lo remata, y el crédito es suyo (no del que derribó).
  place(ally, 1500, 1500, 0);
  place(finisher, 300, 600, 0);
  m.bullets = [];
  for (let i = 0; i < Math.round(1.5 / DT); i++) {
    m.setInput('p2', sanitizeInput({ seq: 100 + i, fire: true }));
    m.tick(DT);
  }
  assert.equal(victim.deaths, 1, 'una sola baja');
  assert.equal(finisher.kills, 1);
  assert.equal(downer.kills, 0);
  assert.equal(m.teamKills.cyan, 1, 'un único punto en tdm');
});

test('desconectar a un derribado no produce doble baja ni excepción', () => {
  const m = freshTactical('tdm', 66);
  const killer = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const victim = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  m.damagePlayer(victim, 100, 'p1');
  assert.equal(victim.downed, true);
  m.removePlayer('p2');
  assert.equal(m.getPlayer('p2'), null);
  assert.equal(killer.kills, 0, 'desconectar no regala la baja');
  advance(m, 13);
  assert.equal(killer.kills, 0);
  assert.equal(m.teamKills.cyan, 0);
});

test('en lobby, cuenta atrás y pausa final no progresa el rescate ni el combate', () => {
  const m = freshTactical('tdm', 67);
  m.addPlayer('p1', { name: 'A', team: 'cyan' });
  m.addPlayer('p2', { name: 'B', team: 'coral' });
  const p = m.getPlayer('p2');
  const helper = m.getPlayer('p1');
  // Forzamos un derribo "colgado" y comprobamos que no avanza en lobby.
  p.downed = true;
  p.alive = false;
  p.downedHp = 50;
  p.downedUntil = m.time + 12;
  helper.x = p.x;
  helper.y = p.y;
  m.setInput('p1', sanitizeInput({ seq: 1, interact: true }));
  advance(m, 1);
  assert.equal(p.reviveProgress, 0, 'en lobby no se rescata');

  m.startMatch();
  advance(m, 1);
  assert.equal(p.reviveProgress, 0, 'en cuenta atrás tampoco');
  m.countdown = 0;
  m.tick(DT);
  assert.equal(m.phase, 'playing');

  m.endMatch('cyan', 'meta');
  const before = p.reviveProgress;
  m.setInput('p1', sanitizeInput({ seq: 2, interact: true }));
  advance(m, 1);
  assert.equal(p.reviveProgress, before, 'en pausa final no se rescata');
  assert.equal(p.downed, false, 'la pausa final limpia los derribos');
});

test('un segundo ayudante más cercano NO roba el progreso del rescatador activo', () => {
  const m = freshTactical('tdm', 75);
  const victim = m.addPlayer('p1', { name: 'V', team: 'coral' });
  const helperA = m.addPlayer('p2', { name: 'A', team: 'coral' });
  const helperB = m.addPlayer('p3', { name: 'B', team: 'coral' });
  m.addPlayer('p4', { name: 'E', team: 'cyan' });
  beginPlaying(m);
  dropProtection(m);
  place(victim, 600, 600, 0);
  place(helperA, 660, 600, 0);
  place(helperB, 1200, 600, 0);
  m.damagePlayer(victim, 100, 'p4');
  assert.equal(victim.downed, true);

  // A rescata y acumula progreso.
  m.setInput('p2', sanitizeInput({ seq: 1, interact: true }));
  for (let i = 0; i < 45; i++) {
    victim.x = 600; victim.y = 600;
    m.tick(DT);
  }
  const progressBefore = victim.reviveProgress;
  assert.ok(progressBefore > 0.6, `progreso acumulado ${progressBefore.toFixed(2)}`);
  assert.equal(victim.reviverId, 'p2');

  // B se acerca MÁS que A y también mantiene interact: no debe haber reinicio.
  place(helperB, 610, 600, 0);
  for (let i = 0; i < 30; i++) {
    victim.x = 600; victim.y = 600;
    m.setInput('p3', sanitizeInput({ seq: 100 + i, interact: true }));
    m.tick(DT);
  }
  assert.equal(victim.reviverId, 'p2', 'el rescatador activo se mantiene');
  assert.ok(victim.reviveProgress > progressBefore, 'el progreso sigue creciendo, sin reinicio');
  assert.equal(victim.downed, true, 'y sin acelerarse: 45+30 ticks < 2.5 s');

  // Si el rescatador activo se invalida (suelta), B toma el relevo desde cero.
  m.setInput('p2', sanitizeInput({ seq: 300, interact: false }));
  m.tick(DT);
  assert.equal(victim.reviverId, 'p3', 'relevo inmediato al invalidarse el anterior');
  assert.ok(victim.reviveProgress < 0.1, `el relevo empieza de cero (${victim.reviveProgress.toFixed(3)})`);
});

test('un bot rescata de verdad a un aliado derribado (frenando en el radio)', () => {
  // Escenario aislado y sin ruido: solo un humano ancla y dos bots del MISMO
  // equipo (víctima y rescatador). Sin enemigos no hay combate que falsee el
  // resultado. El bucle dura 11 s, es decir, MENOS que el desangrado de 12 s:
  // por tanto `victim.alive` solo puede ser cierto por un rescate real y
  // nunca por una reaparición (que daría 100 de vida, no 45).
  const m = freshTactical('tdm', 68);
  const anchor = m.addPlayer('h1', { name: 'H', team: 'cyan' });
  const victim = m.addBot('cyan');
  const rescuer = m.addBot('cyan');
  beginPlaying(m);
  dropProtection(m);
  m.covers = []; // el rescate se prueba aislado de las coberturas
  place(anchor, 100, 100, 0);
  place(victim, 900, 600, 0);
  place(rescuer, 1500, 600, 0);
  m.damagePlayer(victim, victim.hp, null); // toda su vida (las clases cambian el máximo)
  assert.equal(victim.downed, true);

  const reviveEvents = [];
  let revivedAt = null;
  let speedAtRevive = null;
  let distAtRevive = null;
  for (let i = 0; i < Math.round(11 / DT) && revivedAt === null; i++) {
    m.tick(DT);
    reviveEvents.push(...m.drainEvents().filter((e) => e.k === 'revived'));
    if (victim.alive) {
      revivedAt = i;
      speedAtRevive = Math.hypot(rescuer.vx, rescuer.vy);
      distAtRevive = torusDistance(rescuer.x, rescuer.y, victim.x, victim.y, m.world);
    }
  }

  assert.notEqual(revivedAt, null, 'un bot debe completar el rescate antes del desangrado');
  assert.ok(revivedAt / 60 < TACTICAL.downed.seconds, `revivió en ${(revivedAt / 60).toFixed(1)} s`);
  assert.equal(victim.hp, TACTICAL.downed.reviveHp, 'vida de rescate 45, no 100 de reaparición');
  assert.equal(victim.deaths, 0, 'el rescate no es una baja');
  assert.equal(reviveEvents.length, 1, 'exactamente un evento revived');
  assert.equal(reviveEvents[0].id, victim.id);
  assert.equal(reviveEvents[0].by, rescuer.id, 'el crédito del rescate es del bot rescatador');
  // Terminó DENTRO del radio: frenó en vez de pasar de largo a toda velocidad.
  assert.ok(distAtRevive <= TACTICAL.downed.reviveRadius, `se quedó dentro del radio: d=${distAtRevive.toFixed(1)}`);
  assert.ok(speedAtRevive < 160, `frenó al llegar: v=${speedAtRevive.toFixed(1)} px/s`);
});

test('los bots no se quedan pegados contra las coberturas', () => {
  const m = freshTactical('koth', 74);
  m.addPlayer('h1', { name: 'H', team: 'cyan' });
  m.fillWithBots();
  beginPlaying(m);
  const bots = m.list().filter((p) => p.bot);
  const start = new Map(bots.map((p) => [p.id, { x: p.x, y: p.y }]));
  const maxMoved = new Map(bots.map((p) => [p.id, 0]));
  for (let i = 0; i < Math.round(20 / DT); i++) {
    m.tick(DT);
    for (const p of bots) {
      const s = start.get(p.id);
      const d = torusDistance(p.x, p.y, s.x, s.y, m.world);
      if (d > maxMoved.get(p.id)) maxMoved.set(p.id, d);
    }
  }
  assert.equal(m.covers.length > 0, true, 'la arena sigue teniendo coberturas');
  const moved = [...maxMoved.values()];
  assert.equal(moved.every((d) => d > 120), true, `algún bot se quedó clavado: ${moved.map((d) => d.toFixed(0)).join(', ')}`);
});

test('cambiar de modo limpia derribos, coberturas y armas', () => {
  const m = freshTactical('koth', 69);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  dropProtection(m);
  p.weapon = 'plasma';
  m.damagePlayer(p, 100, null);
  assert.equal(p.downed, true);

  assert.equal(m.setMode('ffa'), true);
  assert.equal(p.downed, false, 'el cambio de modo limpia el derribo');
  assert.equal(p.weapon, WEAPON_DEFAULT);
  assert.deepEqual(m.covers, [], 'ffa sin coberturas');
  assert.equal(m.phase, 'lobby');
  assert.equal(m.tacticalActive, false);
});

// ────────────────────────────────────────────────────────── snapshot táctico

test('el snapshot táctico respeta el contrato y el clásico no cambia', () => {
  const m = freshTactical('tdm', 70);
  const a = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const b = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  place(a, 600, 600, 0);
  place(b, 900, 600, Math.PI);
  a.weapon = 'plasma';
  m.firePlayer(a);
  m.damagePlayer(b, 100, 'p1');
  m.emit({ k: 'live' });

  const snap = m.snapshot();
  assert.equal(snap.tac.on, true);
  assert.equal(snap.tac.cs.length, m.covers.length);
  assert.equal(snap.tac.map, m.battlefield, 'el mapa viaja en tac.map');
  for (const c of snap.tac.cs) {
    assert.equal(c.length, 9, '[id,x,y,r,hp,maxHp,w,h,kind]');
    assert.equal(c[5], TACTICAL.cover.hp);
    assert.ok(c[3] === TACTICAL.cover.radius);
    assert.equal(c[6], 0, 'orbit: círculos legacy sin ancho');
    assert.equal(c[7], 0);
    assert.equal(c[8], 'block');
  }
  assert.equal(snap.tac.ps.length, m.list().length);
  for (const row of snap.tac.ps) {
    assert.equal(
      row.length,
      16,
      '[id,weapon,dashCd,downedRemaining,reviveProgress,downedHp,model,aiming,ammoSniper,ammoBoomer,smokeAmmo,bounceCd,aimCharge01,aimTime,abilityCd]',
    );
    assert.ok(['auto', 'plasma'].includes(row[1]));
    assert.ok(row[4] >= 0 && row[4] <= 1, 'reviveProgress 0..1');
    assert.equal(row[7], false, 'sin apuntado en un disparo normal');
    assert.equal(row[10], 2, 'humo: 2 cargas por vida');
    assert.ok(row[12] >= 0 && row[12] <= 1, 'aimCharge01 0..1');
  }
  // Balas: el índice 6 es el tipo de proyectil.
  for (const row of snap.bs) {
    assert.equal(row.length, 7);
    assert.ok(['auto', 'plasma'].includes(row[6]));
  }
  assert.equal(snap.bs.some((r) => r[6] === 'plasma'), true);
  // Los 15 índices clásicos siguen ahí.
  assert.equal(snap.ps[0].length, 15);

  // FFA: tac.on apagado y sin coberturas, aunque el perfil siga activo.
  m.setMode('ffa');
  const ffaSnap = m.snapshot();
  assert.equal(ffaSnap.tac.on, false);
  assert.deepEqual(ffaSnap.tac.cs, []);
});

test('el snapshot táctico más cargado cabe en NET.maxSnapshotBytes', () => {
  const m = freshTactical('tdm', 71);
  for (let i = 0; i < 4; i++) m.addPlayer(`c${i}`, { name: `C${i}`, team: 'cyan', slot: i + 1 });
  for (let i = 0; i < 4; i++) m.addPlayer(`o${i}`, { name: `O${i}`, team: 'coral', slot: i + 5 });
  beginPlaying(m);
  for (const p of m.list()) {
    p.weapon = 'plasma';
    p.downed = true;
    p.alive = false;
    p.downedHp = 40;
    p.reviveProgress = 1.2;
    p.downedUntil = m.time + 9;
  }
  m.bullets = Array.from({ length: BULLET.maxTotal }, (_, i) => ({
    id: i, owner: 'c0', team: 'cyan', x: 1234.56, y: 987.65, vx: 700.12, vy: -640.34, life: 1, damage: 16, radius: 3.5, kind: 'plasma',
  }));
  while (m.asteroids.length < 46) m.spawnAsteroid(0);
  const bytes = Buffer.byteLength(JSON.stringify(m.snapshot()));
  assert.ok(bytes < NET.maxSnapshotBytes, `snapshot táctico de ${bytes} bytes`);
});

test('la simulación táctica es estable: 20 s con bots, coberturas y derribos', () => {
  const m = freshTactical('koth', 72);
  m.addPlayer('h1', { name: 'H', team: 'cyan' });
  m.fillWithBots();
  beginPlaying(m);
  advance(m, 20);
  for (const p of m.list()) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), `${p.id} con posición inválida`);
    assert.ok(p.hp >= 0 && p.hp <= m.maxHpOf(p));
    assert.ok(!p.downed || p.downedHp > 0, 'un derribado tiene vida de derribo');
    assert.ok(p.alive || p.downed || p.respawnAt > 0, 'estado coherente');
    for (const c of m.covers) {
      assert.ok(
        torusDistance(p.x, p.y, c.x, c.y, m.world) >= c.r + SHIP.radius - 1,
        `${p.id} dentro de una cobertura`,
      );
    }
  }
  assert.ok(m.covers.length <= TACTICAL.cover.count);
  assert.ok(m.bullets.length < 200);
});

test('la protección de aparición clásica sigue respetándose en táctico', () => {
  const m = freshTactical('koth', 73);
  const a = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const b = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  advance(m, PROTECT_SECONDS - 0.4);
  const hp = b.hp;
  assert.equal(m.damagePlayer(b, 100, 'p1'), false, 'protegido no recibe daño');
  assert.equal(b.hp, hp);
  assert.equal(b.downed, false);
  advance(m, 0.6);
  m.damagePlayer(b, 100, 'p1');
  assert.equal(b.downed, true, 'pasada la protección, derriba igual');
  void a;
  void RESPAWN_SECONDS;
});


test('combat feedback attributes confirmed damage and weapon, not environmental damage', () => {
  const m = freshTactical();
  const a = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const b = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  m.drainEvents();
  place(a, 400, 600);
  place(b, 600, 600);
  const hp = b.hp;
  assert.equal(m.damagePlayer(b, 16, a.id, { x: b.x, y: b.y, weapon: 'plasma' }), true);
  assert.ok(b.hp < hp);
  const hit = m.events.filter(e => e.k === 'hit').at(-1);
  assert.equal(hit.by, a.id);
  assert.equal(hit.id, b.id);
  assert.equal(hit.w, 'plasma');
  assert.equal(Math.abs(hit.bearing), 180);
  assert.equal(m.damagePlayer(b, 1, null), true);
  const hazard = m.events.filter(e => e.k === 'hit').at(-1);
  assert.equal(hazard.by, undefined);
  assert.equal(hazard.w, undefined);
  assert.equal(hazard.bearing, undefined);
});

test('combat feedback attributes shield block without confirming damage', () => {
  const m = freshTactical();
  const a = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const b = m.addPlayer('p2', { name: 'B', team: 'coral' });
  beginPlaying(m);
  dropProtection(m);
  m.drainEvents();
  b.buffs.shield = 2;
  const hp = b.hp;
  assert.equal(m.damagePlayer(b, 16, a.id, { weapon: 'plasma' }), false);
  assert.equal(b.hp, hp);
  const block = m.events.filter(e => e.k === 'shield').at(-1);
  assert.equal(block.by, a.id);
  assert.equal(block.id, b.id);
  assert.equal(m.events.filter(e => e.k === 'hit').length, 0);
});


test('Light prototype consumes two independent dash charges and restores them separately', () => {
  const m = freshTactical();
  const p = m.addPlayer('p1', { name: 'Light', team: 'cyan', shipClass: 'ligera' });
  m.addPlayer('p2', { name: 'Opponent', team: 'coral' });
  beginPlaying(m);
  m.dashCooldown = 2.6;
  assert.equal(m.doubleDashActive(p), true);
  m.startDash(p, 1);
  assert.equal(p.dashRechargeAt.length, 1);
  assert.equal(p.dashCd, 0);
  m.time += 0.25;
  m.startDash(p, -1);
  assert.equal(p.dashRechargeAt.length, 2);
  assert.ok(p.dashCd > 0);
  assert.equal(m.startDash(p, 1), false);
  m.time += 1.71;
  m.startDash(p, 1);
  assert.equal(p.dashRechargeAt.length, 2);
  assert.ok(Math.abs(p.dashRechargeAt[0] - (m.time + 0.24)) < 1e-8);
});

test('double dash prototype excludes Zero Dash and other classes', () => {
  const m = freshTactical();
  const p = m.addPlayer('p1', { name: 'Light', team: 'cyan', shipClass: 'ligera' });
  const b = m.addPlayer('p2', { name: 'Heavy', team: 'coral', shipClass: 'pesada' });
  m.dashCooldown = 2.6;
  assert.equal(m.doubleDashActive(b), false);
  m.dashCooldown = 0;
  assert.equal(m.doubleDashActive(p), false);
});


test('Light wall stick only restores one charge, never both', () => {
  const m = freshTactical();
  const p = m.addPlayer('p1', { name: 'Light', team: 'cyan', shipClass: 'ligera' });
  m.addPlayer('p2', { name: 'Opponent', team: 'coral' });
  beginPlaying(m);
  m.dashCooldown = 2.6;
  m.startDash(p, 1);
  m.startDash(p, -1);
  assert.equal(p.dashRechargeAt.length, 2);
  m.stickToWall(p, 1, 0);
  assert.equal(p.dashRechargeAt.length, 1, 'one recharge remains pending');
  assert.equal(p.dashCd, 0, 'one charge was restored by wall impact');
  m.startDash(p, 1);
  assert.equal(p.dashRechargeAt.length, 2, 'one refill, not two');
  assert.equal(m.startDash(p, -1), false, 'no third free dash');
});


test('Light LB requires a new press for the second charge', () => {
  const m = freshTactical('tdm');
  const p = m.addPlayer('p1', { name: 'Light', team: 'cyan', shipClass: 'ligera' });
  m.addPlayer('p2', { name: 'Opponent', team: 'coral' });
  beginPlaying(m);
  m.asteroids = []; m.covers = []; m.pickups = [];
  m.dashCooldown = 2.6;
  m.setInput(p.id, sanitizeInput({ seq: 1, dash: 1 }));
  m.tick(DT);
  assert.equal(p.dashRechargeAt.length, 1);
  for (let i = 0; i < 20; i++) m.tick(DT);
  assert.equal(p.dashRechargeAt.length, 1, 'holding LB must not consume charge two');
  m.setInput(p.id, sanitizeInput({ seq: 2, dash: 0 }));
  m.tick(DT);
  m.setInput(p.id, sanitizeInput({ seq: 3, dash: -1 }));
  m.tick(DT);
  assert.equal(p.dashRechargeAt.length, 2, 'new LB press consumes second charge');
  m.setInput(p.id, sanitizeInput({ seq: 4, dash: 0 }));
  m.tick(DT);
  m.setInput(p.id, sanitizeInput({ seq: 5, dash: 1 }));
  m.tick(DT);
  assert.equal(p.dashRechargeAt.length, 2, 'third LB press cannot bypass cooldown');
});


test('manual tactical respawn respects countdown and requires explicit request', () => {
  const m = freshTactical('tdm');
  const p = m.addPlayer('p1', { name: 'Pilot', team: 'cyan' });
  m.addPlayer('p2', { name: 'Opponent', team: 'coral' });
  beginPlaying(m);
  m.finalDeath(p, 'p2');
  assert.equal(m.requestRespawn(p.id), false);
  m.time = p.respawnAt + DT;
  m.stepPlayers(DT);
  assert.equal(p.alive, false, 'no automatic human respawn');
  assert.equal(m.requestRespawn(p.id), true);
  assert.equal(p.alive, true);
  assert.equal(m.requestRespawn(p.id), false);
});

test('manual respawn cannot bypass downed state', () => {
  const m = freshTactical('koth');
  const p = m.addPlayer('p1', { name: 'Pilot', team: 'cyan' });
  m.addPlayer('p2', { name: 'Opponent', team: 'coral' });
  beginPlaying(m);
  m.enterDowned(p, 'p2');
  assert.equal(m.requestRespawn(p.id), false);
  assert.equal(p.downed, true);
});


test('Light snapshot exposes two authoritative dash recharge timers in KOTH and TDM', () => {
  for (const mode of ['koth', 'tdm']) {
    const m = freshTactical(mode);
    const p = m.addPlayer('p1', { name: 'Light', team: 'cyan', shipClass: 'ligera' });
    const other = m.addPlayer('p2', { name: 'Other', team: 'coral', shipClass: 'caza' });
    beginPlaying(m);
    m.dashCooldown = 2.6;
    const row = () => m.tacticalSnapshot().ps.find(r => r[0] === p.id);
    assert.deepEqual(row()[17], [0, 0]);
    m.startDash(p, 1);
    assert.deepEqual(row()[17], [1.95, 0]);
    m.time += 0.5;
    m.startDash(p, -1);
    assert.deepEqual(row()[17], [1.45, 1.95]);
    assert.equal(m.tacticalSnapshot().ps.find(r => r[0] === other.id)[17], undefined);
    m.dashCooldown = 0;
    assert.equal(row()[17], undefined);
  }
});


test('Light specialization profiles preserve stats and default safely', () => {
  const m = freshTactical();
  const a = m.addPlayer('a', { name: 'A', shipClass: 'ligera', lightSpecialization: 'invalid' });
  const b = m.addPlayer('b', { name: 'B', shipClass: 'ligera', lightSpecialization: 'interceptora' });
  assert.equal(a.lightSpecialization, 'acrobata');
  assert.equal(m.classOf(a).speed, 1.13);
  assert.equal(m.classOf(b).speed, 1.30);
  for (const key of ['hp', 'turn', 'damage', 'fireCd', 'dashCd', 'ability', 'dashIframes']) {
    assert.equal(m.classOf(a)[key], m.classOf(b)[key], key);
  }
});

test('Interceptor has one dash and no double-charge snapshot in KOTH and TDM', () => {
  for (const mode of ['koth', 'tdm']) {
    const m = freshTactical(mode);
    const p = m.addPlayer('p1', { name: 'Light', team: 'cyan', shipClass: 'ligera', lightSpecialization: 'interceptora' });
    m.addPlayer('p2', { name: 'Opponent', team: 'coral' });
    beginPlaying(m);
    m.dashCooldown = 2.6;
    assert.equal(m.doubleDashActive(p), false);
    m.startDash(p, 1);
    assert.ok(Math.abs(p.dashCd - 1.95) < 1e-8);
    assert.equal(p.dashRechargeAt.length, 0);
    assert.equal(m.tacticalSnapshot().ps.find(r => r[0] === p.id)[17], undefined);
  }
});

test('Light specialization changes are locked alive and allowed before manual respawn', () => {
  const m = freshTactical('tdm');
  const p = m.addPlayer('p1', { name: 'Light', team: 'cyan', shipClass: 'ligera' });
  m.addPlayer('p2', { name: 'Opponent', team: 'coral' });
  beginPlaying(m);
  assert.equal(m.setShipClass(p.id, 'ligera', 'interceptora'), false);
  assert.equal(p.lightSpecialization, 'acrobata');
  m.finalDeath(p, 'p2');
  assert.equal(m.setShipClass(p.id, 'ligera', 'interceptora'), true);
  m.time = p.respawnAt + DT;
  assert.equal(m.requestRespawn(p.id), true);
  assert.equal(m.classOf(p).speed, 1.30);
  assert.equal(m.doubleDashActive(p), false);
  assert.equal(p.dashRechargeAt.length, 0);
});

test('Heavy variants default safely and spawn with their own health and speed', () => {
  for (const mode of ['koth', 'tdm']) {
    const m = freshTactical(mode);
    const a = m.addPlayer('a', { name: 'Guardian', team: 'cyan', shipClass: 'pesada', heavySpecialization: 'invalid' });
    const b = m.addPlayer('b', { name: 'Tank', team: 'coral', shipClass: 'pesada', heavySpecialization: 'tanque' });
    beginPlaying(m);
    assert.equal(a.heavySpecialization, 'guardiana');
    assert.equal(a.hp, 130);
    assert.equal(b.hp, 160);
    assert.equal(m.classOf(a).speed, 0.86);
    assert.equal(m.classOf(b).speed, 0.80);
    for (const key of ['damage', 'turn', 'fireCd', 'dashCd', 'ability']) assert.equal(m.classOf(a)[key], m.classOf(b)[key], key);
  }
});

test('Heavy shield activation uses variant duration and cooldown', () => {
  for (const [variant, duration, cooldown] of [['guardiana', 3, 6], ['tanque', 2, 8]]) {
    const m = freshTactical('koth');
    const p = m.addPlayer('a', { name: 'Heavy', team: 'cyan', shipClass: 'pesada', heavySpecialization: variant });
    m.addPlayer('b', { name: 'Other', team: 'coral' });
    beginPlaying(m);
    assert.equal(m.raisePlasma(p), true);
    assert.ok(Math.abs(p.plasmaUntil - m.time - duration) < 1e-8);
    assert.equal(p.abilityCd, cooldown);
    assert.equal(m.raisePlasma(p), false);
  }
});

test('Heavy specialization is locked alive and applied on manual respawn', () => {
  const m = freshTactical('tdm');
  const p = m.addPlayer('a', { name: 'Heavy', team: 'cyan', shipClass: 'pesada', lightSpecialization: 'interceptora' });
  m.addPlayer('b', { name: 'Other', team: 'coral' });
  beginPlaying(m);
  assert.equal(m.setShipClass(p.id, 'pesada', undefined, 'tanque'), false);
  assert.equal(p.heavySpecialization, 'guardiana');
  m.finalDeath(p, 'b');
  assert.equal(m.setShipClass(p.id, 'pesada', undefined, 'tanque'), true);
  m.time = p.respawnAt + DT;
  assert.equal(m.requestRespawn(p.id), true);
  assert.equal(p.hp, 160);
  assert.equal(p.lightSpecialization, 'interceptora');
  assert.equal(m.doubleDashActive(p), false);
});
