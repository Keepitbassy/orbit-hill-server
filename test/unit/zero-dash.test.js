// Tests unitarios del prototipo ZERO DASH (evasión sin enfriamiento).
//
// Contrato:
//  - Match acepta `dashCooldown` (finito, 0..10; default 2.6 LEGACY).
//  - Las salas NUEVAS lo fijan a 0, sin pasar por `settings` ni permitir que el
//    cliente lo altere.
//  - `snapshot().tac.dashCooldown` viaja SIEMPRE, numérico.
//  - Con cooldown 0: una nueva pulsación o un cambio de dirección reinician el
//    impulso incluso durante uno activo; mantener la MISMA dirección solo
//    encadena al terminar su duración (nunca 60 eventos por segundo).
//
// No se modifica ningún test histórico: aquí solo se añaden casos nuevos.

import test from 'node:test';
import assert from 'node:assert/strict';

import { Match, sanitizeDashCooldown, DASH_COOLDOWN_MIN, DASH_COOLDOWN_MAX } from '../../server/match.js';
import { Room, ROOM_DASH_COOLDOWN } from '../../server/room.js';
import { TACTICAL } from '../../shared/tactical.js';
import { sanitizeInput } from '../../shared/rules.js';
import { mulberry32, torusDistance } from '../../shared/physics.js';
import { DT, SHIP } from '../../shared/constants.js';

// ─────────────────────────────────────────────────────────────────── helpers

function freshZero(mode = 'koth', seed = 7, opts = {}) {
  return new Match({ rng: mulberry32(seed), seed, mode, tactical: true, dashCooldown: 0, ...opts });
}

function beginPlaying(m) {
  m.startMatch();
  m.countdown = 0;
  m.tick(DT);
  m.asteroids = [];
  m.respawnTimer = -1e6;
  for (const p of m.list()) p.protectUntil = 0;
  return m;
}

function place(p, x, y, angle = 0) {
  p.x = x;
  p.y = y;
  p.angle = angle;
  p.vx = 0;
  p.vy = 0;
  return p;
}

const dashEvents = (m) => m.drainEvents().filter((e) => e.k === 'dash');

// ────────────────────────────────────────────── contrato del enfriamiento

test('Match conserva el default LEGACY 2.6 y las salas nuevas nacen con su espera', () => {
  const legacy = new Match({ rng: mulberry32(1), seed: 1, mode: 'koth', tactical: true });
  assert.equal(legacy.dashCooldown, TACTICAL.dash.cooldown);
  assert.equal(legacy.dashCooldown, 2.6);
  assert.equal(legacy.snapshot().tac.dashCooldown, 2.6, 'el snapshot legacy sigue numérico');

  const zero = freshZero();
  assert.equal(zero.dashCooldown, 0);
  const snap = zero.snapshot();
  assert.equal(snap.tac.dashCooldown, 0);
  assert.equal(snap.tac.on, true, 'koth + perfil => tac activo');

  // La sala (autoridad) fija el 0 del prototipo, sin campo en settings.
  const room = new Room('TEST', { rng: mulberry32(2), mode: 'koth', settings: { arena: 'wide', hillSeconds: 30 } });
  assert.equal(room.match.dashCooldown, ROOM_DASH_COOLDOWN);
  assert.equal(room.settingsPayload().dashCooldown, undefined, 'dashCooldown NO viaja por settings');
  assert.equal(room.match.snapshot().tac.dashCooldown, ROOM_DASH_COOLDOWN);
});

test('dashCooldown siempre numérico en el snapshot, incluso sin perfil', () => {
  const classic = new Match({ rng: mulberry32(3), seed: 3 });
  const tac = classic.snapshot().tac;
  assert.equal(typeof tac.dashCooldown, 'number');
  assert.ok(Number.isFinite(tac.dashCooldown));
  assert.equal(tac.on, false);
});

test('sanitizeDashCooldown acota y cae al legacy ante basura', () => {
  assert.equal(sanitizeDashCooldown(undefined), 2.6);
  assert.equal(sanitizeDashCooldown(NaN), 2.6);
  assert.equal(sanitizeDashCooldown(Infinity), 2.6);
  assert.equal(sanitizeDashCooldown('x'), 2.6);
  assert.equal(sanitizeDashCooldown(0), 0);
  assert.equal(sanitizeDashCooldown(1.5), 1.5);
  assert.equal(sanitizeDashCooldown(-1), DASH_COOLDOWN_MIN);
  assert.equal(sanitizeDashCooldown(99), DASH_COOLDOWN_MAX);
  assert.equal(DASH_COOLDOWN_MIN, 0);
  assert.equal(DASH_COOLDOWN_MAX, 10);

  assert.equal(new Match({ tactical: true, dashCooldown: 99 }).dashCooldown, 10);
  assert.equal(new Match({ tactical: true, dashCooldown: -5 }).dashCooldown, 0);
});

