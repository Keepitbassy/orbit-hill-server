// Tests unitarios del prototipo Ciudadela v0.2 (autoridad del servidor).
//
// Cubren las REGLAS nuevas: apuntado (LT) con fusil de francotirador, lanzador
// boomer con LOS de paredes, humo con LOS para la IA, rebote de pared, pads de
// armas (munición acotada), modelos cosméticos, campo de batalla por sala y la
// política de colina de un mapa CON arquitectura.
//
// Nada de lo histórico se reescribe aquí: los tests clásicos viven en
// `match.test.js`, `arena.test.js` y `tactical-server.test.js`.

import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { Room } from '../../server/room.js';
import { mulberry32, torusDistance } from '../../shared/physics.js';
import { sanitizeInput, hillMinDistance, hillBounds } from '../../shared/rules.js';
import { sanitizeShipModel, SHIP_DEFAULT, SHIP_MODELS } from '../../shared/ships.js';
import { coverContact, sanitizeBattlefield } from '../../shared/battlefield.js';
import { ARSENAL, AMMO_MAX, PAD, SMOKE, BOUNCE, AIM, SNIPER_SIGHT, sniperSight } from '../../shared/arsenal.js';
import { DT, SHIP, HILL, NET } from '../../shared/constants.js';
import { isKnownMessage, parseClientFrame } from '../../server/validate.js';

// ─────────────────────────────────────────────────────────────────── helpers

const neutral = (extra = {}) => ({
  seq: 1,
  rot: 0,
  thrust: false,
  brake: false,
  fire: false,
  boost: false,
  ...extra,
});

function fresh(mode = 'koth', seed = 7, arena = 'classic', battlefield = 'citadel') {
  return new Match({ rng: mulberry32(seed), seed, mode, arena, battlefield, tactical: true });
}

/** Partida en curso, sin rocas y con posiciones bajo control del test. */
function begin(m) {
  m.startMatch();
  m.phase = 'playing';
  m.countdown = 0;
  m.asteroids = [];
  for (const p of m.list()) p.protectUntil = 0;
  // Si el test ya pidió un escenario SIN arquitectura antes de empezar la
  // partida, se respeta: `startMatch` reconstruiría las coberturas del mapa.
  if (m.__noGeometry) clearGeometry(m);
  return m;
}

/**
 * Sin arquitectura: escenario limpio para medir reglas de arma sin estorbo.
 * Marca la partida para que `begin()` (que reconstruye la geometría) no vuelva
 * a llenar el mapa de muros a mitad del test.
 */
function clearGeometry(m) {
  m.__noGeometry = true;
  m.covers = [];
  m.pads = [];
  m.asteroids = [];
  return m;
}

function place(p, x, y, angle = 0) {
  Object.assign(p, { x, y, angle, vx: 0, vy: 0, hp: SHIP.maxHp, alive: true, downed: false, respawnAt: 0, protectUntil: 0 });
  return p;
}

const wall = (id, x, y, w, h, hp = 640) => ({
  id,
  x,
  y,
  w,
  h,
  r: Math.hypot(w, h) / 2,
  hp,
  maxHp: hp,
  kind: 'wall',
});

const circle = (id, x, y, r = 40, hp = 320) => ({ id, x, y, r, w: 0, h: 0, hp, maxHp: hp, kind: 'block' });

const events = (m, k) => m.events.filter((e) => e.k === k);

const fakeClient = (playerId, name = playerId) => ({
  playerId,
  name,
  team: null,
  roomCode: null,
  rematchVote: false,
  sent: [],
  send(o) {
    this.sent.push(o);
  },
  sendRaw(s) {
    this.sent.push(JSON.parse(s));
  },
  last(t) {
    for (let i = this.sent.length - 1; i >= 0; i--) if (this.sent[i].t === t) return this.sent[i];
    return null;
  },
});

// ─────────────────────────────────────────────── contrato de entrada (input)

test('sanitizeInput sin campos nuevos sigue devolviendo EXACTAMENTE los 6 clásicos', () => {
  const input = sanitizeInput({ seq: 4, rot: 1, thrust: true, fire: true, boost: true });
  assert.deepEqual(Object.keys(input), ['seq', 'rot', 'thrust', 'brake', 'fire', 'boost']);
});

test('sanitizeInput acepta los campos v0.2 solo cuando llegan, y los normaliza', () => {
  const input = sanitizeInput({
    seq: 1,
    aim: true,
    aimAngle: Math.PI * 2.5, // -> PI/2
    moveX: 9,
    moveY: -9,
    smoke: true,
    bounce: true,
    model: 'VIPER',
    x: 99999,
    hp: 99999,
    score: 12345,
    ammoSniper: 99,
  });
  assert.equal(input.aim, true);
  assert.ok(Math.abs(input.aimAngle - Math.PI / 2) < 1e-9, `aimAngle normalizado: ${input.aimAngle}`);
  assert.equal(input.moveX, 1, 'moveX se recorta a [-1,1]');
  assert.equal(input.moveY, -1);
  assert.equal(input.smoke, true);
  assert.equal(input.bounce, true);
  assert.equal(input.model, 'viper', 'el modelo se pasa a minúsculas');
  // Estado del juego: jamás.
  assert.equal(Object.hasOwn(input, 'x'), false);
  assert.equal(Object.hasOwn(input, 'hp'), false);
  assert.equal(Object.hasOwn(input, 'score'), false);
  assert.equal(Object.hasOwn(input, 'ammoSniper'), false);
  // Sin `model` válido no se escribe el campo (la omisión es neutra).
  assert.equal(Object.hasOwn(sanitizeInput({ seq: 1, model: 'OVNI' }), 'model'), false);
  assert.equal(Object.hasOwn(sanitizeInput({ seq: 1, smoke: 'sí' }), 'smoke'), true);
  assert.equal(sanitizeInput({ seq: 1, smoke: 'sí' }).smoke, false, 'solo el booleano true activa');
});

