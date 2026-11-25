// Tests unitarios de física compartida (la misma que corre el servidor).
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  wrap,
  wrapDelta,
  angleDelta,
  torusDistance,
  torusHit,
  torusDelta,
  clamp,
  stepShip,
  spawnBullet,
  stepBullet,
} from '../../shared/physics.js';
import { WORLD, SHIP, BULLET } from '../../shared/constants.js';

test('wrap mantiene coordenadas dentro de la arena', () => {
  assert.equal(wrap(5, 100), 5);
  assert.equal(wrap(-5, 100), 95);
  assert.equal(wrap(105, 100), 5);
  assert.equal(wrap(-250, 100), 50);
});

test('wrapDelta devuelve el camino más corto en el toro', () => {
  assert.equal(wrapDelta(10, 100), 10);
  assert.equal(wrapDelta(-10, 100), -10);
  assert.equal(wrapDelta(60, 100), -40);
  assert.equal(wrapDelta(-60, 100), 40);
});

test('angleDelta normaliza a (-PI, PI]', () => {
  assert.ok(Math.abs(angleDelta(0, 0.5) - 0.5) < 1e-9);
  assert.ok(Math.abs(angleDelta(3.1, -3.1) - (Math.PI * 2 - 6.2)) < 1e-9);
  const d = angleDelta(0, Math.PI * 1.5);
  assert.ok(d >= -Math.PI && d <= Math.PI, `fuera de rango: ${d}`);
});

test('la distancia en el toro cruza los bordes', () => {
  const d = torusDistance(10, 10, WORLD.w - 10, 10, WORLD);
  assert.ok(Math.abs(d - 20) < 1e-6, `esperaba 20, obtuve ${d}`);
  assert.ok(torusHit(5, 5, 10, WORLD.w - 5, 5, 10, WORLD));
  const { dx } = torusDelta(5, 5, WORLD.w - 5, 5, WORLD);
  assert.ok(Math.abs(dx + 10) < 1e-6, 'el atajo debe ser negativo y corto');
});

test('clamp acota valores', () => {
  assert.equal(clamp(5, 0, 3), 3);
  assert.equal(clamp(-5, 0, 3), 0);
  assert.equal(clamp(2, 0, 3), 2);
});

test('stepShip acelera en la dirección apuntada por la nave', () => {
  const ship = { x: 100, y: 100, vx: 0, vy: 0, angle: 0 };
  stepShip(ship, { rot: 0, thrust: true }, 1 / 60, WORLD);
  assert.ok(ship.vx > 0, 'debe ganar velocidad en X');
  assert.ok(Math.abs(ship.vy) < 1e-6, 'no debe moverse en Y');
  assert.ok(ship.x > 100, 'debe avanzar');
});

test('stepShip sin empuje solo frena por fricción', () => {
  const ship = { x: 0, y: 0, vx: 300, vy: 0, angle: 0 };
  const before = Math.hypot(ship.vx, ship.vy);
  for (let i = 0; i < 60; i++) stepShip(ship, { rot: 0 }, 1 / 60, WORLD);
  const after = Math.hypot(ship.vx, ship.vy);
  assert.ok(after < before, 'la fricción debe reducir la velocidad');
  assert.ok(after > 0, 'no debe detenerse de golpe');
});

test('stepShip respeta la velocidad máxima', () => {
  const ship = { x: 0, y: 0, vx: 0, vy: 0, angle: 0 };
  for (let i = 0; i < 600; i++) stepShip(ship, { rot: 0, thrust: true }, 1 / 60, WORLD);
  const speed = Math.hypot(ship.vx, ship.vy);
  assert.ok(speed <= SHIP.maxSpeed + 1e-6, `velocidad ${speed} > máximo ${SHIP.maxSpeed}`);
});

test('stepShip con boost supera el máximo normal pero respeta el de boost', () => {
  const ship = { x: 0, y: 0, vx: 0, vy: 0, angle: 0, boostTimer: 1.5 };
  for (let i = 0; i < 80; i++) stepShip(ship, { rot: 0, thrust: true, boost: true }, 1 / 60, WORLD);
  const speed = Math.hypot(ship.vx, ship.vy);
  assert.ok(speed > SHIP.maxSpeed, 'el boost debe superar el tope normal');
  assert.ok(speed <= SHIP.boostMaxSpeed + 1e-6, 'no debe pasar el tope de boost');
  assert.ok(ship.boostTimer > 0, 'el boost sigue activo durante 1.5 s');
});

test('stepShip rota y envuelve el ángulo', () => {
  const ship = { x: 0, y: 0, vx: 0, vy: 0, angle: Math.PI - 0.01 };
  for (let i = 0; i < 60; i++) stepShip(ship, { rot: 1 }, 1 / 60, WORLD);
  assert.ok(ship.angle <= Math.PI && ship.angle > -Math.PI);
});

test('el freno reduce la velocidad más rápido que solo la fricción', () => {
  const a = { x: 0, y: 0, vx: 400, vy: 0, angle: 0 };
  const b = { x: 0, y: 0, vx: 400, vy: 0, angle: 0 };
  for (let i = 0; i < 30; i++) {
    stepShip(a, { rot: 0 }, 1 / 60, WORLD);
    stepShip(b, { rot: 0, brake: true }, 1 / 60, WORLD);
  }
  assert.ok(Math.hypot(b.vx, b.vy) < Math.hypot(a.vx, a.vy), 'el freno debe ser más efectivo');
});

test('la nave se envuelve en los bordes de la arena', () => {
  const ship = { x: WORLD.w - 2, y: 50, vx: 600, vy: 0, angle: 0 };
  for (let i = 0; i < 30; i++) stepShip(ship, { rot: 0, thrust: true }, 1 / 60, WORLD);
  assert.ok(ship.x >= 0 && ship.x < WORLD.w, `x fuera de rango: ${ship.x}`);
});

test('spawnBullet hereda parte de la velocidad y sale por el morro', () => {
  const ship = { id: 'p1', team: 'cyan', x: 200, y: 200, vx: 100, vy: 0, angle: 0 };
  const b = spawnBullet(ship, 7);
  assert.equal(b.owner, 'p1');
  assert.equal(b.team, 'cyan');
  assert.ok(b.x > ship.x, 'la bala sale por delante');
  assert.ok(b.vx > BULLET.speed, 'suma la velocidad heredada');
  assert.ok(b.vx <= BULLET.speed + 100 * BULLET.inherited + 1e-6);
  assert.equal(b.life, BULLET.life);
});

test('stepBullet avanza, envejece y muere por tiempo', () => {
  const b = { x: WORLD.w - 5, y: 50, vx: 760, vy: 0, life: 0.05 };
  assert.equal(stepBullet(b, 0.02, WORLD), true);
  assert.ok(b.x >= 0 && b.x < 25, `debe envolver al cruzar el borde, x=${b.x}`);
  assert.equal(stepBullet(b, 0.05, WORLD), false);
});
