// Clases de nave: Caza, Pesada y Ligera (solo Rey de la colina y Equipos).
import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { mulberry32, stepShip } from '../../shared/physics.js';
import { DT, FLAG, SHIP } from '../../shared/constants.js';
import { PLASMA_SHIELD, SHIP_CLASSES, classesActive, sanitizeShipClass, shipClassFor } from '../../shared/classes.js';
import { sanitizeInput } from '../../shared/rules.js';

function playing(mode = 'tdm') {
  const m = new Match({ rng: mulberry32(3), seed: 3, mode, tactical: true, dashCooldown: 1.5 });
  m.addPlayer('a', { name: 'A', team: 'cyan', shipClass: 'caza' });
  m.addPlayer('h', { name: 'H', team: 'coral', shipClass: 'pesada' });
  m.addPlayer('l', { name: 'L', team: 'coral', shipClass: 'ligera' });
  m.startMatch();
  m.countdown = 0;
  m.tick(DT);
  m.asteroids = [];
  m.covers = [];
  m.pickups = [];
  m.pads = [];
  m.respawnTimer = -1e6;
  for (const p of m.list()) p.protectUntil = 0;
  m.drainEvents();
  return m;
}
const place = (p, x, y, angle = 0) => Object.assign(p, { x, y, vx: 0, vy: 0, angle, alive: true, downed: false });

test('las clases solo cuentan en Rey de la colina y Equipos', () => {
  assert.equal(classesActive('koth'), true);
  assert.equal(classesActive('tdm'), true);
  for (const mode of ['ffa', 'asteroids', 'asteroids3', 'stocks', 'chaos', 'arcade']) {
    assert.equal(classesActive(mode), false, mode);
    assert.equal(shipClassFor('pesada', mode).id, 'caza', `${mode}: todos iguales`);
  }
  assert.equal(sanitizeShipClass('tanque'), 'caza');
  const ffa = playing('ffa');
  assert.equal(ffa.maxHpOf(ffa.getPlayer('h')), SHIP.maxHp, 'en FFA la Pesada no tiene más vida');
});

test('vida, daño y cadencia por clase', () => {
  const m = playing();
  const [a, h, l] = ['a', 'h', 'l'].map((id) => m.getPlayer(id));
  assert.equal(h.hp, SHIP_CLASSES.pesada.hp);
  assert.equal(l.hp, SHIP_CLASSES.ligera.hp);
  assert.equal(a.hp, 100);
  // La Pesada pega más fuerte, la Ligera menos.
  place(a, 500, 500); place(h, 900, 500); place(l, 900, 900);
  m.damagePlayer(a, 25, 'h');
  assert.equal(a.hp, 100 - 25 * SHIP_CLASSES.pesada.damage);
  a.hp = 100;
  m.damagePlayer(a, 25, 'l');
  assert.equal(a.hp, 100 - 25 * SHIP_CLASSES.ligera.damage);
  // Cadencia: la Ligera dispara más seguido que la Pesada.
  for (const p of [h, l]) { p.fireCd = 0; m.setInput(p.id, sanitizeInput({ seq: 1, fire: true })); }
  m.tick(DT);
  assert.ok(l.fireCd < h.fireCd, `ligera ${l.fireCd} < pesada ${h.fireCd}`);
});

test('giro y velocidad por clase (la predicción usa la misma física)', () => {
  const turned = (cls) => {
    const s = { x: 100, y: 100, vx: 0, vy: 0, angle: 0, classTurn: SHIP_CLASSES[cls].turn };
    for (let i = 0; i < 20; i++) stepShip(s, { rot: 1 }, DT);
    return s.angle;
  };
  assert.ok(turned('pesada') < turned('caza') && turned('caza') < turned('ligera'), 'giro pesada < caza < ligera');
  const straight = (cls) => {
    const s = { x: 0, y: 0, vx: 0, vy: 0, angle: 0, classSpeed: SHIP_CLASSES[cls].speed };
    for (let i = 0; i < 300; i++) stepShip(s, { thrust: true }, DT);
    return Math.hypot(s.vx, s.vy);
  };
  assert.ok(Math.abs(straight('pesada') - SHIP.maxSpeed * SHIP_CLASSES.pesada.speed) < 1, 'tope de la Pesada');
  assert.ok(Math.abs(straight('ligera') - SHIP.maxSpeed * SHIP_CLASSES.ligera.speed) < 1, 'tope de la Ligera');
});