test('el mensaje battlefield es un tipo conocido y el frame se parsea', () => {
  assert.equal(isKnownMessage({ t: 'battlefield', battlefield: 'orbit' }), true);
  assert.equal(isKnownMessage({ t: 'inventado' }), false);
  assert.deepEqual(parseClientFrame('{"t":"battlefield","battlefield":"citadel"}'), {
    t: 'battlefield',
    battlefield: 'citadel',
  });
});

// ─────────────────────────────────────────────────────────────── modo apuntado

test('apuntado: la carga llega a 1 en AIM.steadySeconds y el giro está limitado', () => {
  const m = fresh('koth');
  clearGeometry(m);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  place(p, 600, 600, 0);

  assert.equal(m.setAiming(p, true, AIM.steadySeconds / 2), true);
  assert.ok(Math.abs(p.aimCharge01 - 0.5) < 1e-9, `aimCharge01: ${p.aimCharge01}`);
  m.setAiming(p, true, AIM.steadySeconds / 2 + 0.001);
  assert.equal(p.aimCharge01, 1);
  assert.equal(p.aiming, true);
  m.setAiming(p, false, DT);
  assert.equal(p.aiming, false);
  assert.equal(p.aimCharge01, 0, 'soltar LT reinicia la carga');

  // Giro limitado: pedir media vuelta en un tick solo gira AIM.turnSpeed*dt.
  p.input = neutral({ aim: true, aimAngle: Math.PI, moveX: 0, moveY: 0 });
  m.stepPlayers(DT);
  assert.ok(Math.abs(p.angle - AIM.turnSpeed * DT) < 1e-9, `giro acotado: ${p.angle}`);
});

test('apuntado: el desplazamiento es relativo a pantalla y respeta AIM.maxSpeed', () => {
  const m = fresh('koth');
  clearGeometry(m);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  place(p, 600, 600, 0);
  // El morro apunta hacia arriba, pero el strafe manda a la derecha en pantalla.
  p.input = neutral({ aim: true, aimAngle: -Math.PI / 2, moveX: 1, moveY: 0 });
  for (let i = 0; i < 120; i++) m.stepPlayers(DT);
  assert.ok(p.vx > 0, `se desplaza a la derecha: vx=${p.vx}`);
  assert.ok(Math.abs(p.vy) < 1e-6, 'sin deriva vertical');
  assert.ok(
    Math.hypot(p.vx, p.vy) <= AIM.maxSpeed + 1e-6,
    `tope de velocidad apuntada: ${Math.hypot(p.vx, p.vy)}`,
  );
  // Más lento que el vuelo clásico a tope: apuntar no es una mejora de motor.
  assert.ok(AIM.maxSpeed < SHIP.maxSpeed);
});

// ───────────────────────────────────────── compatibilidad FFA / arcade (legacy)

for (const mode of ['ffa', 'arcade']) {
  test(`${mode}: un cliente malicioso no habilita apuntado, strafe, humo ni rebote`, () => {
    const m = fresh(mode);
    clearGeometry(m);
    const p = m.addPlayer('h1', { name: 'H', team: null });
    begin(m);
    place(p, 600, 600, 0);

    // Intención completa "de Ciudadela" en un modo donde NO existe.
    p.input = neutral({ aim: true, aimAngle: Math.PI, moveX: 0, moveY: -1, dash: 1, smoke: true, bounce: true });
    for (let i = 0; i < 30; i++) m.stepPlayers(DT);

    assert.equal(m.tacticalActive, false, `${mode} no es táctico`);
    assert.equal(p.aiming, false, 'el apuntado no existe aquí');
    assert.equal(m.smokes.length, 0, 'no se puede lanzar humo');
    assert.equal(p.bounceCd, 0, 'no se puede rebotar');
    assert.equal(p.dashCd, 0, 'no se puede esquivar');
    assert.equal(Math.hypot(p.vx, p.vy), 0, 'no hay strafe: la nave no se mueve sola');

    // El boost LEGACY sigue funcionando aunque el cliente mande `aim: true`.
    p.input = neutral({ boost: true, aim: true, aimAngle: 0 });
    m.stepPlayers(DT);
    assert.ok(p.boostTimer > 0, 'el boost clásico no queda bloqueado por `aim`');

    // Y la física sigue siendo la clásica: empuje en el eje del morro.
    p.vx = 0;
    p.vy = 0;
    p.angle = 0;
    p.input = neutral({ thrust: true });
    for (let i = 0; i < 60; i++) m.stepPlayers(DT);
    assert.ok(p.vx > 100, `acelera hacia el morro clásico: vx=${p.vx}`);
    assert.ok(Math.abs(p.vy) < 1e-6);
  });
}

// ────────────────────────────────────────────────────── rifle de francotirador

