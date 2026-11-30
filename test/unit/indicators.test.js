// Tests del indicador de reaparición (1P, 2P … / 1P · TÚ).
// Comportamiento real: numeración estable por plaza humana, sin numerar bots,
// activo al reaparecer y derivado del estado (no de un evento puntual).

import test from 'node:test';
import assert from 'node:assert/strict';

import { SpawnBadges, SPAWN_BADGE_MS } from '../../shared/indicators.js';
import { humanBadgeLabel, freeHumanSlot } from '../../shared/rules.js';
import { MAX_HUMANS_PER_ROOM } from '../../shared/constants.js';

test('la etiqueta de plaza siempre lleva el número y TÚ en la nave propia', () => {
  assert.equal(humanBadgeLabel(1, false), '1P');
  assert.equal(humanBadgeLabel(8, false), '8P');
  assert.equal(humanBadgeLabel(2, true), '2P · TÚ');
  assert.equal(humanBadgeLabel(null, true), null, 'sin plaza no hay etiqueta');
  assert.equal(humanBadgeLabel(0, false), null);
});

test('freeHumanSlot reutiliza huecos y respeta el cupo de la sala', () => {
  assert.equal(freeHumanSlot([]), 1);
  assert.equal(freeHumanSlot([1]), 2);
  assert.equal(freeHumanSlot([1, 3]), 2, 'rellena el primer hueco libre');
  assert.equal(freeHumanSlot([2, 1, 4, 3]), 5);
  const full = Array.from({ length: MAX_HUMANS_PER_ROOM }, (_, i) => i + 1);
  assert.equal(freeHumanSlot(full), null, 'sin plazas cuando la sala está llena');
  assert.equal(freeHumanSlot([null, undefined]), 1, 'ignora valores vacíos');
});

const human = (id, slot, over = {}) => ({ id, alive: true, protected: 2.5, slot, bot: false, ...over });

test('la insignia aparece al reaparecer y dura ~3 s', () => {
  const badges = new SpawnBadges();
  const t0 = 1000;
  badges.update([human('p1', 1)], t0);

  assert.equal(badges.label('p1', 'p1', 1), '1P · TÚ');
  assert.equal(badges.label('p1', 'p2', 1), '1P');
  assert.ok(badges.active('p1', t0 + 2900), 'sigue activa antes de los 3 s');
  assert.ok(!badges.active('p1', t0 + SPAWN_BADGE_MS + 1), 'se apaga pasados los 3 s');
  assert.equal(badges.progress('p1', t0), 0, 'empieza en progreso 0');
});

test('no hace falta un evento: el estado del snapshot basta para la insignia', () => {
  // Simula que el cliente se perdió el evento 'respawn' por completo: el
  // rastreador solo ve snapshots y aun así enciende la insignia.
  const badges = new SpawnBadges();
  const snapshot = [{ id: 'p3', alive: true, protected: 2.4, slot: 3, bot: false }];
  badges.update(snapshot, 500);
  assert.ok(badges.active('p3', 600), 'la insignia se enciende solo con el snapshot');
});

test('la protección continua no reinicia el contador (un solo flanco)', () => {
  const badges = new SpawnBadges();
  badges.update([human('p1', 1)], 0);
  // Varios snapshots mientras sigue protegida: la marca no se refresca.
  badges.update([human('p1', 1)], 500);
  badges.update([human('p1', 1)], 1500);
  assert.ok(badges.active('p1', 2900), 'sigue contando desde el primer snapshot');
  assert.ok(!badges.active('p1', 3100), 'no se alarga por snapshots repetidos');
});

test('un segundo respawn vuelve a encender la insignia', () => {
  const badges = new SpawnBadges();
  badges.update([human('p1', 1)], 0);
  assert.ok(!badges.active('p1', 5000), 'la primera insignia ya expiró');
  // Muere: sin vida ni protección.
  badges.update([{ id: 'p1', alive: false, protected: 0, slot: 1, bot: false }], 5000);
  assert.ok(!badges.active('p1', 5000));
  // Reaparece: nuevo flanco.
  badges.update([human('p1', 1)], 6000);
  assert.ok(badges.active('p1', 6100), 'el respawn enciende otra vez la insignia');
});

test('los bots y las naves sin plaza no se numeran', () => {
  const badges = new SpawnBadges();
  badges.update([
    { id: 'b1', alive: true, protected: 2.5, slot: null, bot: true },
    { id: 'p1', alive: true, protected: 2.5, slot: 1, bot: false },
  ], 0);
  assert.ok(!badges.active('b1', 0), 'un bot nunca recibe insignia');
  assert.equal(badges.label('b1', 'b1', null), null);
  assert.ok(badges.active('p1', 0));
});

