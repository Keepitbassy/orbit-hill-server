// Orbit Hill — Arcade 2.0: enemigos, jefes, oleadas por sectores, mejoras y
// combo. Son métodos que se añaden a Match (Object.assign sobre su prototipo),
// así match.js solo necesita unos pocos ganchos. El servidor es la autoridad:
// el cliente solo dibuja lo que publica `arcadeSnapshot()`.

import { ASTEROID_SIZES, ARCADE, BULLET, CHAOS, POWERUP, SHIP, pickChaosPowerup } from '../shared/constants.js';
import { angleDelta, torusDelta, torusDistance, wrap } from '../shared/physics.js';
import {
  ARCADE2, ARCADE_EXCLUDED, ARCADE_ROCKS, BOSSES, ENEMIES, UPGRADES, comboLevel, composeWave,
  rollUpgrades, upgradeAfter, waveInfo,
} from '../shared/arcade2.js';

const TAU = Math.PI * 2;
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
const COOP_TYPES = ['revive', 'teamshield', 'life'];

/** Distancia de un punto a un segmento (en el plano, sin toro: tramos cortos). */
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

export const arcadeMethods = {
  // ─────────────────────────────────────────────────────────── estado
  resetArcade2() {
    this.enemies = [];
    this.enemyShots = [];
    this.enemyMines = [];
    this.spawnQueue = [];
    this.spawnTimer = 0;
    this.boss = null;
    this.arcadePhase = 'wave';
    this.intermission = 0;
    this.intermissionAt = 0;
    this.combo = { chain: 0, timer: 0 };
    this.arcadeCleared = false;
    this.ids.enemy = this.ids.enemy ?? 0;
    for (const p of this.list()) { p.upgrades = {}; p.upgradeOffer = null; }
  },

  get fullArsenal() {
    return this.mode === 'chaos' || this.mode === 'arcade' || this.chaosOn;
  },

  upgradeLevel(p, type) {
    return p?.upgrades?.[type] ?? 0;
  },

  // ─────────────────────────────────────────────────────────── oleadas
  /** Arranca la oleada `n` (sustituye al arcade clásico de solo rocas). */
  startWave(n) {
    if (!this.enemies) this.resetArcade2();
    this.wave = n;
    this.waveTimer = 0;
    this.enemyShots = [];
    const info = waveInfo(n);
    const players = Math.max(1, this.list().length);
    // Rocas: solo decorado y cobertura. Se reponen hasta ARCADE_ROCKS y NO
    // hace falta destruirlas para avanzar (la oleada son los enemigos).
    if (this.asteroids.length > ARCADE_ROCKS * 2) {
      // Restos de la oleada anterior (fragmentos del jefe): se quedan las grandes.
      this.asteroids = [...this.asteroids].sort((a, b) => a.size - b.size).slice(0, ARCADE_ROCKS * 2);
    }
    for (let i = this.asteroids.length; i < ARCADE_ROCKS; i++) this.spawnAsteroid(i % 2 ? 1 : 0);
    if (info.boss) {
      this.spawnBoss(info.boss, info.endless ? 1 + (Math.ceil(n / ARCADE2.totalWaves) - 1) * 0.6 : 1);
    } else {
      this.spawnQueue = composeWave(n, players, this.rng);
    }
    this.spawnTimer = 1.2; // respiro antes de que entren los enemigos
    this.emit({ k: 'wave', n, boss: info.boss ?? null, sector: info.sector });
  },

  /** Avance: oleada limpia → mejora (si toca) → siguiente oleada / victoria. */
  stepWaves(dt) {
    if (!this.enemies) this.resetArcade2();
    if (this.arcadePhase === 'intermission') {
      this.intermission = Math.max(0, this.intermission - dt);
      const waiting = this.list().some((p) => p.upgradeOffer);
      const elapsed = this.time - this.intermissionAt;
      if (this.intermission <= 0 || (!waiting && elapsed >= ARCADE2.minIntermission)) {
        for (const p of this.list()) if (p.upgradeOffer) this.chooseUpgrade(p, Math.floor(this.rng() * p.upgradeOffer.length));
        this.arcadePhase = 'wave';
        this.startWave(this.wave + 1);
      }
      return;
    }
    const clear = this.enemies.length === 0 && this.spawnQueue.length === 0 && !this.boss;
    if (!clear) {
      this.waveTimer = 0;
      return;
    }
    this.waveTimer += dt;
    if (this.waveTimer < ARCADE.waveDelay) return;
    this.waveTimer = 0;
    if (this.wave >= ARCADE2.totalWaves && !this.arcadeCleared) {
      this.arcadeCleared = true;
      this.emit({ k: 'arcade_cleared' });
      if (!this.arcadeEndless) {
        this.endMatch('victory', 'oleadas');
        return;
      }
    }
    if (upgradeAfter(this.wave)) {
      this.arcadePhase = 'intermission';
      this.intermission = ARCADE2.intermission;
      this.intermissionAt = this.time;
      for (const p of this.list()) p.upgradeOffer = rollUpgrades(p.upgrades ?? {}, this.rng);
      this.emit({ k: 'upgrade_offer' });
      return;
    }
    this.startWave(this.wave + 1);
  },

  /** Elección de mejora (índice 0..2 de la oferta propia). */
  chooseUpgrade(p, index) {
    const offer = p?.upgradeOffer;
    if (!offer) return false;
    const i = Math.trunc(Number(index));
    if (!Number.isFinite(i) || i < 0 || i >= offer.length) return false;
    const type = offer[i];
    p.upgrades = p.upgrades ?? {};
    p.upgrades[type] = Math.min(UPGRADES[type].max, (p.upgrades[type] ?? 0) + 1);
    p.upgradeOffer = null;
    this.emit({ k: 'upgrade', id: p.id, u: type, lv: p.upgrades[type] });
    return true;
  },

  checkArcadeOutcome() {
    if (this.phase !== 'playing') return;
    if (this.list().length === 0) return;
    if (this.lives > 0) return;
    if (this.list().some((p) => p.alive)) return;
    const pending = this.list().some((p) => !p.alive && p.respawnAt - this.time < 1e5);
    if (pending) return;
    // En infinito, caer tras vencer al jefe final sigue siendo victoria.
    if (this.arcadeCleared) this.endMatch('victory', 'infinito');
    else this.endMatch('defeat', 'reserva');
  },

  // ─────────────────────────────────────────────────────────── bucle
  stepArcade(dt) {
    if (!this.enemies) this.resetArcade2();
    this.combo.timer = Math.max(0, this.combo.timer - dt);
    if (this.combo.timer === 0) this.combo.chain = 0;
    this.stepSpawnQueue(dt);
    for (const e of this.enemies) e.shielded = false;
    for (const e of this.enemies) if (e.type === 'carrier') this.applyCarrierAura(e);
    for (const e of [...this.enemies]) {
      if (!this.enemies.includes(e)) continue;
      if (e.part) continue; // las piezas del jefe las mueve el jefe
      this.stepEnemy(e, dt);
    }
    if (this.boss) this.stepBoss(dt);
    this.stepEnemyContacts(dt);
    this.stepEnemyShots(dt);
    this.stepEnemyMines(dt);
  },

  stepSpawnQueue(dt) {
    if (!this.spawnQueue.length) return;
    this.spawnTimer -= dt;
    if (this.spawnTimer > 0) return;
    this.spawnTimer = ARCADE2.spawnEvery;
    const maxAlive = ARCADE2.maxAliveBase + ARCADE2.maxAlivePerPlayer * this.list().length;
    if (this.enemies.filter((e) => !e.part).length >= maxAlive) return;
    const type = this.spawnQueue.shift();
    const at = this.enemySpawnPoint();
    if (type === 'swarm') {
      // El enjambre entra en grupo, en abanico alrededor del punto.
      const n = ENEMIES.swarm.group;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        this.spawnEnemy('swarm', at.x + Math.cos(a) * 26, at.y + Math.sin(a) * 26);
      }
      return;
    }
    this.spawnEnemy(type, at.x, at.y);
  },

  /** Punto de entrada lejos de los pilotos (el mejor de varios candidatos). */
  enemySpawnPoint() {
    const w = this.world;
    const alive = this.list().filter((p) => p.alive);
    let best = { x: this.rng() * w.w, y: this.rng() * w.h };
    let bestD = -1;
    for (let i = 0; i < 10; i++) {
      const c = { x: this.rng() * w.w, y: this.rng() * w.h };
      const d = alive.length ? Math.min(...alive.map((p) => torusDistance(c.x, c.y, p.x, p.y, w))) : 999;
      if (d > bestD) { bestD = d; best = c; }
      if (d > 650) break;
    }
    return best;
  },

  spawnEnemy(type, x, y, extra = {}) {
    const def = ENEMIES[type];
    if (!def) return null;
    const hpScale = 1 + Math.max(0, (this.wave ?? 1) - 1) * 0.04;
    const e = {
      id: ++this.ids.enemy, type, x: wrap(x, this.world.w), y: wrap(y, this.world.h),
      vx: 0, vy: 0, angle: this.rng() * TAU, r: def.r,
      hp: def.hp * hpScale, maxHp: def.hp * hpScale,
      t: 0, reload: 1 + this.rng() * 1.5, state: 'move', stateT: 0,
      confused: 0, shielded: false, hitLog: {}, ...extra,
    };
    this.enemies.push(e);
    this.emit({ k: 'espawn', x: Math.round(e.x), y: Math.round(e.y), t: type });
    return e;
  },

  /** Objetivo de un enemigo: el piloto vivo (o señuelo) más cercano. */
  enemyTarget(e) {
    let best = null;
    let bestD = Infinity;
    for (const p of this.list()) {
      if (!p.alive) continue;
      const d = torusDistance(e.x, e.y, p.x, p.y, this.world);
      if (d < bestD) { bestD = d; best = p; }
    }
    for (const d of this.decoys ?? []) {
      const dist = torusDistance(e.x, e.y, d.x, d.y, this.world) * 0.8; // los señuelos atraen más
      if (dist < bestD) { bestD = dist; best = d; }
    }
    return best ? { t: best, d: bestD } : null;
  },

  steer(e, tx, ty, speed, dt, rate = 2.4) {
    const { dx, dy } = torusDelta(e.x, e.y, tx, ty, this.world);
    const d = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, rate * dt);
    e.vx += ((dx / d) * speed - e.vx) * k;
    e.vy += ((dy / d) * speed - e.vy) * k;
  },

  moveEnemy(e, dt) {
    e.x = wrap(e.x + e.vx * dt, this.world.w);
    e.y = wrap(e.y + e.vy * dt, this.world.h);
    if (Math.hypot(e.vx, e.vy) > 5) e.angle = Math.atan2(e.vy, e.vx);
  },

  stepEnemy(e, dt) {
    const def = ENEMIES[e.type];
    e.t += dt;
    e.stateT += dt;
    e.reload -= dt;
    if (e.confused > 0) {
      // Granada gravitatoria: el enemigo pierde el rumbo y no ataca.
      e.confused -= dt;
      const a = e.angle + Math.sin(e.t * 7 + e.id) * 2.5 * dt;
      e.vx += (Math.cos(a) * def.speed * 0.6 - e.vx) * Math.min(1, dt * 2);
      e.vy += (Math.sin(a) * def.speed * 0.6 - e.vy) * Math.min(1, dt * 2);
      this.moveEnemy(e, dt);
      return;
    }
    const tg = this.enemyTarget(e);
    if (!tg) {
      e.vx *= 1 - Math.min(1, dt);
      e.vy *= 1 - Math.min(1, dt);
      this.moveEnemy(e, dt);
      return;
    }
    const { t, d } = tg;
    switch (e.type) {
      case 'drone':
        this.steer(e, t.x, t.y, def.speed, dt, 2.2);
        break;
      case 'splitter': {
        const wob = Math.sin(e.t * 5 + e.id) * 120;
        const { dx, dy } = torusDelta(e.x, e.y, t.x, t.y, this.world);
        const n = Math.hypot(dx, dy) || 1;
        this.steer(e, t.x - (dy / n) * wob, t.y + (dx / n) * wob, def.speed, dt, 2);
        break;
      }
      case 'gunship': {
        const { dx, dy } = torusDelta(e.x, e.y, t.x, t.y, this.world);
        const n = Math.hypot(dx, dy) || 1;
        const radial = d > def.range + 60 ? 1 : d < def.range - 60 ? -1 : 0;
        const side = e.id % 2 ? 1 : -1;
        const vx = (dx / n) * radial * def.speed + (-dy / n) * side * def.speed * 0.6;
        const vy = (dy / n) * radial * def.speed + (dx / n) * side * def.speed * 0.6;
        const k = Math.min(1, dt * 2);
        e.vx += (vx - e.vx) * k;
        e.vy += (vy - e.vy) * k;
        this.moveEnemy(e, dt);
        e.angle = Math.atan2(dy, dx);
        if (e.reload <= 0 && d < def.range + 220) {
          e.burstLeft = def.burst;
          e.reload = def.reload;
        }
        if (e.burstLeft > 0) {
          e.burstT = (e.burstT ?? 0) - dt;
          if (e.burstT <= 0) {
            e.burstT = def.burstGap;
            e.burstLeft -= 1;
            this.enemyFire(e, t, def.shotDamage, ARCADE2.shotSpeed);
          }
        }
        return;
      }
      case 'kamikaze': {
        if (e.state === 'move') {
          this.steer(e, t.x, t.y, def.speed, dt, 1.8);
          if (d < def.trigger) { e.state = 'windup'; e.stateT = 0; }
        } else if (e.state === 'windup') {
          e.vx *= 1 - Math.min(1, dt * 6);
          e.vy *= 1 - Math.min(1, dt * 6);
          const { dx, dy } = torusDelta(e.x, e.y, t.x, t.y, this.world);
          e.angle = Math.atan2(dy, dx);
          if (e.stateT >= def.windup) {
            e.state = 'dash';
            e.stateT = 0;
            e.vx = Math.cos(e.angle) * def.dash;
            e.vy = Math.sin(e.angle) * def.dash;
          }
        } else if (e.stateT > 0.9) {
          this.killEnemy(e, null, { explode: true });
          return;
        }
        break;
      }
      case 'minelayer': {
        if (!e.wp || e.stateT > 3) {
          e.wp = { x: this.rng() * this.world.w, y: this.rng() * this.world.h };
          e.stateT = 0;
        }
        this.steer(e, e.wp.x, e.wp.y, def.speed, dt, 1.2);
        if (e.reload <= 0) {
          e.reload = def.every;
          this.enemyMines.push({ id: ++this.ids.enemy, x: e.x, y: e.y, arm: def.mineArm, life: def.mineLife });
        }
        break;
      }
      case 'swarm': {
        // Zigzag nervioso hacia el piloto: difícil de apuntar en grupo.
        const wob = Math.sin(e.t * 9 + e.id * 1.7) * 90;
        const { dx, dy } = torusDelta(e.x, e.y, t.x, t.y, this.world);
        const n = Math.hypot(dx, dy) || 1;
        this.steer(e, t.x - (dy / n) * wob, t.y + (dx / n) * wob, def.speed, dt, 3);
        break;
      }
      case 'lancer': {
        // Francotirador: guarda distancia, apunta 1 s con una línea visible y
        // suelta un dardo rapidísimo. Moverse durante el aviso lo esquiva.
        const { dx, dy } = torusDelta(e.x, e.y, t.x, t.y, this.world);
        if (e.state === 'windup') {
          e.vx *= 1 - Math.min(1, dt * 5);
          e.vy *= 1 - Math.min(1, dt * 5);
          this.moveEnemy(e, dt);
          // Sigue al blanco el primer 60 % del aviso; luego la línea se fija.
          if (e.stateT < def.aim * 0.6) e.angle = Math.atan2(dy, dx);
          if (e.stateT >= def.aim) {
            this.addEnemyShot(e.x, e.y, e.angle, def.shotSpeed, def.shotDamage, 'lance');
            e.state = 'move';
            e.stateT = 0;
            e.reload = def.reload;
          }
          return;
        }
        const n = Math.hypot(dx, dy) || 1;
        const radial = d > def.range + 60 ? 1 : d < def.range - 80 ? -1 : 0;
        const side = e.id % 2 ? 1 : -1;
        const k = Math.min(1, dt * 1.6);
        e.vx += ((dx / n) * radial * def.speed + (-dy / n) * side * def.speed * 0.5 - e.vx) * k;
        e.vy += ((dy / n) * radial * def.speed + (dx / n) * side * def.speed * 0.5 - e.vy) * k;
        this.moveEnemy(e, dt);
        e.angle = Math.atan2(dy, dx);
        if (e.reload <= 0 && d < def.range + 260) { e.state = 'windup'; e.stateT = 0; }
        return;
      }
      case 'blinker': {
        // Se teletransporta junto a un piloto (avisa 0,6 s en el destino) y
        // dispara un abanico al llegar.
        if (e.state === 'warn') {
          e.vx *= 1 - Math.min(1, dt * 4);
          e.vy *= 1 - Math.min(1, dt * 4);
          this.moveEnemy(e, dt);
          if (e.stateT >= def.warn) {
            this.emit({ k: 'blink', x: Math.round(e.x), y: Math.round(e.y), tx: Math.round(e.dest.x), ty: Math.round(e.dest.y) });
            e.x = wrap(e.dest.x, this.world.w);
            e.y = wrap(e.dest.y, this.world.h);
            e.dest = null;
            e.telegraph = 0;
            e.state = 'move';
            e.stateT = 0;
            e.reload = def.every;
            for (let i = 0; i < def.shots; i++) this.enemyFire(e, t, def.shotDamage, ARCADE2.shotSpeed, (i - (def.shots - 1) / 2) * def.spread);
          }
          return;
        }
        const wob = Math.sin(e.t * 2 + e.id) * 200;
        const { dx, dy } = torusDelta(e.x, e.y, t.x, t.y, this.world);
        const n = Math.hypot(dx, dy) || 1;
        this.steer(e, t.x - (dy / n) * wob, t.y + (dx / n) * wob, d < 300 ? -def.speed : def.speed, dt, 1.2);
        if (e.reload <= 0) {
          const a = this.rng() * TAU;
          e.dest = { x: wrap(t.x + Math.cos(a) * def.near, this.world.w), y: wrap(t.y + Math.sin(a) * def.near, this.world.h) };
          e.state = 'warn';
          e.stateT = 0;
          e.telegraph = def.warn;
        }
        break;
      }
      case 'carrier': {
        // Se coloca en el centro de sus aliados (los protege) sin acercarse demasiado.
        const others = this.enemies.filter((o) => o !== e && !o.part);
        let cx = t.x;
        let cy = t.y;
        if (others.length) {
          cx = others.reduce((s, o) => s + o.x, 0) / others.length;
          cy = others.reduce((s, o) => s + o.y, 0) / others.length;
        }
        this.steer(e, cx, cy, d < 260 ? -def.speed : def.speed, dt, 1.2);
        break;
      }
      default:
        this.steer(e, t.x, t.y, def.speed, dt);
    }
    this.moveEnemy(e, dt);
  },

  applyCarrierAura(c) {
    for (const e of this.enemies) {
      if (e === c || e.boss) continue;
      if (torusDistance(c.x, c.y, e.x, e.y, this.world) <= ENEMIES.carrier.aura) e.shielded = true;
    }
  },

  /** Disparo enemigo apuntado con algo de anticipación. */
  enemyFire(e, t, damage, speed, angleOffset = 0) {
    const lead = Math.min(0.6, torusDistance(e.x, e.y, t.x, t.y, this.world) / speed);
    const { dx, dy } = torusDelta(e.x, e.y, t.x + (t.vx ?? 0) * lead, t.y + (t.vy ?? 0) * lead, this.world);
    const a = Math.atan2(dy, dx) + angleOffset;
    this.addEnemyShot(e.x, e.y, a, speed, damage);
  },

  addEnemyShot(x, y, angle, speed, damage, kind = 'bolt') {
    if (this.enemyShots.length > 260) return;
    this.enemyShots.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: 2.4, damage, kind });
    // Aviso sonoro para los clientes, limitado (una ráfaga de 24 orbes = 1 evento).
    if (this.time - (this.lastEshotEvent ?? -1) >= 0.07) {
      this.lastEshotEvent = this.time;
      this.emit({ k: 'eshot', x: Math.round(x), y: Math.round(y), t: kind === 'orb' ? 1 : 0 });
    }
  },

  stepEnemyShots(dt) {
    const w = this.world;
    this.enemyShots = this.enemyShots.filter((s) => {
      s.life -= dt;
      if (s.life <= 0) return false;
      s.x = wrap(s.x + s.vx * dt, w.w);
      s.y = wrap(s.y + s.vy * dt, w.h);
      for (let i = 0; i < (this.decoys ?? []).length; i++) {
        const d = this.decoys[i];
        if (torusDistance(s.x, s.y, d.x, d.y, w) <= SHIP.radius + 4) {
          this.decoys.splice(i, 1);
          this.emit({ k: 'decoy_pop', x: Math.round(d.x), y: Math.round(d.y), id: d.owner });
          return false;
        }
      }
      for (const p of this.list()) {
        if (!p.alive) continue;
        if (torusDistance(s.x, s.y, p.x, p.y, w) > SHIP.radius + 4) continue;
        this.hurtPlayer(p, s.damage, s);
        return false;
      }
      return true;
    });
  },

  /** Daño de enemigo a un piloto (escudo y protección lo bloquean). */
  hurtPlayer(p, amount, at) {
    if (!p.alive || this.time < p.protectUntil) return false;
    if (p.buffs.shield > 0) {
      this.emit({ k: 'shield', x: Math.round(at?.x ?? p.x), y: Math.round(at?.y ?? p.y) });
      return false;
    }
    return this.damagePlayer(p, amount, null, { x: at?.x ?? p.x, y: at?.y ?? p.y });
  },

  stepEnemyMines(dt) {
    const w = this.world;
    const M = ENEMIES.minelayer;
    this.enemyMines = this.enemyMines.filter((m) => {
      m.arm -= dt;
      m.life -= dt;
      if (m.life <= 0) return false;
      if (m.arm > 0) return true;
      const near = this.list().some((p) => p.alive && torusDistance(m.x, m.y, p.x, p.y, w) <= M.mineTrigger);
      if (!near) return true;
      this.mineExplode(m);
      return false;
    });
  },

  mineExplode(m) {
    const M = ENEMIES.minelayer;
    for (const p of this.list()) {
      if (p.alive && torusDistance(m.x, m.y, p.x, p.y, this.world) <= M.mineRadius) this.hurtPlayer(p, M.mineDamage, m);
    }
    this.emit({ k: 'emine', x: Math.round(m.x), y: Math.round(m.y), r: M.mineRadius });
  },

  /** Contactos enemigo↔piloto y armas cuerpo a cuerpo de los pilotos. */
  stepEnemyContacts(dt) {
    const w = this.world;
    const B = CHAOS.blades;
    for (const p of this.list()) {
      if (!p.alive) continue;
      p.hitLog = p.hitLog ?? {};
      // Cuchillas: las del buff (3) más las fijas de la mejora.
      const blades = (p.buffs.blades > 0 ? B.count : 0) + this.upgradeLevel(p, 'blade');
      for (let i = 0; i < blades; i++) {
        const a = this.time * B.spin + (i / blades) * TAU;
        const bx = p.x + Math.cos(a) * B.orbit;
        const by = p.y + Math.sin(a) * B.orbit;
        for (const e of [...this.enemies]) {
          if (e.down || (p.hitLog[`e${e.id}`] ?? 0) > this.time) continue;
          if (torusDistance(bx, by, e.x, e.y, w) > e.r + B.radius) continue;
          p.hitLog[`e${e.id}`] = this.time + B.hitEvery;
          this.damageEnemy(e, B.damage, p.id, { x: bx, y: by });
        }
      }
      for (const e of [...this.enemies]) {
        if (e.down || !this.enemies.includes(e)) continue;
        const { dx, dy } = torusDelta(p.x, p.y, e.x, e.y, w);
        const d = Math.hypot(dx, dy);
        if (d > e.r + SHIP.radius) continue;
        const n = d || 1;
        if (p.buffs.ram > 0) {
          if ((p.hitLog[`r${e.id}`] ?? 0) <= this.time) {
            p.hitLog[`r${e.id}`] = this.time + CHAOS.ram.hitEvery;
            if (!e.boss) { e.vx += (dx / n) * CHAOS.ram.knock; e.vy += (dy / n) * CHAOS.ram.knock; }
            this.damageEnemy(e, CHAOS.ram.damage * 1.5, p.id, { x: e.x, y: e.y });
            this.emit({ k: 'ram', x: Math.round(e.x), y: Math.round(e.y), id: p.id });
          }
          continue;
        }
        const contact = e.boss ? (BOSSES[this.boss?.type]?.contact ?? 30) : ENEMIES[e.type]?.contact ?? 20;
        if (e.type === 'drone') {
          this.hurtPlayer(p, contact, e);
          this.killEnemy(e, null);
          continue;
        }
        if (e.type === 'kamikaze') {
          this.killEnemy(e, null, { explode: true });
          continue;
        }
        if ((p.hitLog[`c${e.id}`] ?? 0) > this.time) continue;
        p.hitLog[`c${e.id}`] = this.time + 0.8;
        this.hurtPlayer(p, contact, e);
        p.vx -= (dx / n) * 320;
        p.vy -= (dy / n) * 320;
      }
    }
  },

  // ─────────────────────────────────────────────────────────── daño
  /** Bala de piloto contra enemigos y minas enemigas. Devuelve true si impacta. */
  bulletHitsEnemy(b) {
    if (!this.enemies?.length && !this.enemyMines?.length) return false;
    if (!this.getPlayer(b.owner)) return false;
    const w = this.world;
    const r = b.radius ?? BULLET.radius;
    for (let i = 0; i < this.enemyMines.length; i++) {
      const m = this.enemyMines[i];
      if (torusDistance(b.x, b.y, m.x, m.y, w) <= r + 9) {
        this.enemyMines.splice(i, 1);
        this.mineExplode(m);
        return true;
      }
    }
    // Primero piezas pequeñas (puntos débiles, torretas) y luego cuerpos.
    const order = [...this.enemies].sort((a, c) => (a.part === 'body') - (c.part === 'body'));
    for (const e of order) {
      if (e.down) continue;
      if (torusDistance(b.x, b.y, e.x, e.y, w) > e.r + r) continue;
      this.damageEnemy(e, b.damage ?? BULLET.damage, b.owner, { x: b.x, y: b.y });
      if (b.kind === 'chain') this.chainArcEnemies(b, e);
      return true;
    }
    return false;
  },

  damageEnemy(e, amount, ownerId, at) {
    if (!this.enemies.includes(e) || e.down) return false;
    if (e.immune) {
      this.emit({ k: 'eimmune', x: Math.round(at?.x ?? e.x), y: Math.round(at?.y ?? e.y) });
      return false;
    }
    if (e.shielded) {
      this.emit({ k: 'eshield', x: Math.round(at?.x ?? e.x), y: Math.round(at?.y ?? e.y) });
      return false;
    }
    const owner = ownerId ? this.getPlayer(ownerId) : null;
    let dmg = amount * (1 + 0.2 * this.upgradeLevel(owner, 'dmg'));
    if (e.part === 'body' && this.boss?.type === 'mothership' && this.enemies.some((o) => o.part === 'turret')) dmg *= 0.5;
    e.hp -= dmg;
    if (owner && owner.buffs.leech > 0) owner.hp = Math.min(SHIP.maxHp, owner.hp + dmg * POWERUP.leechFraction);
    this.emit({ k: 'ehit', x: Math.round(at?.x ?? e.x), y: Math.round(at?.y ?? e.y), id: e.id });
    if (e.hp <= 0) {
      if (e.boss) this.bossPartDown(e, ownerId);
      else this.killEnemy(e, ownerId);
    }
    return true;
  },

  /** Daño en área (Nova, lanzador, colapso del agujero negro…). */
  blastEnemies(x, y, radius, damage, ownerId) {
    for (const e of [...(this.enemies ?? [])]) {
      if (torusDistance(x, y, e.x, e.y, this.world) <= radius + e.r) this.damageEnemy(e, damage, ownerId, { x: e.x, y: e.y });
    }
    for (const m of [...(this.enemyMines ?? [])]) {
      if (torusDistance(x, y, m.x, m.y, this.world) <= radius) {
        this.enemyMines.splice(this.enemyMines.indexOf(m), 1);
        this.emit({ k: 'emine', x: Math.round(m.x), y: Math.round(m.y), r: 30 });
      }
    }
  },

  chainArcEnemies(b, first) {
    const C = CHAOS.chain;
    const pts = [[Math.round(first.x), Math.round(first.y)]];
    const hit = new Set([first.id]);
    let from = first;
    for (let j = 0; j < C.jumps + 1; j++) {
      let next = null;
      let bestD = C.range;
      for (const e of this.enemies) {
        if (hit.has(e.id) || e.down || e.immune) continue;
        const d = torusDistance(from.x, from.y, e.x, e.y, this.world);
        if (d < bestD) { bestD = d; next = e; }
      }
      if (!next) break;
      hit.add(next.id);
      pts.push([Math.round(next.x), Math.round(next.y)]);
      this.damageEnemy(next, C.jumpDamage, b.owner, { x: next.x, y: next.y });
      from = next;
    }
    if (pts.length > 1) this.emit({ k: 'chain', pts });
  },

  nearestEnemy(x, y, maxD = Infinity) {
    let best = null;
    let bestD = maxD;
    for (const e of this.enemies ?? []) {
      if (e.down || e.immune) continue;
      const d = torusDistance(x, y, e.x, e.y, this.world);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  },

  killEnemy(e, ownerId, { explode = false } = {}) {
    const idx = this.enemies.indexOf(e);
    if (idx < 0) return;
    this.enemies.splice(idx, 1);
    const def = ENEMIES[e.type];
    if (e.type === 'kamikaze' || explode) {
      const K = ENEMIES.kamikaze;
      for (const p of this.list()) {
        if (p.alive && torusDistance(e.x, e.y, p.x, p.y, this.world) <= K.blastRadius) this.hurtPlayer(p, K.blastDamage, e);
      }
      this.emit({ k: 'eboom', x: Math.round(e.x), y: Math.round(e.y), r: K.blastRadius });
    }
    if (e.type === 'splitter') {
      for (let i = 0; i < def.children; i++) {
        const a = (i / def.children) * TAU;
        const child = this.spawnEnemy('drone', e.x + Math.cos(a) * 18, e.y + Math.sin(a) * 18);
        if (child) { child.vx = Math.cos(a) * 200; child.vy = Math.sin(a) * 200; }
      }
    }
    this.emit({ k: 'edeath', x: Math.round(e.x), y: Math.round(e.y), t: e.type, by: ownerId ?? null });
    if (ownerId) {
      this.addArcadeScore(def?.score ?? 10, ownerId);
      if (this.rng() < ARCADE2.enemyDropChance) this.dropArcadePickup(e.x, e.y);
    }
  },

  addArcadeScore(base, ownerId) {
    this.combo.chain += 1;
    this.combo.timer = ARCADE2.comboWindow;
    const level = comboLevel(this.combo.chain);
    if (level > (this.combo.level ?? 1)) this.emit({ k: 'combo', n: level });
    this.combo.level = level;
    this.score.cyan += base * level;
    const p = this.getPlayer(ownerId);
    if (p) p.kills += 1;
  },

  // ─────────────────────────────────────────────────────────── cápsulas
  /** Cápsula de Arcade: arsenal de Caos (sin trampas ni PvP) + cooperativas. */
  pickArcadePowerup() {
    if (this.rng() < 0.2) {
      const roll = this.rng();
      return roll < 0.3 ? 'revive' : roll < 0.7 ? 'teamshield' : 'life';
    }
    for (let i = 0; i < 20; i++) {
      const t = pickChaosPowerup(this.rng, { noHazards: true });
      if (!ARCADE_EXCLUDED.includes(t)) return t;
    }
    return 'rapid';
  },

  dropArcadePickup(x, y) {
    if (this.pickups.length >= POWERUP.maxActive + 6) return null;
    return this.spawnPickup(x, y, this.pickArcadePowerup());
  },

  /** Efectos de las cápsulas cooperativas. Devuelve true si lo gestionó. */
  applyCoopPickup(p, type) {
    if (type === 'revive') {
      for (const o of this.list()) {
        if (o.alive) continue;
        this.spawnPlayer(o);
        o.x = wrap(p.x + (this.rng() - 0.5) * 80, this.world.w);
        o.y = wrap(p.y + (this.rng() - 0.5) * 80, this.world.h);
      }
      this.emit({ k: 'revive_all', id: p.id, x: Math.round(p.x), y: Math.round(p.y) });
      return true;
    }
    if (type === 'teamshield') {
      for (const o of this.list()) if (o.alive) o.buffs.shield = Math.max(o.buffs.shield, 5);
      this.emit({ k: 'team_shield', id: p.id });
      return true;
    }
    if (type === 'life') {
      this.lives += 1;
      this.emit({ k: 'lives', n: this.lives, up: true });
      return true;
    }
    return false;
  },

  // ─────────────────────────────────────────────────────────── jefes
  spawnBoss(type, endlessScale = 1) {
    const B = BOSSES[type];
    const players = Math.max(1, this.list().length);
    const scale = (1 + ARCADE2.bossHpPerPlayer * (players - 1)) * endlessScale;
    const w = this.world;
    const cx = w.w / 2;
    const cy = w.h / 2;
    this.boss = { type, phase: 1, t: 0, timers: {}, scale, laser: null, reviveTimer: 0 };
    const part = (extra) => this.spawnEnemy('drone', cx, cy, { boss: true, ...extra });
    if (type === 'colossus') {
      part({ type: 'colossus', part: 'body', r: B.r, hp: 1, maxHp: 1, immune: true });
      for (let i = 0; i < B.weakPoints; i++) {
        part({ type: 'weak', part: 'weak', idx: i, r: B.weakR, hp: B.weakHp * scale, maxHp: B.weakHp * scale });
      }
    } else if (type === 'mothership') {
      part({ type: 'mothership', part: 'body', r: B.r, hp: B.hp * scale, maxHp: B.hp * scale });
      for (let i = 0; i < B.turrets; i++) {
        part({ type: 'turret', part: 'turret', idx: i, r: B.turretR, hp: B.turretHp * scale, maxHp: B.turretHp * scale, reload: 1 + i * 0.4 });
      }
    } else if (type === 'twins') {
      for (let i = 0; i < 2; i++) {
        part({ type: 'twin', part: 'core', idx: i, r: B.r, hp: B.hp * scale, maxHp: B.hp * scale });
      }
    }
    this.emit({ k: 'boss', t: type });
  },

  bossParts(kind) {
    return this.enemies.filter((e) => e.boss && (!kind || e.part === kind));
  },

  stepBoss(dt) {
    const boss = this.boss;
    const B = BOSSES[boss.type];
    const w = this.world;
    boss.t += dt;
    for (const k of Object.keys(boss.timers)) boss.timers[k] -= dt;
    const tg = (x, y) => {
      let best = null;
      let bestD = Infinity;
      for (const p of this.list()) {
        if (!p.alive) continue;
        const d = torusDistance(x, y, p.x, p.y, w);
        if (d < bestD) { bestD = d; best = p; }
      }
      return best;
    };

    if (boss.type === 'colossus') {
      const body = this.bossParts('body')[0];
      const weak = this.bossParts('weak');
      if (!body) return;
      boss.phase = 4 - weak.length;
      const target = tg(body.x, body.y);
      // Movimiento: deriva hacia el piloto; desde la fase 2, embestidas.
      if (boss.charge > 0) {
        boss.charge -= dt;
      } else if (boss.windup > 0) {
        boss.windup -= dt;
        body.vx *= 0.9;
        body.vy *= 0.9;
        if (boss.windup <= 0 && target) {
          const { dx, dy } = torusDelta(body.x, body.y, target.x, target.y, w);
          const n = Math.hypot(dx, dy) || 1;
          body.vx = (dx / n) * B.chargeSpeed;
          body.vy = (dy / n) * B.chargeSpeed;
          boss.charge = 1;
          this.emit({ k: 'boss_charge', x: Math.round(body.x), y: Math.round(body.y) });
        }
      } else if (target) {
        this.steer(body, target.x, target.y, B.speed * (1 + 0.25 * (boss.phase - 1)), dt, 0.8);
        if (boss.phase >= 2 && (boss.timers.charge ?? 0) <= 0) {
          boss.timers.charge = B.chargeEvery - boss.phase * 0.6;
          boss.windup = 0.8;
          body.telegraph = 0.8;
        }
      }
      body.telegraph = Math.max(0, (body.telegraph ?? 0) - dt);
      this.moveEnemy(body, dt);
      body.spin = (body.spin ?? 0) + dt * (0.35 + 0.25 * boss.phase);
      for (const p of weak) {
        const a = body.spin + (p.idx / B.weakPoints) * TAU;
        p.x = wrap(body.x + Math.cos(a) * (B.r - 6), w.w);
        p.y = wrap(body.y + Math.sin(a) * (B.r - 6), w.h);
      }
      if ((boss.timers.frag ?? 0) <= 0) {
        boss.timers.frag = B.fragmentsEvery;
        // Tope de rocas: ya no hace falta limpiarlas, así que no se acumulan.
        const n = Math.min(B.fragments + boss.phase, Math.max(0, ARCADE_ROCKS + 10 - this.asteroids.length));
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU + boss.t;
          const rock = this.spawnAsteroid(2, wrap(body.x + Math.cos(a) * (B.r + 20), w.w), wrap(body.y + Math.sin(a) * (B.r + 20), w.h));
          if (rock) { rock.vx = Math.cos(a) * 190; rock.vy = Math.sin(a) * 190; }
        }
      }
      return;
    }

    if (boss.type === 'mothership') {
      const body = this.bossParts('body')[0];
      if (!body) return;
      const frac = body.hp / body.maxHp;
      boss.phase = frac > 0.6 ? 1 : frac > 0.3 ? 2 : 3;
      // Órbita lenta alrededor del centro de la arena.
      const a = boss.t * 0.18;
      this.steer(body, w.w / 2 + Math.cos(a) * 260, w.h / 2 + Math.sin(a) * 180, 90, dt, 1);
      this.moveEnemy(body, dt);
      body.spin = (body.spin ?? 0) + dt * 0.4;
      for (const tu of this.bossParts('turret')) {
        const ang = body.spin + (tu.idx / B.turrets) * TAU;
        tu.x = wrap(body.x + Math.cos(ang) * (B.r - 4), w.w);
        tu.y = wrap(body.y + Math.sin(ang) * (B.r - 4), w.h);
        tu.reload -= dt;
        const t = tg(tu.x, tu.y);
        if (t && tu.reload <= 0) {
          tu.reload = B.turretReload;
          this.enemyFire(tu, t, B.turretDamage, ARCADE2.shotSpeed);
        }
      }
      if ((boss.timers.launch ?? 0) <= 0) {
        boss.timers.launch = B.launchEvery;
        const adds = this.enemies.filter((e) => !e.boss).length;
        if (adds < 8) {
          for (let i = 0; i < 2; i++) this.spawnEnemy('drone', body.x, body.y);
          if (boss.phase >= 2) this.spawnEnemy('kamikaze', body.x, body.y);
        }
      }
      if (boss.phase === 3) {
        if (!boss.laser) {
          boss.laser = { angle: this.rng() * TAU, warn: B.laserWarn };
          this.emit({ k: 'boss_laser' });
        }
        const L = boss.laser;
        if (L.warn > 0) L.warn -= dt;
        else {
          L.angle += B.laserSpin * dt;
          const ex = body.x + Math.cos(L.angle) * B.laserLength;
          const ey = body.y + Math.sin(L.angle) * B.laserLength;
          for (const p of this.list()) {
            if (!p.alive) continue;
            const { dx, dy } = torusDelta(body.x, body.y, p.x, p.y, w);
            if (segDist(body.x + dx, body.y + dy, body.x, body.y, ex, ey) < SHIP.radius + 8) {
              p.laserTick = (p.laserTick ?? 0) + dt;
              if (p.laserTick >= 0.25) { p.laserTick = 0; this.hurtPlayer(p, B.laserDps * 0.25, p); }
            }
          }
        }
      }
      return;
    }

    if (boss.type === 'twins') {
      const cores = this.bossParts('core');
      const alive = cores.filter((c) => !c.down);
      const lowest = Math.min(...cores.map((c) => (c.down ? 0 : c.hp / c.maxHp)));
      boss.phase = lowest > 0.5 && !boss.revived ? 1 : 2;
      const spin = B.spin * (boss.phase === 2 ? 1.5 : 1);
      boss.angle = (boss.angle ?? 0) + spin * dt;
      for (const c of cores) {
        const a = boss.angle + c.idx * Math.PI;
        c.x = wrap(w.w / 2 + Math.cos(a) * B.orbit, w.w);
        c.y = wrap(w.h / 2 + Math.sin(a) * B.orbit * 0.75, w.h);
      }
      // Rayo entre los núcleos mientras ambos viven.
      if (alive.length === 2) {
        const [a, b] = alive;
        for (const p of this.list()) {
          if (!p.alive) continue;
          if (segDist(p.x, p.y, a.x, a.y, b.x, b.y) < SHIP.radius + 6) {
            p.beamTick = (p.beamTick ?? 0) + dt;
            if (p.beamTick >= 0.25) { p.beamTick = 0; this.hurtPlayer(p, B.beamDps * 0.25, p); }
          }
        }
      }
      // Ráfagas radiales y, en fase 2, espiral.
      if ((boss.timers.burst ?? 0) <= 0) {
        boss.timers.burst = B.burstEvery;
        for (const c of alive) {
          for (let i = 0; i < B.burstCount; i++) this.addEnemyShot(c.x, c.y, (i / B.burstCount) * TAU + boss.t, 260, 9, 'orb');
        }
      }
      if (boss.phase === 2 && (boss.timers.spiral ?? 0) <= 0) {
        boss.timers.spiral = B.spiralEvery;
        for (const c of alive) this.addEnemyShot(c.x, c.y, boss.t * 3.1 + c.idx * Math.PI, 230, 7, 'orb');
      }
      // Enlace: si un núcleo cae, el otro tiene `linkWindow` s o lo revive.
      if (boss.reviveTimer > 0) {
        boss.reviveTimer -= dt;
        if (boss.reviveTimer <= 0) {
          for (const c of cores) {
            if (!c.down) continue;
            c.down = false;
            c.hp = c.maxHp * B.reviveFraction;
            boss.revived = true;
            this.emit({ k: 'twin_revive', x: Math.round(c.x), y: Math.round(c.y) });
          }
        }
      }
    }
  },

  bossPartDown(e, ownerId) {
    const boss = this.boss;
    if (!boss) return;
    const B = BOSSES[boss.type];
    this.emit({ k: 'eboom', x: Math.round(e.x), y: Math.round(e.y), r: e.r * 1.6, part: e.part });
    if (boss.type === 'colossus' && e.part === 'weak') {
      this.enemies.splice(this.enemies.indexOf(e), 1);
      this.addArcadeScore(150, ownerId);
      if (!this.bossParts('weak').length) this.defeatBoss(ownerId);
      return;
    }
    if (boss.type === 'mothership') {
      if (e.part === 'turret') {
        this.enemies.splice(this.enemies.indexOf(e), 1);
        this.addArcadeScore(100, ownerId);
        return;
      }
      this.defeatBoss(ownerId);
      return;
    }
    if (boss.type === 'twins') {
      e.down = true;
      e.hp = 0;
      const cores = this.bossParts('core');
      if (cores.every((c) => c.down)) {
        this.defeatBoss(ownerId);
        return;
      }
      boss.reviveTimer = B.linkWindow;
      this.emit({ k: 'twin_down', x: Math.round(e.x), y: Math.round(e.y), s: B.linkWindow });
    }
  },

  defeatBoss(ownerId) {
    const boss = this.boss;
    const parts = this.bossParts();
    const body = parts.find((p) => p.part === 'body') ?? parts[0];
    const x = body?.x ?? this.world.w / 2;
    const y = body?.y ?? this.world.h / 2;
    this.enemies = this.enemies.filter((e) => !e.boss);
    this.enemyShots = [];
    this.boss = null;
    this.lives += ARCADE2.bossLifeBonus;
    this.addArcadeScore(1000, ownerId);
    for (let i = 0; i < 3; i++) {
      const pu = this.spawnPickup(x + (i - 1) * 50, y, this.pickArcadePowerup());
      pu.golden = true;
    }
    this.emit({ k: 'boss_down', t: boss?.type, x: Math.round(x), y: Math.round(y) });
  },

  // ─────────────────────────────────────────────────────────── red
  /** Bloque `ar` del snapshot (solo en arcade). */
  arcadeSnapshot() {
    if (this.mode !== 'arcade' || !this.enemies) return null;
    const boss = this.boss;
    let bo = null;
    if (boss) {
      const parts = this.bossParts();
      const fr = (list) => list.map((p) => r2(p.down ? 0 : Math.max(0, p.hp / p.maxHp)));
      const body = parts.find((p) => p.part === 'body');
      let bars;
      if (boss.type === 'colossus') bars = fr(parts.filter((p) => p.part === 'weak'));
      else if (boss.type === 'mothership') bars = body ? fr([body]) : [0];
      else bars = fr(parts.filter((p) => p.part === 'core'));
      bo = [
        boss.type,
        boss.phase,
        bars,
        boss.laser ? [r2(boss.laser.angle), r1(Math.max(0, boss.laser.warn))] : null,
        r1(Math.max(0, boss.reviveTimer ?? 0)),
        boss.type === 'colossus' ? BOSSES.colossus.weakPoints : null,
      ];
    }
    return {
      en: this.enemies.map((e) => [
        e.id, e.type, r2(e.x), r2(e.y), r2(e.angle), r2(Math.max(0, e.hp / e.maxHp)),
        (e.shielded ? 1 : 0) | (e.state === 'windup' || (e.telegraph ?? 0) > 0 ? 2 : 0) | (e.confused > 0 ? 4 : 0) | (e.down ? 8 : 0),
        e.r,
        e.dest ? [r2(e.dest.x), r2(e.dest.y)] : 0,
      ]),
      es: this.enemyShots.map((s) => [r2(s.x), r2(s.y), s.kind === 'orb' ? 1 : s.kind === 'lance' ? 2 : 0, s.kind === 'lance' ? r2(Math.atan2(s.vy, s.vx)) : 0]),
      mn: this.enemyMines.map((m) => [r2(m.x), r2(m.y), m.arm > 0 ? 0 : 1]),
      bo,
      ph: this.arcadePhase,
      it: r1(this.intermission),
      cb: this.combo.level ?? 1,
      cl: this.arcadeCleared ? 1 : 0,
      ex: this.arcadeEndless ? 1 : 0,
      up: this.list().map((p) => [p.id, p.upgradeOffer ?? null, p.upgrades ?? {}]),
    };
  },
};

export { angleDelta };