test('francotirador: tiro instantáneo hasta la mira (que se aleja al apuntar), one shot one kill', () => {
  const m = fresh('tdm');
  clearGeometry(m);
  const a = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const foe = m.addPlayer('p2', { name: 'B', team: 'coral' });
  begin(m);

  const shot = (aimSeconds) => {
    place(a, 300, 600, 0);
    place(foe, 800, 600, Math.PI);
    foe.hp = 100; foe.alive = true; foe.downed = false; foe.protectUntil = 0;
    m.bullets = [];
    m.drainEvents();
    a.weapon = 'sniper';
    a.ammoSniper = AMMO_MAX.sniper;
    a.fireCd = 0;
    m.setAiming(a, false, 0);
    if (aimSeconds > 0) m.setAiming(a, true, aimSeconds);
    assert.equal(m.firePlayer(a), 1);
    assert.equal(m.bullets.length, 0, 'sin bala: es instantáneo');
    const rail = m.drainEvents().find((e) => e.k === 'rail' && e.sn);
    assert.ok(rail, 'el tiro se dibuja como una línea');
    return { rail, hit: foe.downed || !foe.alive };
  };

  // La mira empieza cerca y se aleja con el tiempo apuntando.
  assert.ok(sniperSight(0) < sniperSight(0.5) && sniperSight(0.5) < sniperSight(SNIPER_SIGHT.growSeconds));
  assert.equal(sniperSight(99), SNIPER_SIGHT.max);
  // Sin apuntar el tiro sale a la distancia máxima; apuntando, llega hasta la mira.
  assert.equal(SNIPER_SIGHT.hip, SNIPER_SIGHT.max);
  // A la cadera llega igual de lejos pero hace el daño de cadera: no derriba de uno.
  const hip = shot(0);
  assert.equal(hip.hit, false, 'a la cadera no es one shot');
  assert.equal(foe.hp, 100 - ARSENAL.sniper.damageHip, 'pero sí alcanza a la distancia máxima');
  const short = shot(0.05);
  assert.equal(short.hit, false, 'la mira todavía no llegaba');
  assert.ok(Math.hypot(short.rail.bx - short.rail.ax, short.rail.by - short.rail.ay) < 200);
  // Con la mira más allá del rival: cae de UN tiro.
  const long = shot(SNIPER_SIGHT.growSeconds);
  assert.equal(long.hit, true, 'one shot, one kill');
  assert.ok(Math.abs(long.rail.bx - 800) < 30, 'la línea termina en el blanco');
});

test('francotirador: cadencia 1.35, 6 balas de pad y vuelta al arma base al agotarse', () => {
  const m = fresh('tdm');
  clearGeometry(m);
  const a = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  place(a, 300, 600, 0);
  a.ammoSniper = AMMO_MAX.sniper;
  a.input = neutral({ weapon: 'sniper', fire: true });

  let sniperShots = 0;
  let autoShots = 0;
  const step = (n) => {
    for (let i = 0; i < n; i++) {
      m.stepPlayers(DT);
      m.stepBullets(DT); // las balas vuelan y caducan: no se acumulan
      for (const e of m.drainEvents()) {
        if (e.k !== 'shoot') continue;
        if (e.w === 'sniper') sniperShots += 1;
        else autoShots += 1;
      }
    }
  };

  step(Math.round(2.5 / DT));
  assert.equal(sniperShots, 2, `2 disparos en 2.5 s (cadencia ${ARSENAL.sniper.cooldown})`);
  assert.equal(a.ammoSniper, AMMO_MAX.sniper - 2);
  assert.equal(a.weapon, 'sniper');

  step(Math.round(8 / DT));
  assert.equal(a.ammoSniper, 0, 'la munición se acaba');
  assert.equal(a.weapon, 'auto', 'sin balas el arma vuelve a la base');
  assert.equal(sniperShots, 6, 'exactamente las 6 del cargador');
  assert.ok(autoShots > 0, 'el cañón automático sigue disparando (no se queda mudo)');
});

test('francotirador: pedir un arma especial sin munición es una intención vacía', () => {
  const m = fresh('tdm');
  clearGeometry(m);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  place(p, 300, 600, 0);
  p.weapon = 'plasma';
  p.ammoSniper = 0;
  p.ammoBoomer = 0;
  p.input = neutral({ weapon: 'sniper' });
  m.stepPlayers(DT);
  assert.equal(p.weapon, 'plasma', 'no se cambia a un arma que no tiene balas');
  p.input = neutral({ weapon: 'boomer' });
  m.stepPlayers(DT);
  assert.equal(p.weapon, 'plasma');
  p.input = neutral({ weapon: 'auto' });
  m.stepPlayers(DT);
  assert.equal(p.weapon, 'auto', 'auto y plasma siempre están disponibles');
});

// ───────────────────────────────────────────────────────────── lanzador boomer

test('boomer: 85 en área 135, sin fuego amigo y con auto-daño', () => {
  const m = fresh('tdm');
  clearGeometry(m);
  const self = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const ally = m.addPlayer('p2', { name: 'B', team: 'cyan' });
  const foe = m.addPlayer('p3', { name: 'C', team: 'coral' });
  const foeOut = m.addPlayer('p4', { name: 'D', team: 'coral' });
  begin(m);
  place(self, 900, 600);
  place(ally, 960, 600);
  place(foe, 1020, 600);
  place(foeOut, 1060, 600);
  for (const p of m.list()) p.hp = 300;

  m.boomerBlast({ owner: 'p1', team: 'cyan' }, 900, 600);

  assert.equal(self.hp, 300 - ARSENAL.boomer.damage, 'el auto-daño existe');
  assert.equal(ally.hp, 300, 'sin fuego amigo');
  assert.equal(foe.hp, 300 - ARSENAL.boomer.damage, 'el enemigo a 120 px cae dentro del radio 135');
  assert.equal(foeOut.hp, 300, 'a 160 px queda fuera del radio');
  const blast = events(m, 'blast');
  assert.equal(blast.length, 1);
  assert.equal(blast[0].w, 'boomer');
  assert.equal(blast[0].id, 'p1', 'el evento lleva el id del dueño');
});

