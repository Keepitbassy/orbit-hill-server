// Clases de nave: Caza, Pesada y Ligera (solo Rey de la colina y Equipos).
import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { mulberry32, stepShip } from '../../shared/physics.js';
import { DT, FLAG, SHIP } from '../../shared/constants.js';
import { HEAVY_SPECIALIZATIONS, LASER_SPECIALIZATIONS, SHIP_CLASSES, classesActive, sanitizeShipClass, shipClassFor } from '../../shared/classes.js';
import { sanitizeInput } from '../../shared/rules.js';
import { PAD } from '../../shared/arsenal.js';
import { smokeRail } from '../../public/js/tactical-client.js';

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
  assert.equal(h.abilityCd, HEAVY_SPECIALIZATIONS.guardiana.shield.cooldown, 'recarga de la Guardiana por defecto');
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

test('Artillera láser: cada variante carga, dispara y recupera con sus propios valores', () => {
  for (const [variant, maxTime, maxRange, maxDamage, recover] of [
    [undefined, 0.95, 1350, 85, 0.3],
    ['rafaga', 0.55, 880, 58, 0.24],
  ]) {
    const m = playing();
    const s = m.getPlayer('a');
    const t = m.getPlayer('h');
    assert.equal(m.setShipClass(s.id, 'francotiradora'), false, 'en vida está bloqueado');
    m.phase = 'lobby';
    assert.equal(m.setShipClass(s.id, 'francotiradora', undefined, undefined, variant), true);
    m.startMatch();
    m.countdown = 0;
    m.tick(DT);
    m.asteroids = []; m.covers = []; m.pickups = []; m.pads = []; m.respawnTimer = -1e6;
    s.assist = false;
    for (const p of m.list()) p.protectUntil = 0;
    place(s, 300, 600);
    place(t, 1000, 600); // fuera del tiro corto y al alcance de ambos al máximo
    place(m.getPlayer('l'), 1100, 850);
    assert.equal(s.hp, 90);
    assert.equal(s.laserSpecialization, variant ?? 'precision');
    assert.equal(m.classOf(s).laser.max, maxTime);
    const fullTicks = Math.ceil(maxTime / DT);
    const fire = (seq, held) => m.setInput(s.id, sanitizeInput({ seq, fire: held }));
    const step = n => { for (let i = 0; i < n; i++) m.tick(DT); };
    const rails = () => m.drainEvents().filter(e => e.k === 'rail' && e.id === s.id);
    m.drainEvents();

    fire(1, true);
    step(1);
    fire(2, false);
    step(1);
    assert.deepEqual(rails().map(e => e.lz), [0], 'un disparo corto al soltar');
    assert.equal(t.hp, m.maxHpOf(t), 'el tiro corto no alcanza');

    step(Math.ceil(recover / DT) + 1);
    fire(3, true);
    step(fullTicks - 1);
    assert.equal(rails().length, 0, 'mantener todavía no dispara');
    const charging = m.snapshot().tac.ps.find(row => row[0] === s.id)[15];
    assert.ok(charging > 0.9 && charging < 1, 'carga normalizada por variante');
    step(1);
    let shots = rails();
    if (!shots.length) { step(1); shots = rails(); } // redondeo del tick de carga máxima
    assert.deepEqual(shots.map(e => e.lz), [1], 'sale sola al máximo');
    assert.equal(t.hp, m.maxHpOf(t) - maxDamage, 'daño máximo de la variante');
    assert.equal(s.fireCd, recover);

    fire(4, false);
    step(Math.ceil(recover / DT) + 1);
    place(t, 1000, 850);
    fire(5, true);
    step(fullTicks + 1);
    assert.deepEqual(rails().map(e => e.bx - e.ax), [maxRange], 'alcance máximo sin obstáculos');
  }
});

test('Artillera láser: la movilidad al cargar depende de la especialización', () => {
  for (const [variant, slow] of [['precision', 0.60], ['rafaga', 0.75]]) {
    const m = new Match({ rng: mulberry32(9), seed: 9, mode: 'tdm', tactical: true });
    const s = m.addPlayer('s', { name: 'S', team: 'cyan', shipClass: 'francotiradora', laserSpecialization: variant });
    m.startMatch(); m.countdown = 0; m.tick(DT);
    m.setInput(s.id, sanitizeInput({ seq: 1, fire: true, thrust: true }));
    m.tick(DT);
    assert.equal(s.classSpeed, LASER_SPECIALIZATIONS[variant].speed * slow);
    assert.equal(m.classOf(s).specialization, variant);
  }
  assert.equal(shipClassFor('francotiradora', 'tdm', true, undefined, undefined, 'invalid').specialization, 'precision');
  assert.equal(shipClassFor('francotiradora', 'ffa', true, undefined, undefined, 'rafaga').id, 'caza');
});