test('escudo de plasma: bloquea balas de frente, no por la espalda, y tiene espera', () => {
  const m = playing();
  const h = m.getPlayer('h');
  place(h, 800, 600, 0); // mira a la derecha
  m.setInput('h', sanitizeInput({ seq: 1, smoke: true }));
  m.tick(DT);
  assert.ok(m.time < h.plasmaUntil, 'escudo arriba');
  assert.ok(h.abilityCd > PLASMA_SHIELD.cooldown - 0.1);
  assert.ok(m.snapshot().ps.find((r) => r[0] === 'h')[8] & FLAG.PLASMA);
  const front = { x: h.x + 10, y: h.y, vx: -1000, vy: 0, owner: 'a', team: 'cyan', damage: 25 };
  assert.equal(m.bulletHitsPlayer(front), true, 'bala consumida');
  assert.equal(h.hp, SHIP_CLASSES.pesada.hp, 'sin daño de frente');
  assert.ok(m.drainEvents().some((e) => e.k === 'plasmablock'));
  const back = { x: h.x - 10, y: h.y, vx: 1000, vy: 0, owner: 'a', team: 'cyan', damage: 25 };
  m.bulletHitsPlayer(back);
  assert.ok(h.hp < SHIP_CLASSES.pesada.hp, 'por la espalda sí entra');
  // No se puede volver a levantar durante la espera.
  m.time = h.plasmaUntil + 0.1;
  assert.equal(m.raisePlasma(h), false);
});

test('Ligera: durante su esquiva las balas la atraviesan; la Caza no', () => {
  const m = playing();
  const l = m.getPlayer('l');
  const a = m.getPlayer('a');
  place(l, 600, 600); place(a, 300, 300);
  l.dashTimer = 0.1;
  const b = { x: l.x, y: l.y, vx: 1000, vy: 0, owner: 'a', team: 'cyan', damage: 25 };
  assert.equal(m.bulletHitsPlayer(b), false, 'la bala sigue de largo');
  assert.equal(l.hp, SHIP_CLASSES.ligera.hp);
  // Su esquiva también recarga antes.
  l.dashTimer = 0;
  l.dashCd = 0;
  m.setInput('l', sanitizeInput({ seq: 2, dash: 1, dashId: 1 }));
  m.tick(DT);
  // Dos cargas: la primera deja otra disponible sin cooldown global.
  assert.equal(l.dashCd, 0, 'queda disponible la segunda carga');
  assert.equal(l.dashRechargeAt.length, 1, 'primera carga recuperándose');
  assert.ok(Math.abs(l.dashRechargeAt[0] - m.time - 1.5 * SHIP_CLASSES.ligera.dashCd + DT) < 0.05, 'recarga de la primera');
});

test('la clase se cambia solo fuera de partida', () => {
  const m = playing();
  assert.equal(m.setShipClass('a', 'pesada'), false, 'en partida no');
  m.phase = 'ended';
  assert.equal(m.setShipClass('a', 'pesada'), true);
  assert.equal(m.getPlayer('a').shipClass, 'pesada');
});

