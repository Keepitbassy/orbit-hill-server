// Orbit Hill — "Caos total" (v0.7): lógica autoritativa de las cápsulas
// desmedidas. Se mezcla en Match igual que Arcade 2.0 (métodos con `this`).
//
//   · cuerpo: mini, gigante, turbo, invencible, ascensión dorada, nanorreparación
//   · armas: cabeza nuclear, racimo, cañón riel, lanzallamas
//   · instantáneas: ataque orbital, torretas, intercambio (trampa), cepo (trampa)
//   · Director de Caos: meteoros, lluvia de botín, frenesí y bombardeo
//
// Reglas de oro: el cliente no decide nada, todo tiene tope (impactos,
// torretas, balas) y nada se queda colgado al morir o al acabar la partida.

import { SHIP, ASTEROID_SIZES, POWERUP, pickChaosPowerup } from '../shared/constants.js';
import { spawnBullet, torusDistance, torusDelta, wrap } from '../shared/physics.js';
import { areEnemies } from '../shared/rules.js';
import {
  MAYHEM, MAYHEM_BUFFS, MAYHEM_BODIES, MAYHEM_EVENTS, MAYHEM_TYPES, MAYHEM_WEAPONS,
  isInvincible, mayhemSpeed, shipScale,
} from '../shared/mayhem.js';

const TAU = Math.PI * 2;
const r2 = (v) => Math.round(v * 100) / 100;

/** Distancia de un punto a un segmento (sin envolvente: el riel es corto). */
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