// ─────────────────────────────────────────────────────── dinámica Zero Dash

test('cooldown 0: dos pulsaciones nuevas en menos de .22 s se aceptan', () => {
  const m = freshZero('koth', 11);
  const p = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 900, 600, 0);
  beginPlaying(m);

  m.setInput('p1', sanitizeInput({ seq: 1, dash: 1 }));
  m.tick(DT);
  assert.equal(dashEvents(m).length, 1, 'primera pulsación arranca el impulso');
  assert.equal(p.dashCd, 0, 'sin enfriamiento: nada de espera');

  // Soltar y volver a pulsar MUY pronto (< .22 s = duración del impulso).
  const elapsed = .22;
  assert.ok(3 * DT < elapsed, 'el hueco real es menor que la duración');
  m.setInput('p1', sanitizeInput({ seq: 2, dash: 0 }));
  m.tick(DT);
  m.setInput('p1', sanitizeInput({ seq: 3, dash: 1 }));
  m.tick(DT);
  assert.equal(dashEvents(m).length, 1, 'la nueva pulsación reinicia el impulso aunque siguiera activo');
  assert.ok(p.dashTimer > TACTICAL.dash.duration - DT - 1e-6, 'el impulso se reinicia desde su duración completa');
});

test('mantener la MISMA dirección encadena ~5 impulsos en 60 ticks, nunca 60', () => {
  const m = freshZero('koth', 12);
  const p = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 900, 600, 0);
  beginPlaying(m);

  let dashes = 0;
  for (let i = 0; i < 60; i++) {
    m.setInput('p1', sanitizeInput({ seq: i + 1, dash: 1 }));
    m.tick(DT);
    if (i >= 1) dashes += dashEvents(m).length; // el tick 0 aún no tenía input
  }
  // 1 s / 0.22 s ≈ 4.5 encadenados: debe estar cerca de 5, jamás 60.
  assert.ok(dashes >= 4 && dashes <= 7, `impulsos encadenados inesperados: ${dashes}`);
  assert.ok(dashes < 15, `spam de eventos al mantener: ${dashes}`);
  assert.equal(p.dashCd, 0);
});

test('revertir la dirección reinicia el impulso al instante', () => {
  const m = freshZero('koth', 13);
  const p = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 900, 600, 0);
  beginPlaying(m);

  m.setInput('p1', sanitizeInput({ seq: 1, dash: 1 }));
  m.tick(DT);
  for (let i = 0; i < 3; i++) {
    m.setInput('p1', sanitizeInput({ seq: 2 + i, dash: 1 }));
    m.tick(DT);
    dashEvents(m);
  }
  assert.ok(p.dashTimer > 0, 'sigue en mitad del impulso');
  const vy0 = p.dashVy;

  m.setInput('p1', sanitizeInput({ seq: 9, dash: -1 }));
  m.tick(DT);
  assert.equal(dashEvents(m).length, 1, 'el reverso reinicia el impulso de inmediato');
  assert.ok(p.dashTimer > TACTICAL.dash.duration - DT - 1e-6);
  assert.notEqual(Math.sign(p.dashVy), Math.sign(vy0), 'la dirección del impulso cambia');
});

test('el cooldown 0 no encadena si no se mantiene ni se vuelve a pulsar', () => {
  const m = freshZero('koth', 14);
  const p = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 900, 600, 0);
  beginPlaying(m);

  m.setInput('p1', sanitizeInput({ seq: 1, dash: 1 }));
  m.tick(DT);
  dashEvents(m);
  for (let i = 0; i < 40; i++) {
    m.setInput('p1', sanitizeInput({ seq: 2 + i, dash: 0 }));
    m.tick(DT);
    assert.equal(dashEvents(m).length, 0, 'sin pulsación no hay esquiva');
  }
});

// ───────────────────────────────────────── pared, daño e invulnerabilidad