test('Soporte: curación, rescate, empuje, alcance y recarga por variante', () => {
  for (const [choice, variant, heal, push, radius, cooldown] of [
    [undefined, 'sanadora', 35, 520, 260, 10],
    ['repulsora', 'repulsora', 20, 660, 320, 12],
  ]) {
    const m = new Match({ rng: mulberry32(4), seed: 4, mode: 'tdm', tactical: true });
    const s = m.addPlayer('s', { name: 'S', team: 'cyan', shipClass: 'soporte', supportSpecialization: choice });
    const a = m.addPlayer('a', { name: 'A', team: 'cyan', shipClass: 'caza' });
    const d = m.addPlayer('d', { name: 'D', team: 'cyan', shipClass: 'caza' });
    const e = m.addPlayer('e', { name: 'E', team: 'coral', shipClass: 'caza' });
    const far = m.addPlayer('f', { name: 'F', team: 'coral', shipClass: 'caza' });
    m.startMatch(); m.countdown = 0; m.tick(DT);
    m.asteroids = []; m.covers = []; m.pickups = []; m.pads = []; m.respawnTimer = -1e6;
    for (const p of [s, a, d, e, far]) p.protectUntil = 0;
    place(s, 600, 600); place(a, 700, 600); place(d, 600, 700); place(e, 400, 600);
    place(far, 300, 600); // solo Repulsora lo alcanza
    s.hp = 40; a.hp = 40;
    m.damagePlayer(d, d.hp, e.id);
    assert.equal(d.downed, true);

    m.setInput(s.id, sanitizeInput({ seq: 1, smoke: true }));
    m.tick(DT);
    assert.equal(s.supportSpecialization, variant);
    assert.equal(s.hp, 40 + heal / 2, 'media curación al casco propio');
    assert.equal(a.hp, 40 + heal, 'aliado curado');
    assert.equal(d.downed, false, 'derribado levantado');
    assert.equal(d.alive, true);
    // Ambas velocidades quedan por debajo del tope en estas posiciones.
    const impulse = dist => push * (1 - 0.5 * dist / radius) * Math.exp(-SHIP.damping * DT);
    assert.ok(Math.abs(e.vx + impulse(200)) < 1e-8, 'empuje radial');
    assert.ok(Math.abs(far.vx + (radius >= 300 ? impulse(300) : 0)) < 1e-8, 'alcance');
    assert.equal(e.hp, 100, 'sin daño a rivales');
    assert.equal(far.hp, 100, 'sin daño a rivales');
    assert.equal(s.abilityCd, cooldown);
    assert.equal(m.drainEvents().find(ev => ev.k === 'pulse')?.r, radius, 'radio publicado');
    assert.equal(m.supportPulse(s), false, 'no se repite en la espera');
  }
  assert.equal(shipClassFor('soporte', 'koth', true, undefined, undefined, undefined, 'invalid').specialization, 'sanadora');
  assert.equal(shipClassFor('soporte', 'ffa', true, undefined, undefined, undefined, 'repulsora').id, 'caza');
});