test('boomer: la pared bloquea la línea de la explosión por igual a ambos lados', () => {
  const m = fresh('tdm');
  clearGeometry(m);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const front = m.addPlayer('p2', { name: 'B', team: 'coral' });
  const behind = m.addPlayer('p3', { name: 'C', team: 'coral' });
  begin(m);
  place(p, 700, 600);
  place(front, 1010, 600);
  place(behind, 790, 600);
  for (const q of m.list()) q.hp = 300;
  const muralla = wall(99, 845, 600, 20, 140, 400);
  m.covers = [muralla];

  m.boomerBlast({ owner: 'p1', team: 'cyan' }, 900, 600);

  assert.equal(front.hp, 300 - ARSENAL.boomer.damage, 'delante de la pared: daño completo');
  assert.equal(behind.hp, 300, 'detrás de la pared: la LOS lo protege');
  assert.equal(muralla.hp, 400 - ARSENAL.boomer.coverDamage, 'la pared se come 100');
});

test('boomer: una pared frágil que cae en esta explosión NO deja pasar el daño', () => {
  const m = fresh('tdm');
  clearGeometry(m);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const behind = m.addPlayer('p2', { name: 'B', team: 'coral' });
  begin(m);
  place(p, 700, 600);
  place(behind, 790, 600);
  for (const q of m.list()) q.hp = 300;
  // 50 de vida < 100 de daño del boomer: la explosión la derriba.
  const fragil = wall(98, 845, 600, 20, 140, 50);
  m.covers = [fragil];

  m.boomerBlast({ owner: 'p1', team: 'cyan' }, 900, 600);
  assert.equal(behind.hp, 300, 'la pared protege durante el impacto que la rompe');
  assert.equal(m.covers.length, 0, 'y sí se destruye');

  // Segundo estallido: ya no hay pared, el daño pasa.
  m.boomerBlast({ owner: 'p1', team: 'cyan' }, 900, 600);
  assert.equal(behind.hp, 300 - ARSENAL.boomer.damage, 'sin pared el área alcanza');
});

test('boomer: al chocar con una pared el centro de la explosión sale del collider', () => {
  const m = fresh('tdm');
  clearGeometry(m);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  place(p, 300, 400, 0);
  const muro = wall(5, 800, 400, 24, 400, 100000);
  m.covers = [muro];
  p.weapon = 'boomer';
  p.ammoBoomer = AMMO_MAX.boomer;
  p.fireCd = 0;
  assert.equal(m.firePlayer(p), 1);

  let ev = null;
  for (let i = 0; i < 400 && !ev; i++) {
    m.stepBullets(DT);
    ev = m.drainEvents().find((e) => e.k === 'blast') ?? null;
  }
  assert.ok(ev, 'el boomer estalla contra la pared');
  assert.equal(ev.w, 'boomer');
  // Fuera del collider de verdad (no basta con estar "cerca").
  assert.equal(coverContact(ev.x, ev.y, 5, muro, m.world), null, `punto ${ev.x} dentro del muro`);
  assert.ok(ev.x < muro.x - muro.w / 2, 'queda por delante de la cara de impacto');
  assert.ok(
    muro.x - muro.w / 2 - ev.x <= 25,
    `sale a superficie + epsilon, no a media arena: ${(muro.x - muro.w / 2 - ev.x).toFixed(1)} px`,
  );
  assert.ok(Math.abs(ev.y - 400) < 0.5, 'la normal es perpendicular a la cara');
  assert.ok(m.bullets.length === 0, 'el proyectil se consume');
});

test('boomer: sin tocar nada estalla al agotar su mecha', () => {
  const m = fresh('tdm');
  clearGeometry(m);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  place(p, 300, 600, 0);
  p.weapon = 'boomer';
  p.ammoBoomer = AMMO_MAX.boomer;
  p.fireCd = 0;
  m.firePlayer(p);
  const start = m.bullets[0].x;
  for (let i = 0; i < 400 && m.bullets.length > 0; i++) m.stepBullets(DT);
  const ev = events(m, 'blast')[0];
  assert.ok(ev, 'hay explosión por mecha');
  const travelled = Math.abs(ev.x - start);
  const expected = ARSENAL.boomer.speed * ARSENAL.boomer.life;
  assert.ok(Math.abs(travelled - expected) < 40, `alcance por mecha ~${expected} (real ${travelled})`);
});

// ─────────────────────────────────────────────────────────────────────── humo

test('humo: 2 cargas por vida, cooldown 6 y nube con radio/duración del contrato', () => {
  const m = fresh('koth');
  clearGeometry(m);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  place(p, 300, 600, 0);
  assert.equal(p.smokeAmmo, SMOKE.ammo, '2 granadas por vida');
  assert.equal(p.smokeCd, 0);

  p.input = neutral({ smoke: true });
  m.stepPlayers(DT);
  assert.equal(p.smokeAmmo, SMOKE.ammo - 1);
  assert.ok(p.smokeCd > 0 && p.smokeCd <= SMOKE.cooldown);
  const grenade = m.bullets.find((b) => b.kind === 'smoke');
  assert.ok(grenade, 'sale un proyectil de humo');

  // El flanco: mantener pulsado no repite (ya no gasta la segunda).
  for (let i = 0; i < 30; i++) m.stepPlayers(DT);
  assert.equal(p.smokeAmmo, SMOKE.ammo - 1, 'mantener R3 no repite');

  for (let i = 0; i < 40 && m.smokes.length === 0; i++) m.stepBullets(DT);
  assert.equal(m.smokes.length, 1, 'la mecha despliega la nube');
  const cloud = m.smokes[0];
  assert.equal(cloud.r, SMOKE.radius);
  assert.ok(cloud.remaining > 0 && cloud.remaining <= SMOKE.life);
  assert.equal(events(m, 'smoke')[0].id, 'p1', 'el evento de humo lleva el id del dueño');
});

