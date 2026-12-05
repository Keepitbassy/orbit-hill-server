import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../../server/match.js';
import { BOT_SKILLS, sanitizeBotSkill } from '../../shared/constants.js';

function duel({ mode = 'ffa', offset = 0.1, dist = 400, assist = true } = {}) {
  const m = new Match({ mode, seed: 3, tactical: true });
  m.botsOn = false;
  const a = m.addPlayer('a', { name: 'A', team: mode === 'ffa' ? 'f0' : 'cyan', slot: 1 });
  const b = m.addPlayer('b', { name: 'B', team: mode === 'ffa' ? 'f1' : 'coral', slot: 2 });
  m.startMatch();
  while (m.phase !== 'playing') m.tick(1 / 60);
  m.time += 10; // sin protección de reaparición
  Object.assign(a, { x: 1000, y: 1000, vx: 0, vy: 0, angle: 0, fireCd: 0, assist });
  Object.assign(b, { x: 1000 + Math.cos(offset) * dist, y: 1000 + Math.sin(offset) * dist, vx: 0, vy: 0, protectUntil: 0 });
  return { m, a, b };
}
const shotAngle = (m, a) => {
  m.bullets = [];
  m.firePlayer(a);
  const bullet = m.bullets.find((x) => x.owner === a.id);
  return Math.atan2(bullet.vy, bullet.vx);
};

test('asistencia: dentro del cono el tiro se corrige hacia el enemigo', () => {
  const { m, a } = duel({ offset: 0.1 });
  const ang = shotAngle(m, a);
  assert.ok(ang > 0.07 && ang < 0.1, `tiro corregido ~80%: ${ang}`);
  assert.equal(a.angle, 0, 'el morro no se mueve: solo el disparo');
});

test('asistencia: fuera del cono, apagada o contra aliados no hace nada', () => {
  let s = duel({ offset: 0.3 });
  assert.equal(Math.round(shotAngle(s.m, s.a) * 1000), 0, 'fuera del cono');
  s = duel({ offset: 0.1, assist: false });
  assert.equal(Math.round(shotAngle(s.m, s.a) * 1000), 0, 'apagada');
  s = duel({ offset: 0.1, dist: 1100 });
  assert.equal(Math.round(shotAngle(s.m, s.a) * 1000), 0, 'demasiado lejos');
  s = duel({ offset: 0.1 });
  s.b.protectUntil = s.m.time + 2;
  assert.equal(Math.round(shotAngle(s.m, s.a) * 1000), 0, 'enemigo protegido');
});

test('asistencia: anticipa a un enemigo en movimiento', () => {
  const { m, a, b } = duel({ offset: 0, dist: 500 });
  b.vy = 100; // cruza hacia abajo (adelanto ~0.13 rad, dentro del cono)
  const ang = shotAngle(m, a);
  assert.ok(ang > 0.05, `apunta delante del blanco: ${ang}`);
});

test('dificultad de bots: Fácil por defecto, valores saneados y Fácil acierta menos', () => {
  assert.equal(new Match({ mode: 'ffa', seed: 1 }).botSkill, 'easy');
  assert.equal(sanitizeBotSkill('imposible'), 'easy');
  assert.equal(sanitizeBotSkill('hard'), 'hard');
  const e = BOT_SKILLS.easy, n = BOT_SKILLS.normal, h = BOT_SKILLS.hard;
  assert.ok(e.react[0] > n.react[0] && n.react[0] >= h.react[0]);
  assert.ok(e.lead < n.lead && e.fire < n.fire && e.range < n.range && e.spread > n.spread);

  // Mismo duelo de bots, distinta dificultad: con Fácil caen menos naves.
  const kills = (level) => {
    let total = 0;
    for (const seed of [11, 12, 13]) {
      const m = new Match({ mode: 'ffa', seed });
      m.botSkill = level;
      m.addPlayer('h', { name: 'H', team: 'f0', slot: 1 });
      m.fillWithBots();
      m.startMatch();
      while (m.phase !== 'playing') m.tick(1 / 60);
      const human = m.getPlayer('h');
      for (let i = 0; i < 60 * 60; i++) {
        human.input = { seq: i, rot: 0, thrust: false, brake: false, fire: false, boost: false };
        m.tick(1 / 60);
      }
      total += m.list().filter((p) => p.bot).reduce((s, p) => s + (p.kills ?? 0), 0);
    }
    return total;
  };
  const easy = kills('easy');
  const normal = kills('normal');
  assert.ok(easy < normal * 0.75, `Fácil (${easy}) claramente por debajo de Normal (${normal})`);
});

test('asistencia: moviéndote rápido no corrige hacia el lado equivocado', () => {
  // Blanco quieto delante y tirador volando de lado: la bala solo hereda una
  // fracción de su velocidad (BULLET.inherited). Antes se restaba la velocidad
  // completa: el error calculado salía del cono y no ayudaba (o exageraba).
  const { m, a, b } = duel({ offset: 0, dist: 500 });
  a.vy = 400;
  b.vx = 0; b.vy = 0;
  const aim = m.assistedAngle(a);
  assert.ok(aim !== null && aim < -0.08 && aim > -0.14, `corrige contra la deriva: ${aim}`);
  // La bala de verdad (velocidad propia + herencia) pasa por el blanco.
  const vx = Math.cos(aim) * 1000 + a.vx * 0.35;
  const vy = Math.sin(aim) * 1000 + a.vy * 0.35;
  const t = (b.x - a.x) / vx;
  assert.ok(Math.abs(a.y + vy * t - b.y) < 13 + 3.5, `impacta (radio nave + bala) (desvío ${(a.y + vy * t - b.y).toFixed(1)} px)`);
});

test('asistencia: apuntando con mira, con lanzagranadas o con power-ups especiales no actúa', () => {
  let s = duel({ mode: 'tdm', offset: 0.1 });
  s.a.aiming = true;
  assert.equal(s.m.assistedAngle(s.a), null, 'con mira manda la mira');
  s = duel({ mode: 'tdm', offset: 0.1 });
  s.a.weapon = 'boomer';
  assert.equal(s.m.assistedAngle(s.a), null, 'lanzagranadas');
  s = duel({ offset: 0.1 });
  s.a.buffs = { ...(s.a.buffs ?? {}), homing: 5 };
  assert.equal(s.m.assistedAngle(s.a), null, 'buscadoras');
  s = duel({ offset: 0.1 });
  assert.ok(s.m.assistedAngle(s.a) > 0.07, 'bala normal: sí');
});
