// Arcade 2.0: sectores, enemigos, jefes, mejoras, combo y cápsulas cooperativas.
import test from 'node:test';
import assert from 'node:assert/strict';

import { Match } from '../../server/match.js';
import { mulberry32 } from '../../shared/physics.js';
import {
  ARCADE2, BOSSES, ENEMY_TYPES, UPGRADES, composeWave, rollUpgrades, unlockedEnemies, upgradeAfter, waveInfo,
} from '../../shared/arcade2.js';
import { POWERUP_TYPES, powerupInfo } from '../../shared/constants.js';

function arcade(players = 1, seed = 5) {
  const m = new Match({ rng: mulberry32(seed), mode: 'arcade' });
  for (let i = 0; i < players; i++) m.addPlayer(`p${i}`, { name: `P${i}`, team: 'cyan' });
  m.startMatch();
  for (let i = 0; i < 400 && m.phase !== 'playing'; i++) m.tick(1 / 30);
  for (const p of m.list()) p.protectUntil = 0;
  return m;
}
const place = (p, x, y) => Object.assign(p, { x, y, vx: 0, vy: 0, alive: true, hp: 100 });

test('estructura: 3 sectores × 5 oleadas con jefe en la quinta', () => {
  assert.equal(ARCADE2.totalWaves, 15);
  assert.deepEqual([5, 10, 15].map((n) => waveInfo(n).boss), ['colossus', 'mothership', 'twins']);
  assert.equal(waveInfo(4).boss, null);
  assert.equal(waveInfo(16).endless, true);
  assert.equal(waveInfo(20).boss, 'colossus', 'el infinito repite el ciclo de jefes');
  assert.ok(upgradeAfter(2) && upgradeAfter(4) && upgradeAfter(5) && !upgradeAfter(1) && !upgradeAfter(3));
});

test('los enemigos se desbloquean por oleadas y escalan con los pilotos', () => {
  assert.deepEqual(unlockedEnemies(1), ['drone']);
  assert.ok(unlockedEnemies(11).length === ENEMY_TYPES.length, 'en el sector 3 aparecen los seis tipos');
  const rng = mulberry32(1);
  const solo = composeWave(6, 1, rng).length;
  const quad = composeWave(6, 4, mulberry32(1)).length;
  assert.ok(quad > solo, 'más pilotos, más enemigos');
});

test('las cápsulas cooperativas existen y hay ficha visual', () => {
  for (const t of ['revive', 'teamshield', 'life']) {
    assert.ok(POWERUP_TYPES.includes(t));
    assert.notEqual(powerupInfo(t).short, '?');
  }
});

test('una oleada no termina mientras queden enemigos en cola o vivos', () => {
  const m = arcade();
  m.asteroids = [];
  for (let i = 0; i < 30 * 6; i++) m.tick(1 / 30);
  assert.equal(m.wave, 1, 'quedan enemigos');
  m.enemies = [];
  m.spawnQueue = [];
  m.asteroids = [];
  for (let i = 0; i < 30 * 4; i++) m.tick(1 / 30);
  assert.equal(m.wave, 2);
});

test('las balas de los pilotos dañan enemigos y suben el combo', () => {
  const m = arcade();
  const p = m.getPlayer('p0');
  const e = m.spawnEnemy('gunship', 600, 600);
  m.damageEnemy(e, 1000, p.id, e);
  assert.ok(!m.enemies.includes(e));
  assert.ok(m.score.cyan >= 40);
  for (let i = 0; i < ARCADE2.comboStep; i++) m.killEnemy(m.spawnEnemy('drone', 100, 100), p.id);
  assert.equal(m.combo.level, 2, 'cinco bajas seguidas → ×2');
});

test('el divisor suelta drones y el escudero protege a sus aliados', () => {
  const m = arcade();
  const s = m.spawnEnemy('splitter', 500, 500);
  m.killEnemy(s, 'p0');
  assert.equal(m.enemies.filter((e) => e.type === 'drone').length, 3);
  const c = m.spawnEnemy('carrier', 800, 800);
  const g = m.spawnEnemy('gunship', 860, 800);
  m.applyCarrierAura(c);
  assert.equal(g.shielded, true);
  assert.equal(m.damageEnemy(g, 50, 'p0', g), false, 'protegido no recibe daño');
});

test('los disparos y minas enemigas dañan a los pilotos; el escudo los bloquea', () => {
  const m = arcade();
  const p = m.getPlayer('p0');
  place(p, 400, 400);
  m.addEnemyShot(395, 400, 0, 0, 12);
  m.stepEnemyShots(1 / 30);
  assert.equal(p.hp, 88);
  p.buffs.shield = 3;
  m.addEnemyShot(395, 400, 0, 0, 12);
  m.stepEnemyShots(1 / 30);
  assert.equal(p.hp, 88);
});

test('Coloso: el casco es inmune y cae al romper los tres puntos débiles', () => {
  const m = arcade();
  m.enemies = [];
  m.spawnBoss('colossus');
  const body = m.enemies.find((e) => e.type === 'colossus');
  assert.equal(m.damageEnemy(body, 9999, 'p0', body), false);
  const lives = m.lives;
  for (const w of m.enemies.filter((e) => e.type === 'weak')) m.damageEnemy(w, 99999, 'p0', w);
  assert.equal(m.boss, null, 'jefe derrotado');
  assert.equal(m.lives, lives + ARCADE2.bossLifeBonus);
  assert.ok(m.pickups.filter((p) => p.golden).length >= 3, 'suelta cápsulas doradas');
});