test('humo: tope de nubes simultáneas y caducidad a los 6 s', () => {
  const m = fresh('koth');
  clearGeometry(m);
  m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  for (let i = 0; i < SMOKE.maxActive + 4; i++) {
    m.spawnSmokeCloud({ owner: 'p1', team: 'cyan' }, 200 + i * 12, 200);
  }
  assert.equal(m.smokes.length, SMOKE.maxActive, 'tope de nubes vivas');
  for (let i = 1; i < m.smokes.length; i++) {
    assert.ok(m.smokes[i].id > m.smokes[i - 1].id, 'las nubes se identifican y la más vieja cae');
  }

  // La LOS tapa mientras la nube vive…
  assert.equal(m.smokeBlocked(100, 200, 400, 200), true, 'el humo tapa');
  m.stepSmokes(SMOKE.life + 0.01);
  assert.equal(m.smokes.length, 0, 'el humo caduca');
  assert.equal(m.smokeBlocked(100, 200, 400, 200), false, 'sin humo la LOS vuelve');
});

test('humo: los bots no ven ni disparan a través de una nube', () => {
  const m = fresh('koth', 5);
  clearGeometry(m);
  const bot = m.addPlayer('b1', { name: 'B', bot: true, team: 'cyan' });
  const foe = m.addPlayer('h1', { name: 'H', team: 'coral' });
  begin(m);
  m.time = 5; // fuera de la protección de aparición
  place(bot, 600, 600, 0);
  place(foe, 900, 600, Math.PI);
  foe.protectUntil = 0;

  bot.ai.timer = 0;
  m.botThink(bot, DT);
  assert.equal(bot.input.fire, true, 'con la línea despejada el bot dispara');
  m.stepPlayers(DT);
  assert.ok(m.bullets.some((b) => b.owner === 'b1'), 'y la bala existe de verdad');
  m.bullets = [];

  // La nube tapa justo la línea entre ambos.
  const cloud = m.spawnSmokeCloud({ owner: 'p1', team: 'cyan' }, 750, 600);
  assert.equal(m.smokeBlocked(bot.x, bot.y, foe.x, foe.y), true);
  bot.ai.timer = 0;
  m.botThink(bot, DT);
  assert.equal(bot.input.fire, false, 'no dispara a lo que no ve');
  for (let i = 0; i < 120; i++) m.stepPlayers(DT);
  assert.equal(foe.hp, SHIP.maxHp, 'no le llega ni una bala en 2 s');
  assert.equal(m.bullets.filter((b) => b.owner === 'b1').length, 0);

  // Sin la nube vuelve a verlo (se recolocan: el bot se ha movido persiguiendo).
  m.smokes = [];
  place(bot, 600, 600, 0);
  place(foe, 900, 600, Math.PI);
  foe.protectUntil = 0;
  bot.ai.timer = 0;
  m.botThink(bot, DT);
  assert.equal(bot.input.fire, true, 'el humo solo tapa mientras existe');
  assert.ok(cloud.id > 0);
});

// ─────────────────────────────────────────────────────────── rebote de pared

test('rebote: exige una cobertura cerca, tiene cooldown y sale a la velocidad del contrato', () => {
  const m = fresh('koth');
  clearGeometry(m);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  place(p, 900, 600, 0);

  assert.equal(m.startBounce(p), false, 'lejos de todo no hay rebote');
  assert.equal(p.bounceCd, 0, 'y no se gasta el cooldown');

  const muro = wall(7, 960, 600, 20, 200, 1000);
  m.covers = [muro];
  assert.equal(m.startBounce(p), true);
  assert.equal(p.bounceCd, BOUNCE.cooldown, 'cooldown del contrato');
  assert.ok(p.bounceTimer > 0);
  assert.ok(
    Math.abs(Math.hypot(p.bounceVx, p.bounceVy) - BOUNCE.speed) < 1e-6,
    `impulso ${Math.hypot(p.bounceVx, p.bounceVy)}`,
  );
  assert.equal(m.startBounce(p), false, 'el cooldown bloquea el segundo rebote');
  assert.equal(m.coverContactAt(p.x, p.y, SHIP.radius, muro), null, 'arranca fuera de la cobertura');

  // Toda la maniobra: nunca atraviesa la pared.
  for (let i = 0; i < 40; i++) {
    m.stepPlayers(DT);
    assert.equal(
      m.coverContactAt(p.x, p.y, SHIP.radius, muro),
      null,
      `la nave atraviesa la pared en el tick ${i}`,
    );
  }
  assert.ok(events(m, 'bounce').length === 1);
});