test('Francotiradora: mantener carga, soltar dispara un láser; cargada al máximo sale sola', async () => {
  const { CHARGE_LASER } = await import('../../shared/classes.js');
  const m = new Match({ rng: mulberry32(9), seed: 9, mode: 'tdm', tactical: true });
  m.addPlayer('s', { name: 'S', team: 'cyan', shipClass: 'francotiradora' });
  m.addPlayer('t', { name: 'T', team: 'coral', shipClass: 'caza' });
  m.startMatch(); m.countdown = 0; m.tick(DT);
  m.asteroids = []; m.covers = []; m.pickups = []; m.pads = []; m.respawnTimer = -1e6;
  const s = m.getPlayer('s'); const t = m.getPlayer('t');
  s.assist = false;
  for (const p of [s, t]) p.protectUntil = 0;
  place(s, 300, 600, 0); place(t, 1000, 600, 0); // a 700 px: fuera del tiro rápido
  m.drainEvents();
  // Toque corto: láser corto que no llega.
  m.setInput('s', sanitizeInput({ seq: 1, fire: true }));
  for (let i = 0; i < 12; i++) m.tick(DT);
  m.setInput('s', sanitizeInput({ seq: 2, fire: false }));
  m.tick(DT);
  let rails = m.drainEvents().filter((e) => e.k === 'rail');
  assert.equal(rails.length, 1, 'un disparo al soltar');
  assert.ok(rails[0].lz < 0.2, `carga baja ${rails[0].lz}`);
  assert.equal(t.hp, 100, 'el tiro corto no alcanza');
  // Mantener: se dispara solo al máximo y llega lejos con daño alto.
  place(s, 300, 600, 0); place(t, 1000, 600, 0);
  m.setInput('s', sanitizeInput({ seq: 3, fire: true }));
  let vMax = 0;
  for (let i = 0; i < Math.ceil((CHARGE_LASER.max + CHARGE_LASER.recover) / DT) + 3; i++) { m.tick(DT); }
  rails = m.drainEvents().filter((e) => e.k === 'rail');
  assert.equal(rails.length, 1, 'sale sola al máximo');
  assert.equal(rails[0].lz, 1);
  assert.equal(t.hp, 100 - CHARGE_LASER.damage[1], 'daño máximo');
  void vMax;
});

test('Francotiradora: cargar frena la nave', () => {
  const m = new Match({ rng: mulberry32(9), seed: 9, mode: 'tdm', tactical: true });
  m.addPlayer('s', { name: 'S', team: 'cyan', shipClass: 'francotiradora' });
  m.startMatch(); m.countdown = 0; m.tick(DT);
  const s = m.getPlayer('s');
  m.setInput('s', sanitizeInput({ seq: 1, fire: true, thrust: true }));
  m.tick(DT);
  assert.ok(s.classSpeed < SHIP_CLASSES.francotiradora.speed, 'más lenta cargando');
});

test('Soporte: el pulso cura aliados, levanta derribados y empuja rivales', async () => {
  const { SUPPORT_PULSE } = await import('../../shared/classes.js');
  const m = new Match({ rng: mulberry32(4), seed: 4, mode: 'tdm', tactical: true });
  m.addPlayer('s', { name: 'S', team: 'cyan', shipClass: 'soporte' });
  m.addPlayer('a', { name: 'A', team: 'cyan', shipClass: 'caza' });
  m.addPlayer('d', { name: 'D', team: 'cyan', shipClass: 'caza' });
  m.addPlayer('e', { name: 'E', team: 'coral', shipClass: 'caza' });
  m.startMatch(); m.countdown = 0; m.tick(DT);
  m.asteroids = []; m.covers = []; m.pickups = []; m.pads = []; m.respawnTimer = -1e6;
  const [s, a, d, e] = ['s', 'a', 'd', 'e'].map((id) => m.getPlayer(id));
  for (const p of [s, a, d, e]) p.protectUntil = 0;
  place(s, 600, 600); place(a, 700, 600); place(d, 600, 700); place(e, 500, 600);
  a.hp = 40;
  m.damagePlayer(d, d.hp, 'e');
  assert.equal(d.downed, true);
  m.setInput('s', sanitizeInput({ seq: 1, smoke: true }));
  m.tick(DT);
  assert.equal(a.hp, 40 + SUPPORT_PULSE.heal, 'aliado curado');
  assert.equal(d.downed, false, 'derribado levantado');
  assert.equal(d.alive, true);
  assert.ok(e.vx < -100, `rival empujado (${e.vx})`);
  assert.ok(e.hp === 100, 'sin daño al rival');
  assert.ok(s.abilityCd > SUPPORT_PULSE.cooldown - 0.1, 'con espera');
  assert.equal(m.supportPulse(s), false, 'no se repite en la espera');
});