test('Nodriza: las torretas reducen el daño y la fase 3 activa el láser', () => {
  const m = arcade();
  m.enemies = [];
  m.spawnBoss('mothership');
  const body = m.enemies.find((e) => e.type === 'mothership');
  const before = body.hp;
  m.damageEnemy(body, 100, 'p0', body);
  assert.equal(before - body.hp, 50, 'con torretas, mitad de daño');
  body.hp = body.maxHp * 0.25;
  m.stepBoss(1 / 30);
  assert.equal(m.boss.phase, 3);
  assert.ok(m.boss.laser, 'láser en carga');
});

test('Núcleo Gemelo: hay que rematar ambos núcleos a tiempo o revive', () => {
  const m = arcade();
  m.enemies = [];
  m.spawnBoss('twins');
  const [a, b] = m.enemies.filter((e) => e.type === 'twin');
  m.damageEnemy(a, 99999, 'p0', a);
  assert.equal(a.down, true);
  for (let t = 0; t < BOSSES.twins.linkWindow + 0.1; t += 1 / 30) m.stepBoss(1 / 30);
  assert.equal(a.down, false, 'revivió');
  assert.ok(a.hp > 0 && a.hp < a.maxHp);
  m.damageEnemy(a, 99999, 'p0', a);
  m.damageEnemy(b, 99999, 'p0', b);
  assert.equal(m.boss, null, 'ambos a tiempo → derrotado');
});

test('mejoras: ofertas de 3, elección válida y efectos reales', () => {
  const offer = rollUpgrades({}, mulberry32(3));
  assert.equal(offer.length, 3);
  assert.equal(new Set(offer).size, 3);
  const m = arcade();
  const p = m.getPlayer('p0');
  p.upgradeOffer = ['armor', 'dmg', 'speed'];
  assert.equal(m.chooseUpgrade(p, 7), false, 'índice fuera de rango');
  assert.equal(m.chooseUpgrade(p, 0), true);
  assert.equal(p.upgrades.armor, 1);
  place(p, 300, 300);
  m.damagePlayer(p, 20, null, p);
  assert.equal(p.hp, 83, 'blindaje −15 %');
  assert.equal(UPGRADES.armor.max, 3);
});

test('la pausa de mejora llega tras la oleada 2 y se resuelve sola', () => {
  const m = arcade(2);
  const clear = () => { m.asteroids = []; m.enemies = []; m.spawnQueue = []; };
  clear();
  for (let i = 0; i < 30 * 4; i++) m.tick(1 / 30);
  assert.equal(m.wave, 2);
  clear();
  for (let i = 0; i < 30 * 4; i++) m.tick(1 / 30);
  assert.equal(m.arcadePhase, 'intermission');
  assert.ok(m.list().every((p) => p.upgradeOffer?.length === 3));
  for (let i = 0; i < 30 * (ARCADE2.intermission + 1); i++) m.tick(1 / 30);
  assert.equal(m.wave, 3);
  assert.ok(m.list().every((p) => Object.values(p.upgrades).reduce((a, b) => a + b, 0) === 1), 'elección automática al agotar el tiempo');
});

test('cápsulas cooperativas: rescate, escudo de equipo y reaparición extra', () => {
  const m = arcade(3);
  const [a, b, c] = m.list();
  b.alive = false;
  b.respawnAt = m.time + 999;
  m.applyPickup(a, { type: 'revive', x: a.x, y: a.y });
  assert.equal(b.alive, true);
  m.applyPickup(a, { type: 'teamshield', x: a.x, y: a.y });
  assert.ok(c.buffs.shield > 0);
  const lives = m.lives;
  m.applyPickup(a, { type: 'life', x: a.x, y: a.y });
  assert.equal(m.lives, lives + 1);
});

test('las armas de Caos no dañan a compañeros en Arcade', () => {
  const m = arcade(2);
  const [a, b] = m.list();
  place(a, 300, 300); place(b, 340, 300);
  m.openVortex({ x: 330, y: 300, owner: a.id, team: a.team });
  for (let t = 0; t < 3; t += 1 / 30) m.stepVortices(1 / 30);
  assert.equal(b.hp, 100);
  m.gravityBurst({ x: 340, y: 300, owner: a.id });
  assert.equal(b.buffs.inverted, 0);
});

test('infinito: con la opción activa se sigue tras el jefe final', () => {
  const m = arcade();
  m.arcadeEndless = true;
  m.wave = ARCADE2.totalWaves;
  m.asteroids = []; m.enemies = []; m.spawnQueue = []; m.boss = null;
  for (let i = 0; i < 30 * 4; i++) m.tick(1 / 30);
  assert.equal(m.arcadeCleared, true);
  assert.notEqual(m.phase, 'ended');
  for (let i = 0; i < 30 * (ARCADE2.intermission + 1); i++) m.tick(1 / 30);
  assert.equal(m.wave, ARCADE2.totalWaves + 1);
  const snap = m.snapshot();
  assert.equal(snap.ar.cl, 1);
});