test('Soporte: cada pulso levanta a un solo aliado, el más cercano con línea libre', () => {
  for (const supportSpecialization of ['sanadora', 'repulsora']) {
    const m = new Match({ rng: mulberry32(4), seed: 4, mode: 'tdm', tactical: true });
    const support = m.addPlayer('s', { name: 'Soporte', team: 'cyan', shipClass: 'soporte', supportSpecialization });
    const far = m.addPlayer('f', { name: 'Lejano', team: 'cyan' });
    const blocked = m.addPlayer('b', { name: 'Tras la pared', team: 'cyan' });
    const near = m.addPlayer('n', { name: 'Cercano', team: 'cyan' });
    m.startMatch(); m.countdown = 0; m.tick(DT);
    place(support, 600, 600);
    place(far, 600, 810);
    place(blocked, 680, 600);
    place(near, 600, 720);
    m.covers = [{ id: 91, kind: 'wall', x: 640, y: 600, w: 18, h: 80, r: 41, hp: 320, maxHp: 320 }];
    for (const ally of [far, blocked, near]) m.enterDowned(ally, null);
    m.drainEvents();

    assert.equal(m.supportPulse(support), true);
    const revived = m.drainEvents().filter(e => e.k === 'revived');
    assert.deepEqual(revived.map(e => e.id), [near.id]);
    assert.equal(near.alive, true);
    assert.equal(near.hp, 45, 'el pulso no suma curación al recién rescatado');
    assert.equal(blocked.downed, true, 'una pared impide el rescate');
    assert.equal(far.downed, true, 'queda derribado aunque esté dentro del radio');

    // El pulso sigue funcionando si no encuentra a nadie a quien rescatar.
    support.abilityCd = 0;
    place(far, 1100, 810);
    assert.equal(m.supportPulse(support), true);
    assert.equal(m.drainEvents().some(e => e.k === 'revived'), false);
    assert.equal(blocked.downed, true);
  }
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

test('Cañón Carga rápida: espera a soltar y la bola se detiene en la primera nave', () => {
  const m = new Match({ rng: mulberry32(11), seed: 11, mode: 'tdm', tactical: true });
  const c = m.addPlayer('c', { name: 'C', team: 'cyan', shipClass: 'canon', cannonSpecialization: 'carga_rapida' });
  const t = m.addPlayer('t', { name: 'T', team: 'coral', shipClass: 'caza' });
  const u = m.addPlayer('u', { name: 'U', team: 'coral', shipClass: 'caza' });
  m.startMatch(); m.countdown = 0; m.tick(DT);
  m.asteroids = []; m.covers = []; m.pickups = []; m.pads = []; m.respawnTimer = -1e6;
  c.assist = false;
  for (const p of [c, t, u]) p.protectUntil = 0;
  place(c, 300, 600); place(t, 800, 300); place(u, 800, 900);
  m.drainEvents();

  const fire = (seq, held) => m.setInput(c.id, sanitizeInput({ seq, fire: held }));
  const step = n => { for (let i = 0; i < n; i++) m.tick(DT); };
  const charge = () => m.snapshot().tac.ps.find(row => row[0] === c.id)[15];
  const shots = () => m.drainEvents().filter(e => e.k === 'shoot' && e.id === c.id);
  fire(1, true);
  step(1);
  assert.deepEqual(shots().map(e => e.w ?? 'auto'), ['auto'], 'bala normal al pulsar');
  step(20); // 0,33 s: ya está lista la bola mediana
  fire(2, false);
  step(1);
  assert.deepEqual(shots().map(e => e.w), ['buster1']);
  assert.equal(m.bullets.find(b => b.kind === 'buster1').damage, 38);

  step(70);
  place(t, 800, 300); place(u, 800, 900);
  fire(3, true);
  step(51); // 50 ticks de carga, menos de 0,85 s
  assert.ok(charge() < 1);
  step(2);
  assert.equal(charge(), 1);
  step(24);
  assert.equal(shots().some(e => e.w === 'buster2'), false, 'la carga máxima espera a que sueltes');

  place(t, 550, 600); place(u, 750, 600);
  fire(4, false);
  step(1);
  assert.deepEqual(shots().map(e => e.w), ['buster2']);
  step(35);
  assert.equal(t.hp, 34);
  assert.equal(u.hp, 100, 'la bola no atraviesa a la primera nave');

  assert.equal(shipClassFor('canon', 'tdm', true, undefined, undefined, undefined, undefined, 'invalid').specialization, 'perforante');
  assert.equal(shipClassFor('canon', 'ffa', true, undefined, undefined, undefined, undefined, 'carga_rapida').id, 'caza');
});

test('Caza: impulso y capacidad de humo respetan variante, modo y reaparición', () => {
  for (const [mode, choice, effective, boost, capacity] of [
    ['tdm', undefined, 'equilibrada', 5, 2],
    ['koth', 'vanguardia', 'vanguardia', 3.5, 1],
    ['ffa', 'vanguardia', undefined, 5, 2],
  ]) {
    const m = new Match({ mode, tactical: true, rng: mulberry32(7) });
    const p = m.addPlayer('p', { name: 'P', team: 'cyan', shipClass: 'caza', fighterSpecialization: choice });
    m.startMatch(); m.countdown = 0; m.tick(DT);
    m.asteroids = []; m.covers = []; m.pads = [];
    assert.equal(m.classOf(p).specialization, effective);
    assert.equal(p.hp, 100);
    assert.equal(p.smokeAmmo, capacity);

    m.setInput(p.id, sanitizeInput({ seq: 1, boost: true, smoke: true }));
    m.stepPlayers(DT);
    assert.equal(p.boostCd, boost);
    assert.ok(p.boostTimer > 0);
    if (mode === 'ffa') continue;
    assert.equal(p.smokeAmmo, capacity - 1);
    assert.equal(smokeRail(p, m.classOf(p).smokeCapacity).text, `${capacity - 1}/${capacity}`);

    const smokePad = { type: 'smoke', x: p.x, y: p.y, cd: 0 };
    assert.equal(m.grantPad(p, smokePad, PAD.smoke), true);
    assert.equal(p.smokeAmmo, capacity, 'el pad solo repone hasta el tope');
    assert.equal(m.padHasRoom(p, 'smoke'), false);

    m.finalDeath(p, null);
    m.time = p.respawnAt + DT;
    assert.equal(m.requestRespawn(p.id), true);
    assert.equal(p.smokeAmmo, capacity, 'capacidad al reaparecer');
    assert.equal(p.boostCd, 0, 'impulso listo tras reaparecer');
  }
  assert.equal(shipClassFor('caza', 'tdm', true, undefined, undefined, undefined, undefined, undefined, 'invalid').specialization, 'equilibrada');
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