test('con cooldown 0 la esquiva sigue chocando con la pared y sigue sin proteger', () => {
  const m = freshZero('koth', 15);
  const p = m.addPlayer('p1', { name: 'A', team: 'cyan' });
  beginPlaying(m);
  const cover = { id: 1, x: 700, y: 600, r: TACTICAL.cover.radius, hp: 320, maxHp: 320 };
  m.covers = [cover];
  place(p, 700 - TACTICAL.cover.radius - 20, 600, 0);
  m.setInput('p1', sanitizeInput({ seq: 1, dash: 1, thrust: true }));
  for (let i = 0; i < Math.round(0.6 / DT); i++) {
    m.setInput('p1', sanitizeInput({ seq: 2 + i, dash: 1, thrust: true }));
    m.tick(DT);
  }
  const d = torusDistance(p.x, p.y, cover.x, cover.y, m.world);
  assert.ok(d >= TACTICAL.cover.radius + SHIP.radius - 0.5, `atravesó la cobertura: d=${d.toFixed(1)}`);

  // Sin invulnerabilidad: sigue recibiendo daño durante/tras la esquiva.
  for (const q of m.list()) q.protectUntil = 0;
  const hp = p.hp;
  m.damagePlayer(p, 25, null);
  assert.ok(p.hp < hp, 'la esquiva no protege del daño');
  assert.equal(p.protectUntil, 0, 'la esquiva no concede protección alguna');
});

// ───────────────────────────────────────────── estados sin acción de esquiva

test('derribado, muerto y FFA no pueden esquivar', () => {
  const m = freshZero('tdm', 16);
  const a = place(m.addPlayer('a', { name: 'A', team: 'cyan' }), 400, 400, 0);
  const b = place(m.addPlayer('b', { name: 'B', team: 'coral' }), 1400, 400, 0);
  beginPlaying(m);

  // Derribado: el input se ignora por completo.
  m.enterDowned(a, 'b');
  m.setInput('a', sanitizeInput({ seq: 1, dash: 1 }));
  m.tick(DT);
  assert.equal(dashEvents(m).length, 0, 'un derribado no esquiva');
  assert.equal(a.dashTimer, 0);

  // Muerto definitivo: tampoco.
  m.finalDeath(b, 'a');
  m.setInput('b', sanitizeInput({ seq: 2, dash: -1 }));
  m.tick(DT);
  assert.equal(dashEvents(m).length, 0, 'un muerto no esquiva');
  assert.equal(b.dashTimer, 0);

  // FFA no es perfil táctico efectivo: la esquiva se filtra (vuelo legacy).
  const ffa = freshZero('ffa', 17);
  const p = place(ffa.addPlayer('p1', { name: 'F', team: 'cyan' }), 500, 500, 0);
  beginPlaying(ffa);
  ffa.setInput('p1', sanitizeInput({ seq: 1, dash: 1 }));
  ffa.tick(DT);
  assert.equal(dashEvents(ffa).length, 0, 'FFA no tiene esquiva táctica');
  assert.equal(p.dashTimer, 0);
});

test('los spawns y rescates reinician el flanco de esquiva', () => {
  const m = freshZero('koth', 18);
  const p = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 900, 600, 0);
  beginPlaying(m);
  m.setInput('p1', sanitizeInput({ seq: 1, dash: 1 }));
  m.tick(DT);
  assert.equal(p.dashHeld, true);

  m.spawnPlayer(p);
  assert.equal(p.dashHeld, false, 'el respawn limpia el flanco');
  assert.equal(p.dashDir, 0);
  assert.equal(p.dashCd, 0);

  // Rescate: mismo trato.
  m.enterDowned(p, null);
  p.dashHeld = true;
  p.dashDir = 1;
  m.revivePlayer(p, null);
  assert.equal(p.dashHeld, false, 'el rescate limpia el flanco');
  assert.equal(p.dashDir, 0);
});

test('el cliente no puede falsificar el enfriamiento', () => {
  const forged = sanitizeInput({ seq: 1, dash: 1, dashCooldown: -1, dashCd: 999, cd: 0, cooldown: 0 });
  assert.equal(Object.hasOwn(forged, 'dashCooldown'), false);
  assert.equal(Object.hasOwn(forged, 'dashCd'), false);

  const m = freshZero('koth', 19);
  const p = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 900, 600, 0);
  beginPlaying(m);
  m.setInput('p1', forged);
  m.tick(DT);
  assert.equal(m.dashCooldown, 0, 'la autoridad manda: el cooldown sigue siendo el de la sala');
  assert.equal(p.dashCd, 0, 'la nave queda lista de inmediato según la autoridad');
});