test('rebote: es un FLANCO del input (mantener no repite) y no da invulnerabilidad', () => {
  const m = fresh('koth');
  clearGeometry(m);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  place(p, 900, 600, 0);
  m.covers = [wall(7, 960, 600, 20, 200, 1000)];

  p.input = neutral({ bounce: true });
  for (let i = 0; i < 60; i++) m.stepPlayers(DT); // 1 s con el botón pulsado
  assert.equal(events(m, 'bounce').length, 1, 'mantener pulsado no repite');

  // Soltar y volver a pulsar con el cooldown vivo: nada.
  p.input = neutral({ bounce: false });
  m.stepPlayers(DT);
  assert.equal(events(m, 'bounce').length, 1);

  // Rebote en curso: el daño entra igual (nada de invulnerabilidad).
  const hp = p.hp;
  assert.equal(m.damagePlayer(p, 10, 'x'), true);
  assert.equal(p.hp, hp - 10);

  // Tras el cooldown, y de vuelta junto al muro, el flanco vuelve a funcionar.
  place(p, 900, 600, 0);
  p.bounceCd = 0;
  p.input = neutral({ bounce: true, seq: 2 });
  m.stepPlayers(DT);
  assert.equal(events(m, 'bounce').length, 2, 'un flanco nuevo rebota otra vez');
});

// ───────────────────────────────────────────────────────────── pads de armas

test('pads: el cargador se entrega completo, con tope y con el cooldown del tipo', () => {
  const m = fresh('koth', 11);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  const pad = m.pads.find((q) => q.type === 'sniper');
  assert.ok(pad, 'la Ciudadela tiene pad de francotirador');
  place(p, pad.x, pad.y);

  m.drainEvents();
  m.stepPads(DT);
  assert.equal(p.ammoSniper, AMMO_MAX.sniper, 'cargador completo');
  assert.ok(Math.abs(pad.cd - PAD.sniper.cooldown) < 0.05, `cooldown del pad: ${pad.cd}`);
  assert.equal(events(m, 'weapon_pickup').length, 1);
  assert.equal(events(m, 'weapon_pickup')[0].w, 'sniper');

  // Tope duro: aunque se llame al pad muchas veces, nunca pasa del cargador.
  for (let i = 0; i < 5; i++) m.grantPad(p, pad, PAD.sniper);
  assert.equal(p.ammoSniper, AMMO_MAX.sniper * 1, 'sin acumular cargadores');
  assert.equal(AMMO_MAX.sniper, ARSENAL.sniper.ammo);

  // Cooldowns del contrato.
  assert.equal(PAD.sniper.cooldown, 18);
  assert.equal(PAD.boomer.cooldown, 24);
  assert.equal(PAD.smoke.cooldown, 18);
  assert.equal(AMMO_MAX.smoke, SMOKE.ammo);
});

test('pads: con el inventario lleno el pad NO se consume y lo recoge otro', () => {
  const m = fresh('koth', 13);
  const lleno = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  const nuevo = m.addPlayer('p2', { name: 'B', team: 'coral' });
  begin(m);
  const pad = m.pads.find((q) => q.type === 'boomer');
  place(lleno, pad.x, pad.y);
  place(nuevo, pad.x + 4, pad.y + 4);
  lleno.ammoBoomer = AMMO_MAX.boomer; // ya lleva el cargador completo
  nuevo.ammoBoomer = 0;
  pad.cd = 0;

  m.drainEvents();
  // El que ya está lleno no se lleva nada… pero el otro sí: el pad sigue vivo.
  m.stepPads(DT);
  assert.equal(lleno.ammoBoomer, AMMO_MAX.boomer, 'el lleno no acumula');
  assert.equal(nuevo.ammoBoomer, AMMO_MAX.boomer, 'el que tenía hueco lo recoge');
  assert.equal(events(m, 'weapon_pickup').length, 1);
  assert.equal(events(m, 'weapon_pickup')[0].id, nuevo.id);

  // Y si nadie tiene hueco, el pad NO se gasta: queda disponible.
  pad.cd = 0;
  nuevo.ammoBoomer = 0;
  lleno.ammoBoomer = AMMO_MAX.boomer;
  nuevo.alive = false;
  nuevo.downed = true; // un derribado tampoco recoge
  m.stepPads(DT);
  assert.equal(pad.cd, 0, 'nadie elegible: el pad no entra en cooldown');
  assert.equal(nuevo.ammoBoomer, 0);
});

test('pads: un derribado no recoge munición', () => {
  const m = fresh('koth', 17);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  const pad = m.pads.find((q) => q.type === 'smoke');
  place(p, pad.x, pad.y);
  p.smokeAmmo = 0;
  p.alive = false;
  p.downed = true;
  p.downedHp = 45;
  m.stepPads(DT);
  assert.equal(p.smokeAmmo, 0, 'derribado: sin munición');
  assert.equal(pad.cd, 0);
});

// ─────────────────────────────────────── campo de batalla (Match y sala)

test('Match: el campo de batalla cambia la geometría y es atómico', () => {
  const m = fresh('koth');
  assert.equal(m.battlefield, 'citadel', 'la API permite pedir la Ciudadela');
  assert.equal(m.covers.length, 24);
  assert.ok(m.covers.every((c) => c.w > 0 && c.h > 0), 'Ciudadela: rectángulos');
  assert.equal(m.pads.length, 4);

  m.spawnSmokeCloud({ owner: 'x', team: 'cyan' }, 400, 400);
  assert.equal(m.setBattlefield('orbit'), true);
  assert.equal(m.battlefield, 'orbit');
  assert.equal(m.covers.length, 12, 'vuelve el parque circular legacy');
  assert.ok(m.covers.every((c) => c.w === 0 && c.h === 0));
  assert.equal(m.pads.length, 0, 'orbit no tiene pads de mapa');
  assert.equal(m.smokes.length, 0, 'el humo pertenece a la geometría anterior');

  assert.equal(m.setBattlefield('nope'), false, 'id inválido: no cambia nada');
  assert.equal(m.battlefield, 'orbit');
  assert.equal(m.setBattlefield('orbit'), false, 'mismo mapa: sin cambios');
  assert.equal(sanitizeBattlefield('citadel'), 'citadel');
  assert.equal(sanitizeBattlefield(42), null);

  // Volver a la Ciudadela recoloca a todo el mundo fuera de los muros.
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  place(p, 552, 320); // justo encima de un muro de la Ciudadela
  assert.equal(m.setBattlefield('citadel'), true);
  assert.equal(m.coverContactAt(p.x, p.y, SHIP.radius, m.covers[0]), null, 'nadie aparece dentro de un muro');
});