test('Cañón: tocar suelta bala pequeña; mantener carga una bola que espera a que sueltes', async () => {
  const { BUSTER } = await import('../../shared/classes.js');
  const { parseBulletKind } = await import('../../public/js/tactical-client.js');
  const m = new Match({ rng: mulberry32(11), seed: 11, mode: 'tdm', tactical: true });
  m.addPlayer('c', { name: 'C', team: 'cyan', shipClass: 'canon' });
  m.addPlayer('t', { name: 'T', team: 'coral', shipClass: 'caza' });
  m.addPlayer('u', { name: 'U', team: 'coral', shipClass: 'caza' });
  m.startMatch(); m.countdown = 0; m.tick(DT);
  m.asteroids = []; m.covers = []; m.pickups = []; m.pads = []; m.respawnTimer = -1e6;
  const [c, t, u] = ['c', 't', 'u'].map((id) => m.getPlayer(id));
  c.assist = false;
  for (const p of [c, t, u]) p.protectUntil = 0;
  place(c, 300, 600, 0); place(t, 900, 300); place(u, 900, 900);
  m.drainEvents();
  // Pulsar: una bala pequeña al instante.
  m.setInput('c', sanitizeInput({ seq: 1, fire: true }));
  m.tick(DT);
  let shots = m.drainEvents().filter((e) => e.k === 'shoot');
  assert.equal(shots.length, 1);
  assert.equal(shots[0].w ?? 'auto', 'auto', 'bala normal al pulsar');
  // Mantener 3 s: NO dispara solo (se queda cargado).
  for (let i = 0; i < 180; i++) m.tick(DT);
  assert.equal(m.drainEvents().filter((e) => e.k === 'shoot').length, 0, 'cargado sin disparar');
  assert.ok(m.snapshot().ps.find((r) => r[0] === 'c')[8] & FLAG.CHARGING);
  // Soltar: bola de nivel 2 que atraviesa a dos naves alineadas.
  place(t, 600, 600); place(u, 800, 600);
  m.setInput('c', sanitizeInput({ seq: 2, fire: false }));
  m.tick(DT);
  shots = m.drainEvents().filter((e) => e.k === 'shoot');
  assert.equal(shots[0].w, 'buster2');
  assert.equal(parseBulletKind(m.snapshot().bs[0]), 'buster2', 'el cliente la reconoce');
  for (let i = 0; i < 40; i++) m.tick(DT);
  assert.equal(t.hp, 100 - BUSTER.balls[1].damage, 'daño completo (sin recorte de clase)');
  assert.equal(u.hp, 100 - BUSTER.balls[1].damage, 'la atraviesa y alcanza a la segunda');
  // Carga corta (nivel 1): bola mediana; menos que eso, nada.
  place(c, 300, 600, 0);
  m.setInput('c', sanitizeInput({ seq: 3, fire: true }));
  for (let i = 0; i < Math.ceil(BUSTER.levels[0] / DT) + 2; i++) m.tick(DT);
  m.drainEvents();
  m.setInput('c', sanitizeInput({ seq: 4, fire: false }));
  m.tick(DT);
  assert.equal(m.drainEvents().find((e) => e.k === 'shoot')?.w, 'buster1');
});

test('muerto y esperando reaparecer se puede cambiar de clase; reaparece con la nueva', () => {
  const m = playing();
  const a = m.getPlayer('a');
  assert.equal(m.setShipClass('a', 'pesada'), false, 'vivo no');
  m.damagePlayer(a, 9999, 'h');
  // En Equipos táctico un golpe letal derriba: se remata para que muera.
  if (a.downed) m.damagePlayer(a, 9999, 'h');
  for (let i = 0; i < 5 && a.downed; i++) m.tick(DT);
  if (a.downed) { a.downed = false; a.alive = false; a.respawnAt = m.time + 1; }
  assert.equal(a.alive, false);
  assert.equal(m.setShipClass('a', 'pesada'), true, 'muerto sí');
  for (let i = 0; i < 60 * 8 && m.time < a.respawnAt + DT; i++) m.tick(DT);
  assert.equal(a.alive, false, 'el humano espera la orden de reaparición');
  assert.equal(m.requestRespawn(a.id), true, 'solicitud tras la espera');
  assert.equal(a.alive, true, 'reapareció tras confirmar');
  assert.equal(a.hp, SHIP_CLASSES.pesada.hp, 'con la vida de la nueva clase');
});