// ───────────────────────────────────────────── disparo intacto junto a dash

test('la esquiva no altera el disparo (una pulsación = una acción por cadencia)', () => {
  const m = freshZero('koth', 20);
  const p = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 900, 600, 0);
  beginPlaying(m);

  m.setInput('p1', sanitizeInput({ seq: 1, fire: true, dash: 1, rot: 0 }));
  m.tick(DT);
  const shots = m.drainEvents().filter((e) => e.k === 'shoot').length;
  assert.equal(shots, 1, 'un disparo por tick como mucho');
  assert.ok(p.fireCd > 0, 'el disparo marca su propia cadencia');

  // El siguiente tick, aún con dash mantenido y gatillo sostenido, respeta la
  // cadencia del arma (no dispara otra vez de inmediato).
  m.setInput('p1', sanitizeInput({ seq: 2, fire: true, dash: 1, rot: 0 }));
  m.tick(DT);
  assert.equal(m.drainEvents().filter((e) => e.k === 'shoot').length, 0, 'la esquiva no acelera el gatillo');
});

// ───────────────────────────────────────── cambio de modo / revancha / lobby

test('cambio de modo, lobby y revancha limpian el flanco y conservan el 0', () => {
  const m = freshZero('koth', 21);
  const p = place(m.addPlayer('p1', { name: 'A', team: 'cyan' }), 900, 600, 0);
  beginPlaying(m);
  m.setInput('p1', sanitizeInput({ seq: 1, dash: 1 }));
  m.tick(DT);
  assert.equal(p.dashHeld, true);

  // Cambio de modo -> backToLobby: flanco limpio, cooldown de la partida intacto.
  m.setMode('tdm');
  assert.equal(m.phase, 'lobby');
  assert.equal(p.dashHeld, false, 'el cambio de modo limpia el flanco');
  assert.equal(p.dashDir, 0);
  assert.equal(m.dashCooldown, 0, 'el cooldown 0 sobrevive al cambio de modo');

  // Volver a jugar (revancha) mantiene el 0 y arranca con flanco limpio.
  const p2 = m.list()[0];
  p2.dashHeld = true;
  p2.dashDir = -1;
  m.startMatch();
  assert.equal(m.dashCooldown, 0);
  assert.equal(p2.dashHeld, false, 'el rematch limpia el flanco');
  assert.equal(p2.dashDir, 0);
  assert.equal(m.snapshot().tac.dashCooldown, 0);
});

test('la sala también limpia el flanco al volver al lobby', () => {
  const room = new Room('ZERO', { rng: mulberry32(22), mode: 'koth' });
  const p = room.match.addPlayer('h1', { name: 'H', team: 'cyan' });
  room.match.startMatch();
  room.match.countdown = 0;
  room.match.tick(DT);
  room.match.setInput('h1', sanitizeInput({ seq: 1, dash: -1 }));
  room.match.tick(DT);
  assert.equal(p.dashHeld, true);
  room.match.backToLobby();
  assert.equal(p.dashHeld, false, 'el lobby de la sala limpia el flanco');
  assert.equal(room.match.dashCooldown, ROOM_DASH_COOLDOWN);
});

// ───────────────────────────────────────────────────────── bots con 0

test('los bots respetan el cooldown 0 sin inundar de eventos (nada de 60/s)', () => {
  const m = freshZero('koth', 31);
  m.fillWithBots();
  beginPlaying(m);
  const bots = m.list().filter((p) => p.bot).length;
  assert.ok(bots > 0, 'el modo koth completa la plantilla con bots');

  const frames = 180; // 3 s
  let total = 0;
  let maxInTick = 0;
  for (let i = 0; i < frames; i++) {
    m.tick(DT);
    const dashes = m.drainEvents().filter((e) => e.k === 'dash').length;
    total += dashes;
    maxInTick = Math.max(maxInTick, dashes);
  }
  // Con el tope de duración (.22 s) cada bot encadena como mucho ~14 impulsos
  // en 3 s; con 8 naves el techo razonable queda muy por debajo de frames*bots.
  assert.ok(total <= bots * 16 + 8, `demasiados impulsos de bot: ${total}`);
  assert.ok(maxInTick <= 3, `un mismo tick no debe llenarse de esquivas: ${maxInTick}`);
  assert.ok(total < frames, `ni de lejos un evento por tick y bot: ${total}/${frames}`);
  for (const p of m.list()) assert.equal(p.dashCd, 0, 'sin enfriamiento residual');
});