test('sala: Ciudadela por defecto, solo el anfitrión y solo fuera de partida', () => {
  const room = new Room('CIU1', { rng: mulberry32(3) });
  assert.equal(room.battlefield, 'citadel');
  const roster = room.rosterPayload();
  assert.equal(roster.battlefield, 'citadel');
  assert.ok(roster.battlefields.some((b) => b.id === 'orbit') && roster.battlefields.some((b) => b.id === 'citadel'));

  const host = fakeClient('h', 'Anfitrión');
  const guest = fakeClient('g', 'Invitado');
  room.addClient(host, { name: 'Anfitrión', team: 'cyan' });
  room.addClient(guest, { name: 'Invitado', team: 'coral' });

  assert.deepEqual(room.setBattlefield(guest, 'orbit'), { ok: false, reason: 'no_eres_host' });
  assert.equal(room.battlefield, 'citadel', 'el invitado no cambia el mapa');
  assert.deepEqual(room.setBattlefield(host, 'ovni'), { ok: false, reason: 'battlefield_invalido' });
  assert.equal(room.battlefield, 'citadel', 'un id inválido no toca la partida');

  assert.equal(room.setBattlefield(host, 'orbit').ok, true);
  assert.equal(room.battlefield, 'orbit');
  assert.equal(room.match.covers.length, 12);

  room.startMatch();
  assert.deepEqual(room.setBattlefield(host, 'citadel'), { ok: false, reason: 'en_partida' });
  assert.equal(room.battlefield, 'orbit');

  room.match.phase = 'ended';
  assert.equal(room.setBattlefield(host, 'citadel').ok, true, 'al terminar la partida sí se puede');
});

// ─────────────────────────────────────────────── colina con arquitectura

test('colina: en la Ciudadela manda el CENTRO y la colina puede englobar coberturas', () => {
  const m = fresh('koth', 3);
  begin(m);
  const cx = m.hill.x;
  const cy = m.hill.y;

  // Una cobertura DENTRO del radio de la colina pero sin tocar su centro: vale.
  m.covers = [circle(1, cx + 140, cy, 40)];
  assert.equal(m.hillCenterFree(cx, cy), true, 'la colina puede englobar coberturas');
  assert.ok(torusDistance(cx + 140, cy, cx, cy, m.world) + 40 < HILL.radius, 'de verdad cae dentro');

  // Una cobertura ENCIMA del centro: no vale.
  m.covers = [circle(2, cx, cy, 40)];
  assert.equal(m.hillCenterFree(cx, cy), false, 'el centro tiene que ser transitable');

  // Un rectángulo tampoco puede ocupar el centro (contacto exacto, no circle).
  m.covers = [wall(3, cx, cy, 24, 400, 640)];
  assert.equal(m.hillCenterFree(cx, cy), false);
  m.covers = [wall(4, cx + 200, cy, 24, 400, 640)];
  assert.equal(m.hillCenterFree(cx, cy), true);

  // En `orbit` la política clásica no cambia: sin arquitectura siempre libre.
  const orbit = fresh('koth', 3, 'classic', 'orbit');
  orbit.covers = [circle(9, orbit.hill.x, orbit.hill.y, 40)];
  assert.equal(orbit.hillCenterFree(orbit.hill.x, orbit.hill.y), true, 'orbit no usa la política nueva');
});

test('colina: varios movimientos en Ciudadela (classic y wide) con centro libre', () => {
  for (const arena of ['classic', 'wide']) {
    const m = fresh('koth', 21, arena);
    begin(m);
    const min = hillMinDistance(m.world);
    const bounds = hillBounds(m.world, HILL.radius);
    m.hillMoves = 0;
    for (let i = 0; i < 12; i++) {
      const prev = { x: m.hill.x, y: m.hill.y };
      m.scheduleNextHill();
      m.moveHill();
      const d = torusDistance(m.hill.x, m.hill.y, prev.x, prev.y, m.world);
      assert.ok(d >= min - 1e-6, `${arena}: salto ${d.toFixed(1)} < mínimo ${min}`);
      assert.equal(m.hillCenterFree(m.hill.x, m.hill.y), true, `${arena}: centro ocupado`);
      assert.ok(
        m.hill.x >= bounds.minX - 1e-6 &&
          m.hill.x <= bounds.maxX + 1e-6 &&
          m.hill.y >= bounds.minY - 1e-6 &&
          m.hill.y <= bounds.maxY + 1e-6,
        `${arena}: fuera de los márgenes`,
      );
    }
    assert.equal(m.hillMoves, 12);

    // Con rocas grandes de por medio, la colina no aterriza encima.
    const rock = { id: 1, size: 0, x: m.world.w * 0.3, y: m.world.h * 0.3, vx: 0, vy: 0, hp: 60, angle: 0, spin: 0, shape: [] };
    m.asteroids = [rock];
    for (let i = 0; i < 6; i++) {
      const next = m.nextHillPosition();
      const d = torusDistance(next.x, next.y, rock.x, rock.y, m.world);
      assert.ok(d >= HILL.radius + HILL.rockClearance - 1e-6, `${arena}: colina sobre una roca (${d.toFixed(1)})`);
      m.setHill(next.x, next.y);
    }
  }
});