test('al morir se apaga la insignia y al entrar tarde se enciende', () => {
  const badges = new SpawnBadges();
  badges.update([human('p1', 1)], 0);
  badges.update([{ id: 'p1', alive: false, protected: 0, slot: 1, bot: false }], 100);
  assert.ok(!badges.active('p1', 150), 'sin vida no hay insignia');

  // Entrada tardía: aparece un jugador nuevo ya en partida, protegido.
  badges.update([
    { id: 'p1', alive: false, protected: 0, slot: 1, bot: false },
    human('p9', 2),
  ], 200);
  assert.ok(badges.active('p9', 250), 'el recién llegado también se numera');
  assert.equal(badges.label('p9', 'p1', 2), '2P');
});

test('la cuenta atrás completa no consume la insignia: 3 s al empezar a jugar', () => {
  // Caso real: durante la cuenta atrás la protección se mantiene activa, así
  // que sin rearme por fase la insignia expiraría justo al pasar a 'playing'.
  const badges = new SpawnBadges();
  const players = [human('p1', 1)];
  badges.update(players, 0, 'countdown');
  badges.update(players, 1000, 'countdown');
  badges.update(players, 2000, 'countdown');

  // Transición a playing: el flanco se rearma y la marca arranca aquí.
  badges.update(players, 3000, 'playing');
  assert.ok(badges.active('p1', 3000), 'la insignia aparece al empezar a jugar');
  assert.equal(badges.progress('p1', 3000), 0, 'el contador arranca en la transición');
  assert.ok(badges.active('p1', 5900), 'sigue visible ~3 s ya en juego');
  assert.ok(!badges.active('p1', 6100), 'se apaga pasados los 3 s de juego');

  // Los snapshots de la misma fase no reinician el contador.
  badges.update(players, 4000, 'playing');
  assert.ok(badges.progress('p1', 4000) > 0, 'no se rearma dentro de la misma fase');
});

test('el rearme por fase no rompe el respawn ni la entrada tardía', () => {
  const badges = new SpawnBadges();
  const alive = [human('p1', 1)];
  badges.update(alive, 0, 'playing');
  badges.update(alive, 4000, 'playing');
  assert.ok(!badges.active('p1', 4000), 'la primera insignia ya expiró');

  // Muere y reaparece en partida: nuevo flanco sin cambiar de fase.
  badges.update([{ id: 'p1', alive: false, protected: 0, slot: 1, bot: false }], 4100, 'playing');
  badges.update(alive, 4200, 'playing');
  assert.ok(badges.active('p1', 4300), 'el respawn normal vuelve a mostrar la insignia');

  // Entrada tardía: otro jugador aparece protegido en la misma fase.
  badges.update([...alive, human('p9', 2)], 4400, 'playing');
  assert.ok(badges.active('p9', 4500), 'la entrada tardía también se numera');
  assert.equal(badges.label('p9', 'p1', 2), '2P');
});

test('clear() limpia insignias y estado (cambio de pantalla / modo)', () => {
  const badges = new SpawnBadges();
  badges.update([human('p1', 1)], 0);
  badges.clear();
  assert.ok(!badges.active('p1', 0));
  badges.update([human('p1', 1)], 10);
  assert.ok(badges.active('p1', 10), 'tras clear vuelve a detectar el flanco');
});

test('Knockout: la gracia tras un impacto (protección estando viva) no enciende el faro', () => {
  const badges = new SpawnBadges();
  badges.update([human('p1', 1)], 0, 'playing');
  badges.update([human('p1', 1, { protected: 0 })], 4000, 'playing');
  assert.ok(!badges.active('p1', 4000), 'la primera insignia ya expiró');
  // Recibe un impacto: sigue viva y gana protección de gracia.
  badges.update([human('p1', 1, { protected: 0.8 })], 4100, 'playing');
  assert.ok(!badges.active('p1', 4200), 'un impacto no es una reaparición');
});

test('una nave humana quieta vuelve a mostrar su ubicación', () => {
  const badges = new SpawnBadges();
  const at = (x, y, t) => badges.update([human('p1', 1, { protected: 0, x, y })], t, 'playing');
  at(100, 100, 0);           // aparece: insignia normal (primera vez que se ve)
  for (let t = 100; t <= 3500; t += 100) at(100 + t * 0.2, 100, t); // se mueve
  assert.ok(!badges.active('p1', 3500), 'moviéndose no hay faro extra');
  for (let t = 3600; t <= 5600; t += 100) at(800, 100, t);           // se detiene
  assert.ok(!badges.active('p1', 5600), 'aún no pasa el tiempo de inactividad');
  for (let t = 5700; t <= 6000; t += 100) at(800, 100, t);
  assert.ok(badges.active('p1', 6000), 'quieta ~2 s → faro de ubicación');
  const bot = new SpawnBadges();
  for (let t = 0; t <= 9000; t += 100) bot.update([{ id: 'b1', alive: true, protected: 0, slot: null, bot: true, x: 5, y: 5 }], t, 'playing');
  assert.ok(!bot.active('b1', 9000), 'los bots nunca');
});