export const mayhemMethods = {
  resetMayhem() {
    this.strikes = [];
    this.turrets = [];
    this.ids.strike = this.ids.strike ?? 0;
    this.ids.turret = this.ids.turret ?? 0;
    this.mayhemClock = 0;
    this.mayhemNext = MAYHEM_EVENTS.firstAt;
    this.mayhemPending = null;
    this.mayhemEventIdx = 0;
  },

  /** Radio de impacto real de una nave (mini, gigante, ascensión). */
  shipRadius(p) {
    return SHIP.radius * shipScale(p?.buffs);
  },

  isMayhemType(type) {
    return MAYHEM_TYPES.includes(type);
  },

  /** Aplica una cápsula de Caos total. Devuelve true si la ha gestionado. */
  applyMayhemPickup(p, pu, silent) {
    const type = pu.type;
    if (!MAYHEM_TYPES.includes(type)) return false;
    if (!this.fullArsenal) return true;
    const M = MAYHEM[type];
    const emit = (extra = {}) => {
      if (!silent) this.emit({ k: 'pickup', x: Math.round(p.x), y: Math.round(p.y), id: p.id, pu: type, team: p.team, ...extra });
    };
    switch (type) {
      case 'mini':
      case 'giant':
        for (const b of MAYHEM_BODIES) p.buffs[b] = 0;
        p.buffs[type] = Math.max(p.buffs[type] ?? 0, M.seconds);
        break;
      case 'turbo':
      case 'regen':
        p.buffs[type] = Math.max(p.buffs[type] ?? 0, M.seconds);
        break;
      case 'star':
        p.buffs.star = Math.max(p.buffs.star ?? 0, M.seconds);
        break;
      case 'ascend':
        // Transformación: invencible, dorado, más grande, más rápido, ráfaga
        // triple y un aura que golpea alrededor. Cura del todo al empezar.
        p.buffs.ascend = Math.max(p.buffs.ascend ?? 0, M.seconds);
        p.hp = SHIP.maxHp;
        p.ascendPulse = this.time + 0.4;
        if (!silent) this.emit({ k: 'ascend', id: p.id, x: Math.round(p.x), y: Math.round(p.y) });
        break;
      case 'nuke':
      case 'cluster':
      case 'rail':
      case 'flame':
        this.clearWeaponBuffs(p);
        p.buffs[type] = M.seconds;
        break;
      case 'snare':
        p.buffs.snare = Math.max(p.buffs.snare ?? 0, M.seconds);
        if (!silent) this.emit({ k: 'hazard', id: p.id, x: Math.round(pu.x), y: Math.round(pu.y), team: p.team, pu: type });
        return true;
      case 'swap':
        this.doSwap(p, pu, silent);
        return true;
      case 'orbital':
        this.callOrbital(p);
        break;
      case 'turret':
        this.deployTurrets(p);
        break;
      default:
        break;
    }
    emit();
    return true;
  },

  /** Las armas de cápsula se excluyen entre sí (también las de antes). */
  clearWeaponBuffs(p) {
    for (const t of ['laser', 'heavy', 'homing', 'mine', 'barrage', 'nova', 'ricochet', 'vortex', 'chain', 'gravity', ...MAYHEM_WEAPONS]) {
      if (p.buffs[t] !== undefined) p.buffs[t] = 0;
    }
  },

  /** Intercambio (trampa): te teletransporta al sitio de un rival al azar. */
  doSwap(p, pu, silent) {
    const others = this.list().filter((e) => e.id !== p.id && e.alive && areEnemies(this.mode, p, e));
    if (!silent) this.emit({ k: 'hazard', id: p.id, x: Math.round(pu.x), y: Math.round(pu.y), team: p.team, pu: 'swap' });
    if (!others.length) return;
    const e = others[Math.floor(this.rng() * others.length)];
    const from = { x: p.x, y: p.y };
    [p.x, p.y, e.x, e.y] = [e.x, e.y, p.x, p.y];
    [p.vx, p.vy, e.vx, e.vy] = [e.vx, e.vy, p.vx, p.vy];
    if (!silent) this.emit({ k: 'swap', id: p.id, other: e.id, ax: Math.round(from.x), ay: Math.round(from.y), bx: Math.round(p.x), by: Math.round(p.y) });
  },

  /** Ataque orbital: impactos marcados sobre los rivales (y alrededor). */
  callOrbital(p) {
    const O = MAYHEM.orbital;
    const targets = this.mode === 'arcade'
      ? (this.enemies ?? []).filter((e) => !e.down)
      : this.list().filter((e) => e.id !== p.id && e.alive && areEnemies(this.mode, p, e));
    for (let i = 0; i < O.strikes; i++) {
      const t = targets.length ? targets[i % targets.length] : null;
      const base = t ?? { x: p.x + (this.rng() - 0.5) * 900, y: p.y + (this.rng() - 0.5) * 900 };
      const spread = t ? O.near * (i < targets.length ? 0.2 : 1) : 120;
      this.addStrike(base.x + (this.rng() - 0.5) * 2 * spread, base.y + (this.rng() - 0.5) * 2 * spread, p.id, p.team, O.warn + i * 0.08);
    }
  },

  addStrike(x, y, owner, team, delay = MAYHEM.orbital.warn) {
    if (this.strikes.length >= MAYHEM.orbital.maxActive) return null;
    const s = { id: ++this.ids.strike, x: wrap(x, this.world.w), y: wrap(y, this.world.h), owner, team, left: delay, total: delay };
    this.strikes.push(s);
    return s;
  },

  deployTurrets(p) {
    const T = MAYHEM.turret;
    for (let i = 0; i < T.count; i++) {
      const mine = this.turrets.filter((t) => t.owner === p.id);
      if (mine.length >= T.maxPerOwner) this.turrets.splice(this.turrets.indexOf(mine[0]), 1);
      if (this.turrets.length >= T.maxActive) this.turrets.shift();
      const a = p.angle + Math.PI / 2 + i * Math.PI;
      this.turrets.push({
        id: ++this.ids.turret, owner: p.id, team: p.team,
        x: wrap(p.x + Math.cos(a) * 60, this.world.w), y: wrap(p.y + Math.sin(a) * 60, this.world.h),
        angle: p.angle, left: T.life, cd: 0.3 + i * 0.2,
      });
    }
  },

  /**
   * Disparo de las armas desmedidas (o de la ascensión). Devuelve el número
   * de balas, o null si no hay arma de Caos total activa.
   */
  fireMayhem(p) {
    const b = p.buffs;
    const kind = MAYHEM_WEAPONS.find((k) => (b[k] ?? 0) > 0);
    if (!kind) return null;
    const M = MAYHEM[kind];
    p.fireCd = M.cooldown;
    if (kind === 'rail') return this.fireRail(p);
    if (kind === 'flame') {
      const live = this.bullets.filter((x) => x.owner === p.id).length;
      if (live >= M.maxLive) return 0;
      const shot = spawnBullet(p, ++this.ids.bullet, (this.rng() - 0.5) * M.spread, this.world, { speed: M.speed * (0.85 + this.rng() * 0.3), life: M.life, damage: M.damage, radius: M.radius, kind: 'flame' });
      this.pushOwnBullet(p, shot);
      // Sin evento por llama (serían 20/s): uno cada 0.3 s basta para el sonido.
      if (this.time - (p.lastFlameEv ?? -1) > 0.3) {
        p.lastFlameEv = this.time;
        this.emit({ k: 'shoot', id: p.id, x: Math.round(shot.x), y: Math.round(shot.y), team: p.team, w: 'flame' });
      }
      return 1;
    }
    // Nuclear y racimo: proyectil que estalla al tocar algo o al agotarse.
    const shot = spawnBullet(p, ++this.ids.bullet, 0, this.world, { speed: M.speed, life: M.life, damage: 0, radius: M.shell, kind });
    shot.blast = { radius: M.radius, damage: M.damage, coverDamage: M.coverDamage, label: kind, noSelf: true };
    this.pushOwnBullet(p, shot);
    this.emit({ k: 'shoot', id: p.id, x: Math.round(shot.x), y: Math.round(shot.y), team: p.team, w: kind });
    return 1;
  },

  /** Saca la bala del casco si la nave es grande y aplica los multiplicadores. */
  pushOwnBullet(p, shot) {
    const scale = shipScale(p.buffs);
    if (scale > 1) {
      shot.x = wrap(shot.x + Math.cos(p.angle) * SHIP.radius * (scale - 1), this.world.w);
      shot.y = wrap(shot.y + Math.sin(p.angle) * SHIP.radius * (scale - 1), this.world.h);
    }
    if ((p.buffs.giant ?? 0) > 0) {
      shot.radius = (shot.radius ?? 3) * MAYHEM.giant.bulletScale;
      shot.damage = (shot.damage ?? 0) * MAYHEM.giant.bulletDamage;
      if (shot.blast) shot.blast = { ...shot.blast, radius: shot.blast.radius * 1.25 };
    }
    if ((p.buffs.ascend ?? 0) > 0 && shot.kind === 'ki') shot.damage = (shot.damage ?? 0) * MAYHEM.ascend.bulletDamage;
    this.bullets.push(shot);
  },

  /** Cañón riel: rayo instantáneo que atraviesa todo lo que hay en la línea. */
  fireRail(p) {
    const R = MAYHEM.rail;
    const scale = shipScale(p.buffs);
    const ax = p.x + Math.cos(p.angle) * SHIP.radius * scale;
    const ay = p.y + Math.sin(p.angle) * SHIP.radius * scale;
    const bx = ax + Math.cos(p.angle) * R.length;
    const by = ay + Math.sin(p.angle) * R.length;
    const width = R.width * ((p.buffs.giant ?? 0) > 0 ? 2 : 1);
    const damage = R.damage * ((p.buffs.giant ?? 0) > 0 ? MAYHEM.giant.bulletDamage : 1);
    // Copia "desenvuelta" de cada blanco: la más cercana al tramo del rayo.
    const near = (x, y) => {
      const { dx, dy } = torusDelta(ax, ay, x, y, this.world);
      return { x: ax + dx, y: ay + dy };
    };
    for (const e of this.list()) {
      if (e.id === p.id || !e.alive || !areEnemies(this.mode, p, e)) continue;
      const q = near(e.x, e.y);
      if (segDist(q.x, q.y, ax, ay, bx, by) <= this.shipRadius(e) + width) this.damagePlayer(e, damage, p.id, { x: e.x, y: e.y });
    }
    if (this.mode === 'arcade') {
      for (const e of [...(this.enemies ?? [])]) {
        const q = near(e.x, e.y);
        if (segDist(q.x, q.y, ax, ay, bx, by) <= (e.r ?? 16) + width) this.damageEnemy(e, damage, p.id, e);
      }
    }
    for (const a of [...this.asteroids]) {
      if (a.hp <= 0) continue;
      const q = near(a.x, a.y);
      if (segDist(q.x, q.y, ax, ay, bx, by) <= ASTEROID_SIZES[a.size].r + width) {
        a.hp -= damage;
        if (a.hp <= 0) this.destroyAsteroid(a, p.id, { byShot: true });
      }
    }
    this.emit({ k: 'rail', id: p.id, team: p.team, ax: Math.round(ax), ay: Math.round(ay), bx: Math.round(bx), by: Math.round(by), w: Math.round(width) });
    this.emit({ k: 'shoot', id: p.id, x: Math.round(ax), y: Math.round(ay), team: p.team, w: 'rail' });
    return 1;
  },

  /** Al estallar un racimo, suelta bombitas en estrella. */
  afterBlast(b, x, y) {
    if (b.kind !== 'cluster') return;
    const C = MAYHEM.cluster;
    for (let i = 0; i < C.bomblets; i++) {
      const a = (i / C.bomblets) * TAU + this.rng() * 0.4;
      const speed = C.bombletSpeed * (0.7 + this.rng() * 0.5);
      this.bullets.push({
        id: ++this.ids.bullet, owner: b.owner, team: b.team, x, y,
        vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
        life: C.bombletLife * (0.8 + this.rng() * 0.5), damage: 0, radius: 4, kind: 'bomblet',
        blast: { radius: C.bombletRadius, damage: C.bombletDamage, coverDamage: 60, label: 'bomblet', noSelf: true },
      });
    }
  },

  /** Paso de Caos total: efectos continuos, contactos, impactos, torretas y Director. */
  stepMayhem(dt) {
    const w = this.world;
    const players = this.list();
    for (const p of players) {
      if (!p.alive) continue;
      const b = p.buffs;
      if ((b.regen ?? 0) > 0) p.hp = Math.min(SHIP.maxHp, p.hp + MAYHEM.regen.perSecond * dt);
      if ((b.snare ?? 0) > 0) {
        const speed = Math.hypot(p.vx, p.vy);
        if (speed > MAYHEM.snare.maxSpeed) {
          p.vx *= MAYHEM.snare.maxSpeed / speed;
          p.vy *= MAYHEM.snare.maxSpeed / speed;
        }
      }
      // Contacto: estrella (aniquila), ascensión (golpe fuerte), gigante (aplasta).
      const star = (b.star ?? 0) > 0;
      const ascend = (b.ascend ?? 0) > 0;
      const giant = (b.giant ?? 0) > 0;
      if (star || ascend || giant) {
        const damage = star ? MAYHEM.star.contact : ascend ? MAYHEM.ascend.contact : MAYHEM.giant.crush;
        const every = star ? MAYHEM.star.hitEvery : ascend ? MAYHEM.ascend.hitEvery : MAYHEM.giant.crushEvery;
        const reachSelf = this.shipRadius(p);
        p.hitLog = p.hitLog ?? {};
        for (const e of players) {
          if (e.id === p.id || !e.alive || !areEnemies(this.mode, p, e)) continue;
          // El gigante no aplasta a otro gigante ni a un invencible.
          if (!star && !ascend && ((e.buffs.giant ?? 0) > 0 || isInvincible(e.buffs))) continue;
          if ((p.hitLog[`m${e.id}`] ?? 0) > this.time) continue;
          const { dx, dy } = torusDelta(p.x, p.y, e.x, e.y, w);
          const d = Math.hypot(dx, dy);
          if (d > reachSelf + this.shipRadius(e) + 2 || d < 1e-3) continue;
          p.hitLog[`m${e.id}`] = this.time + every;
          e.vx += (dx / d) * 420;
          e.vy += (dy / d) * 420;
          this.damagePlayer(e, damage, p.id, { x: e.x, y: e.y });
          this.emit({ k: 'ram', x: Math.round(e.x), y: Math.round(e.y), id: p.id, big: 1 });
        }
        if (this.mode === 'arcade') {
          for (const e of [...(this.enemies ?? [])]) {
            if ((p.hitLog[`me${e.id}`] ?? 0) > this.time) continue;
            if (torusDistance(p.x, p.y, e.x, e.y, w) > reachSelf + (e.r ?? 16)) continue;
            p.hitLog[`me${e.id}`] = this.time + every;
            this.damageEnemy(e, damage, p.id, e);
          }
        }
      }
      // Aura de la ascensión: onda que golpea todo alrededor.
      if (ascend && this.time >= (p.ascendPulse ?? 0)) {
        const A = MAYHEM.ascend;
        p.ascendPulse = this.time + A.pulseEvery;
        for (const e of players) {
          if (e.id === p.id || !e.alive || !areEnemies(this.mode, p, e)) continue;
          if (torusDistance(p.x, p.y, e.x, e.y, w) <= A.pulseRadius + this.shipRadius(e)) this.damagePlayer(e, A.pulseDamage, p.id, { x: e.x, y: e.y });
        }
        if (this.mode === 'arcade') this.blastEnemies(p.x, p.y, A.pulseRadius, A.pulseDamage, p.id);
        for (const a of [...this.asteroids]) {
          if (a.hp > 0 && torusDistance(p.x, p.y, a.x, a.y, w) <= A.pulseRadius + ASTEROID_SIZES[a.size].r) {
            a.hp -= A.pulseDamage;
            if (a.hp <= 0) this.destroyAsteroid(a, p.id, { byShot: true });
          }
        }
        this.emit({ k: 'aura', id: p.id, x: Math.round(p.x), y: Math.round(p.y), r: A.pulseRadius });
      }
    }
    this.stepStrikes(dt);
    this.stepTurrets(dt);
    if (this.mode === 'chaos') this.stepMayhemDirector(dt);
  },

  stepStrikes(dt) {
    if (!this.strikes.length) return;
    const O = MAYHEM.orbital;
    const keep = [];
    for (const s of this.strikes) {
      s.left -= dt;
      if (s.left > 0) { keep.push(s); continue; }
      // Impacto: misma explosión que las armas de área, sin auto-daño.
      this.boomerBlast({ owner: s.owner, team: s.team, kind: 'strike', blast: { radius: O.radius, damage: O.damage, coverDamage: 200, label: 'strike', noSelf: true } }, s.x, s.y);
    }
    this.strikes = keep;
  },

  stepTurrets(dt) {
    if (!this.turrets.length) return;
    const T = MAYHEM.turret;
    const keep = [];
    for (const t of this.turrets) {
      t.left -= dt;
      if (t.left <= 0) continue;
      const owner = this.getPlayer(t.owner);
      if (!owner) continue;
      keep.push(t);
      t.cd -= dt;
      // Blanco: el rival (o enemigo de Arcade) más cercano en rango.
      let target = null;
      let best = T.range;
      if (this.mode === 'arcade') {
        const e = this.nearestEnemy?.(t.x, t.y, T.range);
        if (e) target = e;
      } else {
        for (const e of this.list()) {
          if (e.id === t.owner || !e.alive || !areEnemies(this.mode, owner, e)) continue;
          const d = torusDistance(t.x, t.y, e.x, e.y, this.world);
          if (d < best) { best = d; target = e; }
        }
      }
      if (!target) continue;
      const { dx, dy } = torusDelta(t.x, t.y, target.x, target.y, this.world);
      t.angle = Math.atan2(dy, dx);
      if (t.cd > 0) continue;
      t.cd = T.fireEvery;
      if (this.bullets.length >= 400) continue;
      this.bullets.push({
        id: ++this.ids.bullet, owner: t.owner, team: t.team,
        x: wrap(t.x + Math.cos(t.angle) * 14, this.world.w), y: wrap(t.y + Math.sin(t.angle) * 14, this.world.h),
        vx: Math.cos(t.angle) * T.speed, vy: Math.sin(t.angle) * T.speed,
        life: T.range / T.speed + 0.1, damage: T.damage, radius: 3, kind: 'turret',
      });
      this.emit({ k: 'tshot', x: Math.round(t.x), y: Math.round(t.y), id: t.owner });
    }
    this.turrets = keep;
  },

  /** Director de Caos: un evento global cada ~40 s (con aviso). */
  stepMayhemDirector(dt) {
    const E = MAYHEM_EVENTS;
    this.mayhemClock += dt;
    if (this.mayhemPending) {
      this.mayhemPending.left -= dt;
      if (this.mayhemPending.left <= 0) {
        this.runMayhemEvent(this.mayhemPending.type);
        this.mayhemPending = null;
      }
      return;
    }
    if (this.mayhemClock < this.mayhemNext) return;
    this.mayhemNext = this.mayhemClock + E.every;
    // Rota los eventos en orden aleatorio sin repetir hasta agotar la lista.
    const type = E.types[(this.mayhemEventIdx + Math.floor(this.rng() * 2)) % E.types.length];
    this.mayhemEventIdx += 1;
    this.mayhemPending = { type, left: E.warn };
    this.emit({ k: 'mayhem', t: type, s: E.warn, warn: 1 });
  },

  runMayhemEvent(type) {
    const E = MAYHEM_EVENTS;
    const w = this.world;
    this.emit({ k: 'mayhem', t: type });
    if (type === 'meteors') {
      for (let i = 0; i < E.meteors; i++) {
        const a = this.spawnAsteroid(0, this.rng() * w.w, this.rng() * w.h);
        if (!a) continue;
        const dir = this.rng() * TAU;
        const speed = 220 + this.rng() * 140;
        a.vx = Math.cos(dir) * speed;
        a.vy = Math.sin(dir) * speed;
      }
    } else if (type === 'loot') {
      for (let i = 0; i < E.loot; i++) {
        if (this.pickups.length >= POWERUP.chaosMaxActive + 12) break;
        const at = this.ambientDropPoint();
        const pu = this.spawnPickup(at.x, at.y, pickChaosPowerup(this.rng, { noHazards: true }));
        if (this.rng() < 0.3) pu.golden = true;
      }
    } else if (type === 'frenzy') {
      for (const p of this.list()) {
        if (!p.alive) continue;
        p.buffs.rapid = Math.max(p.buffs.rapid, E.frenzySeconds);
        p.buffs.spread = Math.max(p.buffs.spread, E.frenzySeconds);
      }
    } else if (type === 'bombard') {
      const alive = this.list().filter((p) => p.alive);
      for (let i = 0; i < E.bombardStrikes; i++) {
        const t = alive.length && this.rng() < 0.6 ? alive[Math.floor(this.rng() * alive.length)] : null;
        const x = t ? t.x + (this.rng() - 0.5) * 300 : this.rng() * w.w;
        const y = t ? t.y + (this.rng() - 0.5) * 300 : this.rng() * w.h;
        this.addStrike(x, y, null, null, MAYHEM.orbital.warn + this.rng() * 1.5);
      }
    }
  },

  /** Bloque aditivo del snapshot. */
  mayhemSnapshot() {
    if (!this.fullArsenal) return null;
    return {
      st: this.strikes.map((s) => [r2(s.x), r2(s.y), r2(s.left), r2(s.total)]),
      tu: this.turrets.map((t) => [r2(t.x), r2(t.y), r2(t.angle), t.owner, r2(t.left)]),
      ev: this.mayhemPending ? [this.mayhemPending.type, r2(this.mayhemPending.left)] : null,
    };
  },

  /** Velocidad por las cápsulas de cuerpo (se multiplica con sobremarcha). */
  mayhemSpeedFactor(p) {
    return mayhemSpeed(p.buffs);
  },
};

export { MAYHEM_BUFFS };