// ───────────────────────────────────────────── snapshot v2 y modelos

test('snapshot v2: tac.map, tac.wp y tac.sm con la Ciudadela más cargada', () => {
  const m = fresh('tdm', 31);
  for (let i = 0; i < 4; i++) m.addPlayer(`c${i}`, { name: `C${i}`, team: 'cyan', slot: i + 1 });
  for (let i = 0; i < 4; i++) m.addPlayer(`o${i}`, { name: `O${i}`, team: 'coral', slot: i + 5 });
  begin(m);
  const lista = m.list();
  lista.forEach((p, i) => {
    place(p, 200 + i * 120, 200 + i * 40, i * 0.3);
    p.weapon = 'plasma';
    p.ammoSniper = AMMO_MAX.sniper;
    p.ammoBoomer = AMMO_MAX.boomer;
    p.bounceCd = BOUNCE.cooldown;
    p.aimCharge01 = 1;
  });
  for (let i = 0; i < SMOKE.maxActive; i++) m.spawnSmokeCloud({ owner: 'c0', team: 'cyan' }, 300 + i * 20, 500);
  while (m.asteroids.length < 46) m.spawnAsteroid(0);

  const snap = m.snapshot();
  assert.equal(snap.tac.on, true);
  assert.equal(snap.tac.map, 'citadel', 'tac.map dice el campo de batalla');
  assert.equal(snap.tac.cs.length, 24);
  for (const c of snap.tac.cs) {
    assert.equal(c.length, 9, '[id,x,y,r,hp,maxHp,w,h,kind]');
    assert.ok(['wall', 'block', 'hex'].includes(c[8]), `kind ${c[8]}`);
    assert.ok(c[6] > 0 && c[7] > 0, 'Ciudadela: rectángulos con ancho y alto');
    assert.ok(c[3] >= Math.max(c[6], c[7]) / 2 - 1e-9, 'r es el radio envolvente (nunca la colisión)');
  }
  assert.equal(snap.tac.wp.length, 4);
  for (const w of snap.tac.wp) {
    assert.equal(w.length, 5, '[id,x,y,type,remaining]');
    assert.ok(Object.hasOwn(PAD, w[3]), `tipo de pad ${w[3]}`);
  }
  assert.equal(snap.tac.sm.length, SMOKE.maxActive);
  for (const s of snap.tac.sm) {
    assert.equal(s.length, 6, '[id,x,y,r,remaining,team]');
    assert.equal(s[3], SMOKE.radius);
  }
  assert.equal(snap.tac.ps.length, 8);
  for (const row of snap.tac.ps) {
    assert.equal(row.length, 16);
    assert.ok(['auto', 'plasma', 'sniper', 'boomer'].includes(row[1]));
    assert.ok(SHIP_MODELS.some((s) => s.id === row[6]), `modelo ${row[6]}`);
    assert.equal(row[7], false);
    assert.equal(row[8], AMMO_MAX.sniper);
    assert.equal(row[9], AMMO_MAX.boomer);
    assert.equal(row[10], SMOKE.ammo);
    assert.equal(row[12], 1);
  }
  const bytes = Buffer.byteLength(JSON.stringify(snap));
  assert.ok(bytes < NET.maxSnapshotBytes, `snapshot de Ciudadela de ${bytes} bytes`);
});

test('modelos cosméticos: saneado, persistencia por input y reparto de los bots', () => {
  assert.equal(sanitizeShipModel('viper'), 'viper');
  assert.equal(sanitizeShipModel('VIPER'), null, 'el saneador es estricto; el input ya pasa a minúsculas');
  assert.equal(sanitizeShipModel('ovni'), null);
  assert.equal(SHIP_DEFAULT, 'viper');

  const m = fresh('tdm', 41);
  clearGeometry(m);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  begin(m);
  place(p, 600, 600);
  assert.equal(p.model, SHIP_DEFAULT);
  p.input = neutral({ model: 'bastion' });
  m.stepPlayers(DT);
  assert.equal(p.model, 'bastion', 'el input válido cambia el modelo');
  p.input = neutral({ model: null });
  m.stepPlayers(DT);
  assert.equal(p.model, 'bastion', 'sin campo no se cambia: persiste');
  for (const id of ['alastar', 'interceptor', 'flecha', 'lobo']) {
    p.input = neutral({ model: id });
    m.stepPlayers(DT);
    assert.equal(p.model, id, `el servidor acepta el casco cosmético ${id}`);
  }

  // Los bots recorren todo el catálogo (nunca dos iguales seguidos).
  const bots = Array.from({ length: SHIP_MODELS.length }, (_, i) => m.addBot(i % 2 ? 'coral' : 'cyan'));
  const ids = bots.map((b) => b.model);
  assert.equal(new Set(ids).size, SHIP_MODELS.length, `modelos distintos: ${ids.join(',')}`);
  for (const id of ids) assert.ok(SHIP_MODELS.some((s) => s.id === id));
  const row = m.snapshot().tac.ps.find((r) => r[0] === p.id);
  assert.equal(row[6], 'lobo', 'el modelo viaja en ps[6]');
});
