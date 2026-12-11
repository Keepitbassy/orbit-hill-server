// Orbit Hill — render Canvas 2D con estética arcade vectorial neón.
//
// El mundo y la colina llegan del servidor (fuente de verdad) y se guardan por
// instancia: las constantes compartidas solo se usan como respaldo inicial y
// NUNCA se mutan, así que varias partidas con arenas distintas conviven.
//
// Dos modos de cámara, independientes del input:
//   · 'overview' → toda la arena en pantalla (sin minimapa).
//   · 'follow'   → seguimiento suave con zoom y minimapa (escritorio y móvil).
//
// Capa táctica (prototipo): coberturas estáticas destruibles, naves derribadas
// con rescate y perdigones de plasma. Todo se pinta respetando el pipeline
// toroidal por tiles y se activa únicamente si la vista trae `tactical: true`.

import { WORLD, HILL, TEAM_COLORS, ASTEROID_SIZES, SHIP, powerupInfo, POWERUP } from '/shared/constants.js';
import { sniperSight } from '/shared/arsenal.js';
import { coverContact } from '/shared/battlefield.js';
import { TACTICAL } from '/shared/tactical.js';
import { asteroidShape } from '/shared/physics.js';
import { drawMuzzleFlash, makeStarfield } from './fx.js';
import { DEFAULT_ZOOM } from './camera-options.js';
import { hillTarget, hillTimerText } from './worldview.js';
import { dashState } from './tactical-client.js';
import {
  ZERO_INSET,
  edgePointer,
  followCamera,
  followView,
  overviewView,
  screenPoint,
  worldPoint,
  wrappedDelta,
} from './camera.js';
// Capa visual del prototipo táctico (coberturas, derribos, plasma). El perfil
// se activa SOLO con `view.tactical`: el renderer nunca lo deduce del modo.
import {
  TACTICAL_STYLE,
  WEAPON_STYLE,
  collectCovers,
  drawCovers,
  drawCross,
  drawDownedShip,
  drawPlasmaBullet,
  downedBadgeLabel,
  panelPath,
  tacticalOn,
  tacticalPlayer,
  weaponKind,
} from './tactical-render.js';
// Capa visual de la Ciudadela: pisos/plazas, weapon pads, humo con ocultación,
// retícula de apuntado y muros del minimapa. Se activa con `view.battlefield`.
import {
  battlefieldOn,
  collectSmokes,
  layoutCovers,
  layoutPads,
  layoutZones,
  drawAimReticle,
  drawFloorZones,
  drawMinimapPads,
  drawMinimapSmokes,
  drawMinimapWalls,
  drawSmokes,
  drawWeaponPads,
  hiddenBySmoke,
} from './battlefield-render.js';
// Cascos de los modelos cosméticos (catálogo de shared/ships.js): misma física,
// silueta distinta, y un solo sitio para la geometría del casco.
import { drawHullThruster, drawShipHull } from './ship-models.js';
import { GUARDIANA_THRUSTERS, drawGuardianaHull, guardianaTexture } from './guardiana-sprites.js';
import { drawSpriteLayer, neonHull, selectHullSprite } from './sprite-hulls.js';
import { MAYHEM, shipScale } from '/shared/mayhem.js';

const TAU = Math.PI * 2;
const shapeCache = new Map();

function rockShape(seed, id) {
  if (!shapeCache.has(id)) shapeCache.set(id, asteroidShape((seed + id * 977) >>> 0));
  return shapeCache.get(id);
}

function makeIdleRocks(world, count) {
  const rocks = [];
  for (let i = 0; i < count; i++) {
    rocks.push({
      id: 900 + i,
      x: Math.random() * world.w,
      y: Math.random() * world.h,
      size: Math.floor(Math.random() * 3),
      angle: Math.random() * TAU,
      spin: (Math.random() - 0.5) * 0.9,
      vx: (Math.random() - 0.5) * 40,
      vy: (Math.random() - 0.5) * 40,
    });
  }
  return rocks;
}

/**
 * Tramos de un rayo en un mundo toroidal: desde (ox,oy), dirección unitaria
 * (ux,uy) y largo `len`, partido en cada borde y continuado por el opuesto.
 */
function wrappedPieces(ox, oy, ux, uy, len, W, H) {
  const out = [];
  let x = ((ox % W) + W) % W;
  let y = ((oy % H) + H) % H;
  let left = len;
  for (let guard = 0; guard < 8 && left > 1e-6; guard++) {
    const tx = ux > 1e-9 ? (W - x) / ux : ux < -1e-9 ? -x / ux : Infinity;
    const ty = uy > 1e-9 ? (H - y) / uy : uy < -1e-9 ? -y / uy : Infinity;
    const step = Math.min(left, tx, ty);
    const nx = x + ux * step;
    const ny = y + uy * step;
    out.push([x, y, nx, ny]);
    left -= step;
    x = step === tx ? (ux > 0 ? 0 : W) : nx;
    y = step === ty ? (uy > 0 ? 0 : H) : ny;
  }
  return out;
}

export class Renderer {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.dpr = 1;
    this.quality = 0;
    this.graphicsStyle = 'classic';
    this.guardianaTextures = null;
    this.neonTextures = null;
    this.hullScales = {};
    this.cull = null;
    this.world = { w: opts.world?.w ?? WORLD.w, h: opts.world?.h ?? WORLD.h };
    this.hill = {
      x: HILL.x,
      y: HILL.y,
      r: HILL.radius,
      remaining: null,
      nextX: null,
      nextY: null,
      ...(opts.hill ?? {}),
    };
    this.cameraMode = opts.cameraMode ?? 'overview';
    this.zoom = opts.zoom ?? DEFAULT_ZOOM;
    this.inset = { ...ZERO_INSET };
    this.camera = null;
    this.cameraCenter = null;
    this.cameraId = null;
    this.cameraAlive = false;
    this.cameraTracking = false;
    // Última posición propia conocida: si el snapshot deja de listar la nave
    // (derribo/muerte), la cámara se queda ahí en vez de pasearse.
    this.lastSelf = null;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.viewWidth = 1;
    this.viewHeight = 1;
    this.tactical = false;
    this.covers = [];
    // Capa Ciudadela (pisos, pads, humo) y nave propia de referencia.
    this.citadel = false;
    this.zones = [];
    this.pads = [];
    this.smokes = [];
    this.selfId = null;
    this.me = null;
    // Cooldown de sala del snapshot (0 = evasión sin espera). El fallback
    // legacy es el 2,6 s del contrato.
    this.dashCooldown = TACTICAL.dash.cooldown;
    this.stars = makeStarfield(this.world, 240);
    this.idleRocks = makeIdleRocks(this.world, 12);
    this.time = 0;
    this.readInsets();
    this.resize();
  }

  /** Área segura (notch/isla dinámica) leída de las variables CSS. */
  readInsets() {
    if (typeof getComputedStyle !== 'function') return;
    try {
      const style = getComputedStyle(document.documentElement);
      const px = (name) => parseFloat(style.getPropertyValue(name)) || 0;
      // --hud-reserve-*: franjas que la interfaz ocupa (modo TV) y que la arena
      // completa no debe pisar.
      this.inset = {
        top: px('--safe-top') + px('--hud-reserve-top'),
        right: px('--safe-right') + px('--hud-reserve-right'),
        bottom: px('--safe-bottom') + px('--hud-reserve-bottom'),
        left: px('--safe-left') + px('--hud-reserve-left'),
      };
    } catch {
      this.inset = { ...ZERO_INSET };
    }
  }

  /**
   * Adopta el mundo/colina del servidor. Si cambia el tamaño se regeneran el
   * fondo y el estado de cámara: nunca se interpola entre mundos distintos.
   */
  setWorld(world, hill) {
    if (world && Number(world.w) > 0 && Number(world.h) > 0 &&
      (Number(world.w) !== this.world.w || Number(world.h) !== this.world.h)) {
      this.world = { w: Number(world.w), h: Number(world.h) };
      this.stars = makeStarfield(this.world, 240);
      this.idleRocks = makeIdleRocks(this.world, 12);
      this.resetCamera();
      this.resize();
    }
    if (hill) this.hill = { ...hill };
  }

  /** Copia del servidor; el renderer jamás la modifica. */
  getHill(view) {
    return view?.hill ?? this.hill;
  }

  resetCamera() {
    this.cameraCenter = null;
    this.cameraId = null;
    this.cameraAlive = false;
    this.cameraTracking = false;
    this.lastSelf = null;
  }

  setCameraMode(mode) {
    if (mode === this.cameraMode) return;
    this.cameraMode = mode;
    this.resetCamera();
    this.resize();
  }

  setZoom(zoom) {
    this.zoom = zoom;
  }

  /** Fondo animado del menú (sin partida activa). */
  drawIdleHome(dt = 0.016) {
    const { ctx } = this;
    this.time += dt;
    const cam = overviewView(this.viewWidth, this.viewHeight, this.world, { inset: this.inset });
    this.camera = cam;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#04060d';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.applyTile(ctx, cam, { x: 0, y: 0 }, { x: 0, y: 0 });

    this.drawBackground(ctx);
    for (const r of this.idleRocks) {
      r.x = (r.x + r.vx * dt + this.world.w) % this.world.w;
      r.y = (r.y + r.vy * dt + this.world.h) % this.world.h;
      r.angle += r.spin * dt;
    }
    this.drawAsteroids(ctx, { asteroids: this.idleRocks, seed: 7 });
    this.drawHill(ctx, { hillStatus: 'idle', hill: this.hill });
    for (const team of ['cyan', 'coral']) {
      const t = this.time * (team === 'cyan' ? 0.5 : -0.4);
      const orbit = this.world.w * (team === 'cyan' ? 0.17 : 0.23);
      const ship = {
        id: team,
        team,
        x: this.hill.x + Math.cos(t) * orbit,
        y: this.hill.y + Math.sin(t * 0.9) * (this.world.h * 0.16),
        angle: t + Math.PI / 2,
        hp: SHIP.maxHp,
        alive: true,
        protected: 0,
        name: '',
        thrusting: true,
      };
      this.drawShip(ctx, ship, false);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  resize() {
    const dpr = Math.min(this.maxDpr ?? 2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
    const cssW = this.canvas.clientWidth || (typeof innerWidth === 'number' ? innerWidth : 1280);
    const cssH = this.canvas.clientHeight || (typeof innerHeight === 'number' ? innerHeight : 720);
    this.dpr = dpr;
    this.canvas.width = Math.floor(cssW * dpr);
    this.canvas.height = Math.floor(cssH * dpr);
    this.viewWidth = cssW;
    this.viewHeight = cssH;
    this.readInsets();
    this.camera = this.cameraMode === 'follow'
      ? followView(cssW, cssH, this.cameraCenter ?? { x: this.world.w / 2, y: this.world.h / 2 }, this.world, { zoom: this.zoom, inset: this.inset })
      : overviewView(cssW, cssH, this.world, { inset: this.inset });
    this.scale = this.camera.scale;
    this.offsetX = this.camera.x;
    this.offsetY = this.camera.y;
  }

  /** Pantalla (CSS px) -> coordenadas del mundo con la cámara activa. */
  toWorld(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (this.camera) return worldPoint(this.camera, this.world, clientX - rect.left, clientY - rect.top);
    return {
      x: (clientX - rect.left - this.offsetX) / this.scale,
      y: (clientY - rect.top - this.offsetY) / this.scale,
    };
  }

  /** ¿Un círculo (x, y, r) del mundo asoma en la copia que se está dibujando? */
  vis(x, y, r = 60) {
    const c = this.cull;
    return !c || (x + r >= c.l && x - r <= c.r && y + r >= c.t && y - r <= c.b);
  }

  /**
   * Calidad gráfica: 0 = completa, 1 = sin sombras difusas (shadowBlur es lo
   * más caro del canvas), 2 = además menos partículas, sin mezcla aditiva y
   * resolución 1.5x en pantallas Retina.
   * Se aplica en el propio contexto para cubrir TODOS los módulos de dibujo.
   */
  setQuality(level) {
    const q = Math.max(0, Math.min(2, level | 0));
    if (q === this.quality) return;
    this.quality = q;
    // Calidad baja: en Retina se dibuja a 1.5x en vez de 2x (~44% menos píxeles).
    const maxDpr = q >= 2 ? 1.5 : 2;
    if (maxDpr !== (this.maxDpr ?? 2)) {
      this.maxDpr = maxDpr;
      if (this.canvas?.clientWidth) this.resize();
    }
    const ctx = this.ctx;
    if (!this.nativeShadow) {
      const proto = Object.getPrototypeOf(ctx);
      const d = Object.getOwnPropertyDescriptor(proto, 'shadowBlur')
        ?? Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'shadowBlur');
      if (!d?.set) return;
      this.nativeShadow = d;
      const self = this;
      Object.defineProperty(ctx, 'shadowBlur', {
        configurable: true,
        get() { return d.get.call(ctx); },
        set(v) { d.set.call(ctx, self.quality > 0 ? 0 : v); },
      });
    }
    ctx.shadowBlur = 0;
  }

  applyTile(ctx, camera, tile, shake) {
    const dpr = this.dpr;
    ctx.setTransform(
      camera.scale * dpr,
      0,
      0,
      camera.scale * dpr,
      (camera.x + tile.x * camera.scale + shake.x) * dpr,
      (camera.y + tile.y * camera.scale + shake.y) * dpr,
    );
  }

  computeCamera(view, opts, dt) {
    const width = this.viewWidth;
    const height = this.viewHeight;
    if (this.cameraMode !== 'follow') {
      this.resetCamera();
      return overviewView(width, height, this.world, { inset: this.inset });
    }
    const center = { x: this.world.w / 2, y: this.world.h / 2 };
    const me = view?.players?.find((p) => p.id === opts.selfId) ?? null;
    // La nave derribada sigue siendo un objetivo válido: la cámara acompaña el
    // cuerpo caído (y su rescate) en vez de soltarse al perder `alive`.
    const tracking = !!me && (me.alive || me.downed === true);
    if (tracking) this.lastSelf = { x: me.x, y: me.y };
    const target = me ?? this.lastSelf ?? this.cameraCenter ?? center;
    const snap = this.cameraId !== opts.selfId || (tracking && !this.cameraTracking);
    this.cameraCenter = followCamera(this.cameraCenter, target, this.world, dt, snap);
    this.cameraId = opts.selfId;
    this.cameraAlive = !!me?.alive;
    this.cameraTracking = tracking;
    return followView(width, height, this.cameraCenter, this.world, { zoom: this.zoom, inset: this.inset });
  }

  draw(view, opts = {}) {
    const { ctx } = this;
    const dt = opts.dt ?? 0.016;
    if (opts.camera?.mode) this.cameraMode = opts.camera.mode;
    if (opts.camera?.zoom) this.zoom = opts.camera.zoom;
    this.time += dt;
    if (view?.world) this.setWorld(view.world, view.hill);
    else if (view?.hill) this.setWorld(null, view.hill);
    // Cooldown autoritativo de la sala: el dial NUNCA divide por la constante
    // legacy cuando el servidor anuncia 0; dashState sanea el campo.
    this.dashCooldown = view?.dashCooldown ?? TACTICAL.dash.cooldown;

    const camera = this.computeCamera(view, opts, dt);
    this.camera = camera;
    this.scale = camera.scale;
    this.offsetX = camera.x;
    this.offsetY = camera.y;
    const koth = (view?.mode ?? 'koth') === 'koth';
    const shake = opts.shake ?? { x: 0, y: 0 };
    // Perfil táctico y coberturas: se normalizan UNA vez por frame y se reusan
    // en todas las copias toroidales (mismo pipeline que asteroides y naves).
    this.tactical = tacticalOn(view);
    // La red manda las coberturas vivas (con su hp); si la vista no las trae,
    // el renderer reconstruye el mapa determinista y las pinta enteras.
    const coverSource = Array.isArray(view?.covers) ? view.covers : layoutCovers(view);
    this.covers = this.tactical ? collectCovers({ covers: coverSource }, TACTICAL) : [];
    // Capa Ciudadela: pisos, weapon pads y humo. El snapshot NO trae la
    // geometría del mapa (zonas y pads se derivan y se cachean una vez por
    // arena/semilla); el humo sí es estado vivo. Todo se normaliza una vez por
    // frame y se reusa en cada copia toroidal.
    this.citadel = this.tactical && battlefieldOn(view);
    this.zones = this.citadel ? layoutZones(view) : [];
    this.pads = this.citadel ? layoutPads(view) : [];
    this.smokes = this.citadel ? collectSmokes(view) : [];
    // Nave propia: referencia para la ocultación por humo (niebla visual).
    this.selfId = opts.selfId ?? null;
    this.me = view?.players?.find((p) => p.id === opts.selfId) ?? null;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#04060d';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    const multi = camera.tiles.length > 1;
    for (const tile of camera.tiles) {
      this.applyTile(ctx, camera, tile, shake);
      // Recorte por copia: en el seguimiento toroidal hay hasta 4 copias del
      // mundo y casi todo cae fuera de la pantalla en la mayoría de ellas.
      const b = camera.bounds;
      this.cull = multi && b
        ? { l: b.left - tile.x, r: b.right - tile.x, t: b.top - tile.y, b: b.bottom - tile.y }
        : null;
      this.drawBackground(ctx);
      // Suelo de la Ciudadela: por debajo de todo (colina, muros, naves).
      if (this.zones.length) drawFloorZones(ctx, this.zones, { time: this.time, scale: camera.scale });
      if (koth) {
        this.drawHill(ctx, view);
        // Etiquetas por copia: si la colina asoma por un tile vecino, su chip y
        // su fantasma salen en la misma copia (lo que quede fuera lo recorta el canvas).
        this.drawHillLabels(ctx, view);
      }
      if (this.covers.length) drawCovers(ctx, this.covers, { time: this.time, fallback: TACTICAL });
      if (view.sniperMap) this.drawNebulaGlass(ctx, view.sniperMap);
      // Weapon pads sobre el suelo y bajo las naves (las naves pasan por encima).
      if (this.pads.length) drawWeaponPads(ctx, this.pads, { time: this.time, scale: camera.scale });
      this.drawAsteroids(ctx, view);
      this.drawMapFx(ctx, view);
      this.drawArcade(ctx, view);
      this.drawVortices(ctx, view);
      this.drawMayhem(ctx, view);
      this.drawPickups(ctx, view);
      this.drawBullets(ctx, view);
      this.drawTrails(ctx, view);
      this.drawDecoys(ctx, view);
      this.drawSniperSights(ctx, view, opts.selfId, opts.isLocal, opts.hitFeedback);
      this.drawShips(ctx, view, opts);
      this.drawGuideSights(ctx, view, opts);
      this.drawLightning(ctx, view);
      opts.particles?.draw(ctx, this.cull, this.quality);
      this.drawFloaters(ctx, view);
      // Nebulosa (Francotiradores): por encima de las naves; las nuestras se
      // adivinan debajo como fantasma, las rivales ni se dibujan.
      if (view.sniperMap) this.drawNebulaFog(ctx, view.sniperMap);
      // Humo AL FINAL: es niebla que tapa naves, etiquetas y balas de verdad.
      if (this.smokes.length) {
        const fog = this.cull ? this.smokes.filter((m) => this.vis(m.x, m.y, (m.r ?? 140) + 30)) : this.smokes;
        if (fog.length) drawSmokes(ctx, fog, { time: this.time, scale: camera.scale });
      }

      // Marco del campo
      ctx.save();
      ctx.strokeStyle = 'rgba(120, 200, 255, 0.18)';
      ctx.lineWidth = 2 / camera.scale;
      ctx.strokeRect(0, 0, this.world.w, this.world.h);
      ctx.restore();
    }

    // HUD del juego en espacio de pantalla.
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const me = this.me;
    if (camera.mode === 'follow') {
      this.drawMinimap(ctx, view, me, opts);
      if (koth) this.drawHillPointer(ctx, view);
      if (this.tactical) this.drawDownedPointers(ctx, view, me);
    }
    if (view?.phase === 'countdown' && view.countdown > 0) this.drawCountdown(ctx, view);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  drawBackground(ctx) {
    // Rejilla tenue + estrellas con parpadeo (paralaje ligero).
    ctx.save();
    ctx.strokeStyle = 'rgba(63, 242, 255, 0.045)';
    ctx.lineWidth = 1;
    const step = Math.max(40, this.world.w / 15);
    const stepY = Math.max(40, this.world.h / 15);
    ctx.beginPath();
    for (let x = 0; x <= this.world.w; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, this.world.h);
    }
    for (let y = 0; y <= this.world.h; y += stepY) {
      ctx.moveTo(0, y);
      ctx.lineTo(this.world.w, y);
    }
    ctx.stroke();

    for (const s of this.stars) {
      const tw = 0.55 + 0.45 * Math.sin(this.time * 1.7 + s.tw);
      ctx.globalAlpha = 0.28 + tw * 0.5 * s.depth;
      ctx.fillStyle = s.depth > 0.7 ? '#cfe9ff' : '#7fa8d8';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  drawHill(ctx, view) {
    const hill = this.getHill(view);
    const status = view.hillStatus ?? 'idle';
    const color =
      status === 'cyan' ? TEAM_COLORS.cyan : status === 'coral' ? TEAM_COLORS.coral : status === 'contested' ? '#ffd166' : '#6f86ad';
    const pulse = 1 + Math.sin(this.time * (status === 'contested' ? 7 : 2.4)) * 0.02;

    ctx.save();
    ctx.translate(hill.x, hill.y);

    // Relleno suave
    const grad = ctx.createRadialGradient(0, 0, hill.r * 0.15, 0, 0, hill.r);
    grad.addColorStop(0, hexA(color, status === 'idle' ? 0.05 : 0.16));
    grad.addColorStop(0.75, hexA(color, status === 'idle' ? 0.02 : 0.07));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, hill.r * pulse, 0, TAU);
    ctx.fill();

    // Anillos
    ctx.strokeStyle = hexA(color, 0.75);
    ctx.lineWidth = 2.4;
    ctx.shadowColor = color;
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(0, 0, hill.r * pulse, 0, TAU);
    ctx.stroke();

    ctx.shadowBlur = 8;
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = hexA(color, 0.32);
    for (let i = 1; i <= 3; i++) {
      const r = (hill.r / 4) * i;
      ctx.beginPath();
      ctx.arc(0, 0, r * (i === 3 ? pulse : 1), 0, TAU);
      ctx.stroke();
    }

    // Marcas giratorias
    ctx.shadowBlur = 12;
    ctx.lineWidth = 3;
    ctx.strokeStyle = hexA(color, 0.85);
    const spin = this.time * 0.35;
    for (let i = 0; i < 4; i++) {
      const a = spin + (i * TAU) / 4;
      ctx.beginPath();
      ctx.arc(0, 0, hill.r + 10, a, a + 0.22);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Temporizador de la colina sobre la propia colina y aviso de transición:
   * en los últimos 5 s se dibuja la próxima ubicación con un anillo fantasma y
   * un puente punteado por el camino corto del torus.
   * El radio visible es hill.r (unidades de mundo del servidor); HILL.radius
   * solo actúa como respaldo cuando el mensaje no lo trae.
   */
  drawHillLabels(ctx, view) {
    const hill = this.getHill(view);
    const target = hillTarget(hill);
    const warning = target.next;
    // Tamaño en unidades de mundo equivalente a ~12 px CSS a cualquier escala:
    // el chip es legible en arena completa y en zoom "Muy cerca".
    const scale = Math.max(this.scale || 1, 0.05);
    const world = this.world;
    const fontSize = 12 / scale;
    const chipW = fontSize * 11;
    const chipH = fontSize * 1.9;
    const accent = warning ? '#ffd166' : '#9fd8ff';
    const alpha = warning ? 0.55 + 0.45 * Math.abs(Math.sin(this.time * 7)) : 0.9;
    // Copia corta del destino: en el torus el salto puede cruzar el borde.
    const ghostX = hill.x + wrappedDelta(hill.x, target.x, world.w);
    const ghostY = hill.y + wrappedDelta(hill.y, target.y, world.h);

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (warning) {
      ctx.setLineDash([fontSize * 0.6, fontSize * 0.5]);
      ctx.strokeStyle = hexA('#ffd166', 0.85);
      ctx.lineWidth = 2.5 / scale;
      ctx.beginPath();
      ctx.moveTo(hill.x, hill.y);
      ctx.lineTo(ghostX, ghostY);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ghostX, ghostY, hill.r, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = hexA('#ffd166', 0.06);
      ctx.beginPath();
      ctx.arc(ghostX, ghostY, hill.r, 0, TAU);
      ctx.fill();

      ctx.font = `700 ${fontSize * 0.9}px ui-monospace, Menlo, monospace`;
      ctx.fillStyle = hexA('#ffe6a8', alpha);
      ctx.fillText('PRÓXIMA COLINA', ghostX, ghostY - hill.r - fontSize);
    }

    // Chip con el nombre y el temporizador, encima de la colina actual.
    const label = hillTimerText(hill);
    const x = hill.x;
    const y = hill.y - hill.r - chipH - (warning ? fontSize * 1.6 : 0);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(4, 8, 18, 0.72)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x - chipW / 2, y - chipH / 2, chipW, chipH, chipH / 2);
    else ctx.rect(x - chipW / 2, y - chipH / 2, chipW, chipH);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5 / scale;
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.font = `700 ${fontSize}px ui-monospace, Menlo, monospace`;
    ctx.fillText(label === 'COLINA FIJA' ? 'COLINA · FIJA' : label, x, y + 1);
    ctx.restore();
  }

  /** Puntero al borde cuando la colina (o su próxima ubicación) queda fuera. */
  drawHillPointer(ctx, view) {
    const hill = this.getHill(view);
    const target = hillTarget(hill);
    const pointer = edgePointer(this.camera, this.world, target.x, target.y, 46, this.inset);
    if (!pointer.beyond) return;
    const warning = target.next;
    const color = warning ? '#ffd166' : '#3ff2ff';
    ctx.save();
    ctx.translate(pointer.x, pointer.y);
    ctx.rotate(pointer.angle);
    ctx.strokeStyle = color;
    ctx.fillStyle = hexA(color, 0.22);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(9, 0);
    ctx.lineTo(-7, -7);
    ctx.lineTo(-7, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '700 10px ui-monospace, Menlo, monospace';
    ctx.fillStyle = warning ? '#ffe6a8' : '#b8f9ff';
    ctx.fillText(warning ? 'NUEVA COLINA' : 'COLINA', pointer.x, pointer.y + 20);
    if (hill.remaining !== null && hill.remaining !== undefined) {
      ctx.fillStyle = hexA(warning ? '#ffd166' : '#3ff2ff', 0.9);
      ctx.font = '600 9px ui-monospace, Menlo, monospace';
      ctx.fillText(hillTimerText(hill), pointer.x, pointer.y + 32);
    }
    ctx.restore();
  }

  /**
   * Minimapa. En móvil va arriba a la izquierda (nunca bajo el joystick); en
   * escritorio, abajo a la derecha, con el panel de jugadores colapsado desde
   * CSS para no taparlo. Marca la próxima colina en los últimos 5 s.
   */
  drawMinimap(ctx, view, me, opts = {}) {
    const world = this.world;
    const inset = this.inset;
    const touch = opts.chrome?.touch === true;
    const portrait = this.viewHeight >= this.viewWidth;
    const mw = Math.round(Math.max(84, Math.min(132, Math.min(this.viewWidth, this.viewHeight) * 0.34)));
    const mh = Math.round(Math.max(56, mw * (world.h / world.w)));
    const x = touch ? 12 + inset.left : Math.max(12, this.viewWidth - mw - 18 - inset.right);
    const y = touch
      ? (portrait ? 132 : 74) + inset.top
      : Math.max(12, this.viewHeight - mh - 18 - inset.bottom);

    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(4, 8, 18, 0.34)';
    ctx.fillRect(0, 0, mw, mh);
    ctx.strokeStyle = 'rgba(180, 220, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0, 0, mw, mh);

    const sx = mw / world.w;
    const sy = mh / world.h;
    const koth = (view?.mode ?? 'koth') === 'koth';

    // Todo el interior se recorta al recuadro: nada se sale del minimapa.
    ctx.beginPath();
    ctx.rect(0, 0, mw, mh);
    ctx.clip();

    if (view?.sniperMap) {
      ctx.fillStyle = 'rgba(130, 90, 210, 0.35)';
      for (const f of view.sniperMap.fog) {
        ctx.beginPath();
        ctx.ellipse(f.x * sx, f.y * sy, Math.max(2, f.r * sx), Math.max(2, f.r * sy), 0, 0, TAU);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(200, 245, 255, 0.8)';
      for (const g of view.sniperMap.glass) {
        ctx.fillRect((g.x - g.w / 2) * sx, (g.y - g.h / 2) * sy, Math.max(1, g.w * sx), Math.max(1, g.h * sy));
      }
    }

    if (koth) {
      const hill = this.getHill(view);
      const target = hillTarget(hill);
      const hx = hill.x * sx;
      const hy = hill.y * sy;
      ctx.strokeStyle = '#3ff2ff';
      ctx.beginPath();
      ctx.arc(hx, hy, Math.max(3, hill.r * sx), 0, TAU);
      ctx.stroke();
      ctx.fillStyle = 'rgba(63, 242, 255, 0.14)';
      ctx.fill();
      if (target.next) {
        // Destino anunciado: punteado + flecha desde la colina actual.
        const tx = target.x * sx;
        const ty = target.y * sy;
        ctx.strokeStyle = '#ffd166';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(tx, ty, Math.max(3, hill.r * sx), 0, TAU);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#ffd166';
        ctx.beginPath();
        ctx.arc(tx, ty, 2.6, 0, TAU);
        ctx.fill();
      }
    }

    // Coberturas del prototipo táctico: muros rectangulares de la Ciudadela y
    // puntos gris azulado para las placas hexagonales legacy.
    const tactical = tacticalOn(view);
    if (tactical) {
      const covers = this.covers?.length ? this.covers : collectCovers(view, TACTICAL);
      drawMinimapWalls(ctx, covers, { sx, sy, color: TACTICAL_STYLE.minimapCover });
    }
    // Weapon pads y humo: marcadores pequeños, nunca por encima de las naves.
    if (this.pads?.length) drawMinimapPads(ctx, this.pads, { sx, sy });
    if (this.smokes?.length) drawMinimapSmokes(ctx, this.smokes, { sx, sy });

    // Rectángulo de la vista (orienta en arena grande). Siempre cabe en el
    // recuadro (el seguimiento nunca muestra más que el mundo), pero puede
    // quedar descentrado: se dibuja también en las copias envolventes.
    if (this.camera && this.viewWidth > 0) {
      const vw = (this.viewWidth / this.camera.scale) * sx;
      const vh = (this.viewHeight / this.camera.scale) * sy;
      const cx = this.cameraCenter ? this.cameraCenter.x * sx : mw / 2;
      const cy = this.cameraCenter ? this.cameraCenter.y * sy : mh / 2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.setLineDash([2, 2]);
      for (const dx of [-mw, 0, mw]) {
        for (const dy of [-mh, 0, mh]) {
          ctx.strokeRect(cx - vw / 2 + dx, cy - vh / 2 + dy, vw, vh);
        }
      }
      ctx.setLineDash([]);
    }

    // Arcade 2.0: enemigos en rojo y jefes en grande.
    for (const e of view?.arcade?.enemies ?? []) {
      if (e.down || e.type === 'weak' || e.type === 'turret') continue;
      const big = e.type === 'colossus' || e.type === 'mothership' || e.type === 'twin';
      ctx.fillStyle = big ? '#ffb347' : '#ff5a4e';
      ctx.beginPath();
      ctx.arc(e.x * sx, e.y * sy, big ? 4.5 : 1.6, 0, TAU);
      ctx.fill();
    }
    for (const player of view?.players ?? []) {
      const self = player.id === me?.id;
      // PRIMERA marca: el humo tapa al enemigo antes de cualquier indicador
      // (cruz de derribo, punto, insignia). Los aliados derribados NO se
      // ocultan: su cruz es el aviso de rescate.
      if (this.smokeHides(player, self)) continue;
      // Derribado: cruz (aliado y propia) para distinguirlo de un muerto, que
      // no se pinta.
      if (player.downed === true) {
        const color = self ? '#ffffff' : player.color ?? TEAM_COLORS[player.team] ?? '#9fc4ff';
        drawCross(ctx, player.x * sx, player.y * sy, self ? 3.4 : 2.8, hexA(color, 0.95), self ? 1.7 : 1.4);
        continue;
      }
      if (!player.alive) continue;
      if (player.bounty) {
        ctx.strokeStyle = '#ffd84a';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(player.x * sx, player.y * sy, 5 + Math.sin(this.time * 7) * 1.2, 0, TAU);
        ctx.stroke();
      }
      ctx.fillStyle = self ? '#ffffff' : player.color ?? TEAM_COLORS[player.team] ?? '#9fc4ff';
      ctx.beginPath();
      ctx.arc(player.x * sx, player.y * sy, self ? 3 : 1.8, 0, TAU);
      ctx.fill();
    }
    ctx.restore(); // cierra el save() del minimapa (la pila queda equilibrada)
  }

  /**
   * Punteros de borde para aliados derribados fuera de pantalla: la cruz marca
   * un rescate pendiente. Solo en seguimiento y con perfil táctico real.
   */
  drawDownedPointers(ctx, view, me) {
    if (!me || (!me.alive && me.downed !== true)) return;
    let drawn = 0;
    for (const p of view?.players ?? []) {
      if (drawn >= 4) break;
      if (p.id === me.id || p.downed !== true) continue;
      if (me.team && p.team !== me.team) continue;
      // El humo tapa también el puntero de borde de un enemigo derribado; el de
      // un aliado se mantiene (es el aviso de rescate).
      if (this.smokeHides(p, false)) continue;
      const pointer = edgePointer(this.camera, this.world, p.x, p.y, 34, this.inset);
      if (!pointer.beyond) continue;
      drawn += 1;
      const color = p.color ?? TEAM_COLORS[p.team] ?? '#9fc4ff';
      ctx.save();
      ctx.globalAlpha = 0.55 + 0.35 * Math.abs(Math.sin(this.time * 4));
      drawCross(ctx, pointer.x, pointer.y, 5, hexA(color, 1), 2);
      ctx.restore();
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = '700 9px ui-monospace, Menlo, monospace';
      ctx.fillStyle = TACTICAL_STYLE.sos;
      ctx.fillText('RESCATE', pointer.x, pointer.y + 15);
      ctx.restore();
    }
  }

  drawCountdown(ctx, view) {
    const width = this.viewWidth;
    const height = this.viewHeight;
    const x = width / 2;
    const y = height / 2;
    const n = Math.ceil(view.countdown);
    const frac = view.countdown - Math.floor(view.countdown);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(4, 8, 18, 0.3)';
    ctx.fillRect(0, 0, width, height);
    ctx.font = `700 ${Math.min(160, height * 0.3)}px ui-monospace, Menlo, monospace`;
    ctx.fillStyle = '#3ff2ff';
    ctx.shadowColor = '#3ff2ff';
    ctx.shadowBlur = 40;
    ctx.globalAlpha = 0.55 + 0.45 * (1 - frac);
    ctx.fillText(String(n), x, y + height * 0.05);
    ctx.font = '600 14px ui-monospace, Menlo, monospace';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#d8ecff';
    ctx.fillText('PREPARADO', x, y + height * 0.13);
    ctx.restore();
  }

  drawAsteroids(ctx, view) {
    const seed = view.seed ?? 1;
    for (const a of view.asteroids ?? []) {
      const def = ASTEROID_SIZES[a.size] ?? ASTEROID_SIZES[2];
      if (!this.vis(a.x, a.y, def.r * (a.scale ?? 1) + 40)) continue;
      const verts = rockShape(seed, a.id);
      const dmg = a.hp / def.hp;
      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(a.angle);

      if (a.superCore) {
        ctx.fillStyle = 'rgba(255, 70, 220, 0.78)';
        ctx.strokeStyle = '#fff0ff';
        ctx.lineWidth = 3;
        ctx.shadowColor = '#ff46dc';
        ctx.shadowBlur = 28;
        ctx.beginPath();
        ctx.arc(0, 0, def.r * 0.82, 0, TAU);
        ctx.fill();
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 12px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('SUPER', 0, 4);
        ctx.restore();
        continue;
      }

      ctx.beginPath();
      for (let i = 0; i < verts.length; i++) {
        const ang = (i / verts.length) * TAU;
        const r = def.r * verts[i];
        const px = Math.cos(ang) * r;
        const py = Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      ctx.fillStyle = `rgba(30, 48, 82, ${0.32 + 0.22 * (1 - dmg)})`;
      ctx.fill();
      const tint = dmg > 0.6 ? '#9fc4ff' : dmg > 0.3 ? '#ffd166' : '#ff8f6b';
      ctx.strokeStyle = tint;
      ctx.lineWidth = 1.8;
      ctx.shadowColor = tint;
      ctx.shadowBlur = 12;
      ctx.stroke();

      // Grietas cuando está dañado
      if (dmg < 0.85) {
        ctx.shadowBlur = 0;
        ctx.strokeStyle = `rgba(255, 209, 102, ${0.5 * (1 - dmg)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i < 3; i++) {
          const ang = (i / 3) * TAU + a.id;
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(ang) * def.r * 0.8, Math.sin(ang) * def.r * 0.8);
        }
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /** Powerups: icono, color y aro que se estrecha cuando van a caducar. */
  drawPickups(ctx, view) {
    for (const pu of view.pickups ?? []) {
      if (!this.vis(pu.x, pu.y, 50)) continue;
      const base = powerupInfo(pu.type);
      // Dorada: mismo icono sobre oro, con destellos girando (vale el doble).
      const info = pu.golden ? { ...base, color: '#ffd84a' } : base;
      if (pu.golden) {
        ctx.save();
        ctx.translate(pu.x, pu.y);
        ctx.rotate(this.time * 1.6);
        ctx.strokeStyle = 'rgba(255, 216, 74, 0.55)';
        ctx.lineWidth = 2;
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU;
          const inner = POWERUP.radius + 7;
          const outer = inner + 7 + (i % 2) * 6 + Math.sin(this.time * 5 + i) * 2;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
          ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
          ctx.stroke();
        }
        ctx.restore();
      }
      const fade = pu.remaining <= POWERUP.warnSeconds;
      const pulse = 1 + Math.sin(this.time * (fade ? 9 : 3.2)) * 0.12;
      const r = POWERUP.radius * pulse;
      ctx.save();
      ctx.translate(pu.x, pu.y);
      ctx.globalAlpha = fade ? 0.55 + 0.4 * Math.abs(Math.sin(this.time * 6)) : 1;

      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fillStyle = hexA(info.color, 0.18);
      ctx.fill();
      ctx.strokeStyle = info.color;
      ctx.shadowColor = info.color;
      ctx.shadowBlur = 16;
      ctx.lineWidth = 2;
      ctx.stroke();

      // Aro de caducidad proporcional al tiempo restante.
      const frac = Math.max(0, Math.min(1, pu.remaining / POWERUP.life));
      ctx.shadowBlur = 0;
      ctx.strokeStyle = hexA(info.color, 0.85);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, r + 4, -Math.PI / 2, -Math.PI / 2 + TAU * frac);
      ctx.stroke();

      ctx.fillStyle = pu.golden ? '#fff6c8' : info.color;
      ctx.font = '700 15px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(info.icon, 0, 1);
      ctx.restore();
    }
  }

  /**
   * Balas: los perdigones de plasma (índice 6 del contrato, `kind`) llevan
   * brillo naranja tenue y rastro corto; el resto conserva el trazo clásico.
   */
  drawBullets(ctx, view) {
    ctx.save();
    ctx.lineCap = 'round';
    for (const b of view.bullets ?? []) {
      if (!this.vis(b.x, b.y, 40 + (b.r ?? b.radius ?? 0))) continue;
      // Cada bala pone su propio brillo: nada hereda la sombra de la anterior.
      ctx.shadowBlur = 0;
      if (view.mode === 'asteroids' || view.mode === 'asteroids3') {
        const pointColor = b.color ?? (b.team === 'cyan' ? TEAM_COLORS.cyan : TEAM_COLORS.coral);
        // Francotiradores: estela corta de la bala supersónica.
        if (view.mode === 'asteroids' && Number.isFinite(b.angle)) {
          ctx.strokeStyle = hexA(pointColor, 0.6);
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(b.x, b.y);
          ctx.lineTo(b.x - Math.cos(b.angle) * 46, b.y - Math.sin(b.angle) * 46);
          ctx.stroke();
        }
        ctx.fillStyle = pointColor;
        ctx.shadowColor = pointColor;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 3.2, 0, TAU);
        ctx.fill();
        continue;
      }
      if (b.kind === 'plasma') {
        drawPlasmaBullet(ctx, b, { radius: 3, trail: 11 });
        continue;
      }
      if (b.kind === 'buster1' || b.kind === 'buster2') {
        // Bola de energía del Cañón: núcleo blanco, halo y estela corta.
        const big = b.kind === 'buster2';
        const R = big ? 14 : 8;
        const col = big ? (b.team === 'cyan' ? TEAM_COLORS.cyan : TEAM_COLORS.coral) : '#ffe066';
        const ang = Number.isFinite(b.angle) ? b.angle : 0;
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.ellipse(b.x - Math.cos(ang) * R * 0.9, b.y - Math.sin(ang) * R * 0.9, R * 1.3, R * 0.7, ang, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.shadowColor = col;
        ctx.shadowBlur = big ? 26 : 16;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(b.x, b.y, R * (0.92 + Math.sin(this.time * 30) * 0.08), 0, TAU);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(b.x, b.y, R * 0.45, 0, TAU);
        ctx.fill();
        continue;
      }
      if (b.kind === 'vortex') {
        const glow = powerupInfo('vortex').color;
        ctx.fillStyle = '#05010d';
        ctx.shadowColor = glow;
        ctx.shadowBlur = 24;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 8, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = glow;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 10 + Math.sin(this.time * 18) * 1.5, 0, TAU);
        ctx.stroke();
        continue;
      }
      if (b.kind === 'mine') {
        const glow = powerupInfo('mine').color;
        const on = Math.floor(this.time * 4) % 2 === 0;
        ctx.fillStyle = on ? glow : hexA(glow, 0.45);
        ctx.shadowColor = glow;
        ctx.shadowBlur = on ? 16 : 6;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 6, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = hexA(glow, 0.35);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 14, 0, TAU);
        ctx.stroke();
        continue;
      }
      if (b.kind === 'ricochet' || b.kind === 'laser' || b.kind === 'homing' || b.kind === 'heavy') {
        // Armas de cápsula: color propio para leer de un vistazo qué te dispara.
        const glow = powerupInfo(b.kind).color;
        const len = b.kind === 'laser' ? 30 : b.kind === 'heavy' ? 10 : 15;
        ctx.strokeStyle = glow;
        ctx.shadowColor = glow;
        ctx.shadowBlur = b.kind === 'laser' ? 18 : 12;
        ctx.lineWidth = b.kind === 'laser' ? 2.4 : b.kind === 'ricochet' ? 3.6 : 3;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - Math.cos(b.angle) * len, b.y - Math.sin(b.angle) * len);
        ctx.stroke();
        if (b.kind === 'ricochet' || b.kind === 'homing') {
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(b.x, b.y, 2.4, 0, TAU);
          ctx.fill();
        }
        continue;
      }
      if (b.kind === 'flame') {
        // Llama: bola que crece y se enfría (blanco → naranja → rojo).
        const seed = (b.x * 0.13 + b.y * 0.07) % 1;
        const r = 6 + ((this.time * 40 + seed * 10) % 6);
        // Sin sombra ni mezcla aditiva: con 30+ llamas en pantalla el
        // desenfoque costaba >100 ms por frame.
        ctx.save();
        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(255, 106, 42, 0.5)';
        ctx.beginPath();
        ctx.arc(b.x, b.y, r + 4, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 230, 150, 0.85)';
        ctx.beginPath();
        ctx.arc(b.x, b.y, r * 0.55, 0, TAU);
        ctx.fill();
        ctx.restore();
        continue;
      }
      if (b.kind === 'nuke' || b.kind === 'cluster') {
        const nuke = b.kind === 'nuke';
        const glow = nuke ? '#d4ff3a' : '#ff8c42';
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.angle);
        ctx.shadowColor = glow;
        ctx.shadowBlur = 14;
        ctx.fillStyle = '#2a2f1a';
        ctx.strokeStyle = glow;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(0, 0, nuke ? 14 : 10, nuke ? 7 : 6, 0, 0, TAU);
        ctx.fill();
        ctx.stroke();
        // Llama del motor del proyectil.
        ctx.fillStyle = Math.floor(this.time * 20) % 2 ? '#fff3a0' : '#ff8c42';
        ctx.beginPath();
        ctx.moveTo(nuke ? -14 : -10, -3);
        ctx.lineTo(nuke ? -24 : -18, 0);
        ctx.lineTo(nuke ? -14 : -10, 3);
        ctx.fill();
        if (nuke) {
          ctx.fillStyle = glow;
          ctx.font = 'bold 9px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.rotate(-b.angle);
          ctx.fillText('☢', 0, 0);
        }
        ctx.restore();
        continue;
      }
      if (b.kind === 'bomblet') {
        ctx.fillStyle = Math.floor(this.time * 16) % 2 ? '#ffd166' : '#ff5a36';
        ctx.shadowColor = '#ff8c42';
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 4, 0, TAU);
        ctx.fill();
        continue;
      }
      if (b.kind === 'ki') {
        ctx.save();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255, 215, 0, 0.6)';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - Math.cos(b.angle) * 22, b.y - Math.sin(b.angle) * 22);
        ctx.stroke();
        ctx.fillStyle = '#fffbe0';
        ctx.beginPath();
        ctx.arc(b.x, b.y, 4, 0, TAU);
        ctx.fill();
        ctx.restore();
        continue;
      }
      if (b.kind === 'turret') {
        ctx.strokeStyle = '#ffe066';
        ctx.shadowColor = '#ffe066';
        ctx.shadowBlur = 8;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - Math.cos(b.angle) * 9, b.y - Math.sin(b.angle) * 9);
        ctx.stroke();
        continue;
      }
      if (b.kind === 'nova') {
        const glow = '#ff75f4';
        ctx.fillStyle = glow;
        ctx.shadowColor = glow;
        ctx.shadowBlur = 22;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 7, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = '#fff0fb';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 11, 0, TAU);
        ctx.stroke();
        continue;
      }
      // El color sale del dueño de la bala (en ffa cada piloto tiene el suyo).
      const color = b.color ?? (b.team === 'cyan' ? TEAM_COLORS.cyan : TEAM_COLORS.coral);
      const len = 16;
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 14;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - Math.cos(b.angle) * len, b.y - Math.sin(b.angle) * len);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawShips(ctx, view, opts = {}) {
    const tactical = opts.tactical ?? tacticalOn(view);
    const players = view.players ?? [];
    const me = opts.selfId === undefined ? null : players.find((p) => p.id === opts.selfId) ?? null;
    // Humo (niebla visual): un enemigo tapado por una nube no se dibuja en el
    // mundo. Aliados derribados y la nave propia NUNCA se ocultan.
    const smokes = this.smokes?.length ? this.smokes : [];
    for (const p of players) {
      // Una nave derribada sigue en pie: se dibuja aunque `alive` esté apagado.
      if (!p.alive && p.downed !== true) continue;
      const hull = this.neonHullOf(p);
      const visualScale = hull ? this.hullScaleOf(p, hull) : 1;
      // Incluye casco, propulsor y etiquetas, incluso para cascos de gran tamaño.
      const hullMargin = hull ? (hull.extent + hull.thrustSize * 2.5) * visualScale + 60 : 0;
      const margin = Math.max(hullMargin, (p.buffs?.ascend ?? 0) > 0 ? 260 : 130);
      if (!this.vis(p.x, p.y, margin)) continue;
      const isSelf = p.id === opts.selfId;
      let helpInRange = false;
      if (tactical && !isSelf && p.downed === true && me && me.alive && me.downed !== true && me.team === p.team) {
        const reach = TACTICAL.downed.reviveRadius;
        const dx = wrappedDelta(me.x, p.x, this.world.w);
        const dy = wrappedDelta(me.y, p.y, this.world.h);
        helpInRange = dx * dx + dy * dy <= reach * reach;
      }
      const hidden = this.smokeHides(p, isSelf);
      if (hidden) continue; // oculto por humo: ni casco, ni nombre, ni minimapa
      if (p.ghost) { ctx.save(); ctx.globalAlpha *= 0.55; }
      if (p.alive && ((p.streak ?? 0) >= 3 || p.bounty)) this.drawStreakAura(ctx, p);
      this.drawShip(ctx, p, isSelf, { tactical, helpInRange, mode: view.mode, hull, visualScale });
      if (p.alive) this.drawChaosGear(ctx, p);
      if (p.ghost) ctx.restore();
    }
  }

  /**
   * Caos Orbital: aura de racha (3+) y corona de recompensa (5+). Se pinta bajo
   * el casco para no tapar la silueta.
   */
  drawStreakAura(ctx, p) {
    const bounty = p.bounty === true;
    const color = bounty ? '#ffd84a' : '#ff9f43';
    const pulse = 1 + Math.sin(this.time * (bounty ? 7 : 4)) * 0.12;
    ctx.save();
    ctx.translate(p.x, p.y);
    const grad = ctx.createRadialGradient(0, 0, SHIP.radius * 0.6, 0, 0, SHIP.radius * 2.6 * pulse);
    grad.addColorStop(0, hexA(color, bounty ? 0.42 : 0.3));
    grad.addColorStop(1, hexA(color, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, SHIP.radius * 2.6 * pulse, 0, TAU);
    ctx.fill();
    if (bounty) {
      // Corona sobre la nave: se lee desde lejos aunque el casco sea pequeño.
      ctx.translate(0, -SHIP.radius - 22);
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.moveTo(-11, 5);
      ctx.lineTo(-11, -4);
      ctx.lineTo(-5.5, 1);
      ctx.lineTo(0, -7);
      ctx.lineTo(5.5, 1);
      ctx.lineTo(11, -4);
      ctx.lineTo(11, 5);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#1a1200';
      ctx.font = '700 9px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = color;
      ctx.fillText(`×${p.streak}`, 0, 8);
    }
    ctx.restore();
  }

  /** Color de la estela según el arma/buff dominante (o null sin buff). */
  trailColor(p) {
    const b = p.buffs;
    if (!b) return null;
    for (const k of ['ascend', 'star', 'nuke', 'cluster', 'rail', 'flame', 'turbo', 'giant', 'mini', 'vortex', 'gravity', 'chain', 'ricochet', 'nova', 'laser', 'homing', 'heavy', 'mine', 'barrage', 'ram', 'blades', 'overdrive', 'rapid', 'spread', 'leech', 'magnet']) {
      if ((b[k] ?? 0) > 0) return powerupInfo(k).color;
    }
    return null;
  }

  /**
   * Estelas de color por buff: cada nave con un arma de cápsula deja un rastro
   * de su color, así se ve de un vistazo quién es peligroso.
   */
  drawTrails(ctx, view) {
    this.trails = this.trails ?? new Map();
    const seen = new Set();
    for (const p of view.players ?? []) {
      const color = p.alive ? this.trailColor(p) : null;
      let tr = this.trails.get(p.id);
      if (!color) { if (tr) this.trails.delete(p.id); continue; }
      seen.add(p.id);
      if (!tr || tr.color !== color) { tr = { color, pts: [] }; this.trails.set(p.id, tr); }
      const last = tr.pts[tr.pts.length - 1];
      // Un salto grande (envolvente toroidal o teletransporte) corta la estela.
      if (last && Math.hypot(p.x - last.x, p.y - last.y) > 120) tr.pts = [];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 4) tr.pts.push({ x: p.x, y: p.y });
      if (tr.pts.length > 18) tr.pts.shift();
      if (tr.pts.length < 2) continue;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.shadowColor = color;
      ctx.shadowBlur = 10;
      for (let i = 1; i < tr.pts.length; i++) {
        const k = i / tr.pts.length;
        ctx.strokeStyle = hexA(color, k * 0.55);
        ctx.lineWidth = 1 + k * 5;
        ctx.beginPath();
        ctx.moveTo(tr.pts[i - 1].x, tr.pts[i - 1].y);
        ctx.lineTo(tr.pts[i].x, tr.pts[i].y);
        ctx.stroke();
      }
      ctx.restore();
    }
    for (const id of this.trails.keys()) if (!seen.has(id)) this.trails.delete(id);
  }

  /** Cuchillas orbitales, ariete, controles invertidos y bomba caliente. */
  drawChaosGear(ctx, p) {
    const b = p.buffs ?? {};
    ctx.save();
    ctx.translate(p.x, p.y);
    const bladeCount = ((b.blades ?? 0) > 0 ? 3 : 0) + (p.upgrades?.blade ?? 0);
    if (bladeCount > 0) {
      const color = powerupInfo('blades').color;
      for (let i = 0; i < bladeCount; i++) {
        const a = this.time * 5.2 + (i / bladeCount) * TAU;
        ctx.save();
        ctx.translate(Math.cos(a) * 40, Math.sin(a) * 40);
        ctx.rotate(this.time * 14);
        ctx.fillStyle = color;
        ctx.shadowColor = color;
        ctx.shadowBlur = 12;
        ctx.beginPath();
        for (let k = 0; k < 4; k++) {
          const ang = (k / 4) * TAU;
          ctx.lineTo(Math.cos(ang) * 10, Math.sin(ang) * 10);
          ctx.lineTo(Math.cos(ang + TAU / 8) * 3.5, Math.sin(ang + TAU / 8) * 3.5);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
    if ((b.ram ?? 0) > 0) {
      const color = powerupInfo('ram').color;
      ctx.save();
      ctx.rotate(p.angle);
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 16;
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.arc(0, 0, SHIP.radius + 7, -1.1, 1.1);
      ctx.stroke();
      ctx.restore();
    }
    if ((b.inverted ?? 0) > 0) {
      ctx.fillStyle = powerupInfo('inverted').color;
      ctx.font = '700 15px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('⇄', Math.sin(this.time * 9) * 3, SHIP.radius + 18);
    }
    if (p.potato) {
      // Bomba: esfera roja que parpadea más rápido cuanto menos mecha queda.
      const fuse = Number(p.potato) || 0;
      const blink = Math.floor(this.time * (fuse < 1.5 ? 12 : 5)) % 2 === 0;
      ctx.translate(0, -SHIP.radius - 26);
      ctx.fillStyle = blink ? '#ff5a36' : '#7a1d0c';
      ctx.shadowColor = '#ff5a36';
      ctx.shadowBlur = blink ? 18 : 4;
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, TAU);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 10px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(Math.ceil(fuse), 0, 0.5);
    }
    ctx.restore();
  }

  /** Señuelos: hologramas semitransparentes con el casco del dueño. */
  drawDecoys(ctx, view) {
    for (const d of view.decoys ?? []) {
      ctx.save();
      ctx.globalAlpha = 0.55 + Math.sin(this.time * 12 + d.x) * 0.12;
      this.drawShip(ctx, { id: 'decoy', x: d.x, y: d.y, angle: d.angle, alive: true, color: d.color, model: d.model, team: d.team, thrusting: true, protected: 0 }, false, {});
      ctx.restore();
    }
  }

  /** Rayos de la cadena eléctrica (desaparecen en ~0,3 s). */
  drawLightning(ctx, view) {
    for (const l of view.lightning ?? []) {
      const pts = l.pts ?? [];
      if (pts.length < 2) continue;
      ctx.save();
      ctx.globalAlpha = Math.min(1, l.t / 0.28);
      ctx.strokeStyle = '#e8fdff';
      ctx.shadowColor = '#7fe3ff';
      ctx.shadowBlur = 18;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1];
        const [bx, by] = pts[i];
        ctx.moveTo(ax, ay);
        for (let k = 1; k < 7; k++) {
          const t = k / 7;
          const jx = (Math.random() - 0.5) * 18;
          const jy = (Math.random() - 0.5) * 18;
          ctx.lineTo(ax + (bx - ax) * t + jx, ay + (by - ay) * t + jy);
        }
        ctx.lineTo(bx, by);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  /** Textos flotantes (+1 por baja, recompensa) que suben y se desvanecen. */
  drawFloaters(ctx, view) {
    for (const f of view.floaters ?? []) {
      const k = f.t / f.life;
      ctx.save();
      ctx.globalAlpha = 1 - k * k;
      ctx.fillStyle = f.color;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
      ctx.shadowBlur = 6;
      const size = (f.big ? 24 : 16) * (1 + Math.max(0, 0.25 - k) * 2);
      ctx.font = `800 ${size}px ui-monospace, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(f.text, f.x, f.y - 18 - k * 46);
      ctx.restore();
    }
  }

  /**
   * Arcade 2.0: enemigos (silueta propia por tipo), piezas de jefe, disparos y
   * minas enemigas, láser de la Nodriza y rayo del Núcleo Gemelo.
   */
  drawArcade(ctx, view) {
    const ar = view.arcade;
    if (!ar) return;
    const t = this.time;
    const bo = ar.boss;
    // Rayo entre los núcleos gemelos.
    const cores = ar.enemies.filter((e) => e.type === 'twin' && !e.down);
    if (cores.length === 2) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 117, 244, 0.85)';
      ctx.shadowColor = '#ff75f4';
      ctx.shadowBlur = 20;
      ctx.lineWidth = 5 + Math.sin(t * 20) * 2;
      ctx.beginPath();
      ctx.moveTo(cores[0].x, cores[0].y);
      ctx.lineTo(cores[1].x, cores[1].y);
      ctx.stroke();
      ctx.restore();
    }
    // Láser de la Nodriza (aviso translúcido, luego haz).
    if (bo && bo[0] === 'mothership' && bo[3]) {
      const body = ar.enemies.find((e) => e.type === 'mothership');
      if (body) {
        const [angle, warn] = bo[3];
        const len = 900;
        ctx.save();
        ctx.translate(body.x, body.y);
        ctx.rotate(angle);
        if (warn > 0) {
          ctx.strokeStyle = `rgba(255, 80, 80, ${0.25 + 0.25 * Math.sin(t * 18)})`;
          ctx.setLineDash([10, 8]);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(len, 0);
          ctx.stroke();
        } else {
          ctx.strokeStyle = '#ff3b4f';
          ctx.shadowColor = '#ff3b4f';
          ctx.shadowBlur = 26;
          ctx.lineWidth = 12;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(len, 0);
          ctx.stroke();
          ctx.strokeStyle = '#fff2f2';
          ctx.lineWidth = 3;
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    // Minas enemigas.
    for (const m of ar.mines) {
      const on = m.armed && Math.floor(t * 5) % 2 === 0;
      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.rotate(t * 1.5);
      ctx.fillStyle = on ? '#c38cff' : 'rgba(195, 140, 255, 0.45)';
      ctx.shadowColor = '#c38cff';
      ctx.shadowBlur = on ? 14 : 4;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const r = i % 2 ? 4 : 9;
        const a = (i / 8) * TAU;
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    // Enemigos y piezas de jefe.
    for (const e of ar.enemies) this.drawEnemy(ctx, e, bo);
    // Disparos enemigos: rombos rojos y orbes rosas de los núcleos.
    for (const s of ar.shots) {
      if (s.lance) {
        // Dardo del lancero: aguja cian larga (se lee la dirección al vuelo).
        ctx.save();
        ctx.strokeStyle = '#5ff3ff';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x - Math.cos(s.angle) * 34, s.y - Math.sin(s.angle) * 34);
        ctx.stroke();
        ctx.restore();
        continue;
      }
      ctx.save();
      ctx.fillStyle = s.orb ? '#ff75f4' : '#ff5a4e';
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      if (s.orb) ctx.arc(s.x, s.y, 5, 0, TAU);
      else { ctx.moveTo(s.x, s.y - 5); ctx.lineTo(s.x + 4, s.y); ctx.lineTo(s.x, s.y + 5); ctx.lineTo(s.x - 4, s.y); }
      ctx.fill();
      ctx.restore();
    }
  }

  drawEnemy(ctx, e, bo) {
    const t = this.time;
    const colors = { drone: '#ff6b5e', gunship: '#ffb347', kamikaze: '#ff4f7a', minelayer: '#c38cff', carrier: '#7fd8ff', splitter: '#9dff6a',
      swarm: '#ffe066', lancer: '#5ff3ff', blinker: '#b48cff',
      colossus: '#c9a27a', weak: '#ffe066', mothership: '#7fd8ff', turret: '#ffb347', twin: '#ff75f4' };
    const color = colors[e.type] ?? '#ff6b5e';
    ctx.save();
    ctx.translate(e.x, e.y);
    if (e.down) ctx.globalAlpha = 0.3;
    if (e.confused) ctx.rotate(Math.sin(t * 9) * 0.4);
    ctx.strokeStyle = color;
    ctx.fillStyle = hexA(color, 0.18);
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    ctx.lineWidth = 2;
    const r = e.r;
    const poly = (pts) => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); ctx.stroke(); };
    ctx.save();
    ctx.rotate(e.angle);
    switch (e.type) {
      case 'drone':
        poly([[r * 1.2, 0], [-r * 0.8, r * 0.8], [-r * 0.4, 0], [-r * 0.8, -r * 0.8]]);
        break;
      case 'gunship':
        poly([[r * 1.1, 0], [r * 0.2, r * 0.9], [-r, r * 0.6], [-r * 0.6, 0], [-r, -r * 0.6], [r * 0.2, -r * 0.9]]);
        ctx.beginPath(); ctx.moveTo(r * 0.4, 0); ctx.lineTo(r * 1.6, 0); ctx.stroke();
        break;
      case 'kamikaze':
        poly([[r * 1.4, 0], [-r * 0.6, r * 0.7], [-r * 0.2, 0], [-r * 0.6, -r * 0.7]]);
        if (e.telegraph) {
          ctx.strokeStyle = `rgba(255, 79, 122, ${0.5 + 0.5 * Math.sin(t * 30)})`;
          ctx.setLineDash([6, 6]);
          ctx.beginPath(); ctx.moveTo(r, 0); ctx.lineTo(260, 0); ctx.stroke();
          ctx.setLineDash([]);
        }
        break;
      case 'minelayer':
        poly(Array.from({ length: 6 }, (_, i) => [Math.cos((i / 6) * TAU) * r, Math.sin((i / 6) * TAU) * r]));
        ctx.beginPath(); ctx.arc(0, 0, r * 0.4, 0, TAU); ctx.stroke();
        break;
      case 'carrier':
        poly([[r, 0], [0, r], [-r, 0], [0, -r]]);
        ctx.strokeStyle = hexA(color, 0.25);
        ctx.setLineDash([5, 7]);
        ctx.beginPath(); ctx.arc(0, 0, 170, t, t + TAU); ctx.stroke();
        ctx.setLineDash([]);
        break;
      case 'swarm':
        poly([[r * 1.3, 0], [-r * 0.7, r * 0.9], [-r * 0.7, -r * 0.9]]);
        break;
      case 'lancer':
        poly([[r * 1.6, 0], [-r * 0.2, r * 0.55], [-r, r * 0.9], [-r * 0.6, 0], [-r, -r * 0.9], [-r * 0.2, -r * 0.55]]);
        if (e.telegraph) {
          // Línea de apuntado: parpadea y se ve de lejos (hay que salirse).
          ctx.strokeStyle = `rgba(95, 243, 255, ${0.35 + 0.45 * Math.abs(Math.sin(t * 18))})`;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([10, 6]);
          ctx.beginPath(); ctx.moveTo(r * 1.6, 0); ctx.lineTo(900, 0); ctx.stroke();
          ctx.setLineDash([]);
        }
        break;
      case 'blinker':
        ctx.globalAlpha *= e.telegraph ? 0.45 + 0.4 * Math.abs(Math.sin(t * 22)) : 1;
        poly(Array.from({ length: 4 }, (_, i) => [Math.cos((i / 4) * TAU + t * 3) * r, Math.sin((i / 4) * TAU + t * 3) * r]));
        ctx.beginPath(); ctx.arc(0, 0, r * 0.45, 0, TAU); ctx.stroke();
        break;
      case 'splitter':
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * TAU + t * 2;
          poly([[Math.cos(a) * r, Math.sin(a) * r], [Math.cos(a + 0.9) * r * 0.4, Math.sin(a + 0.9) * r * 0.4], [0, 0]]);
        }
        break;
      default:
        break;
    }
    ctx.restore();
    if (e.type === 'blinker' && e.dest) {
      // Aviso en el destino del salto: un anillo que se cierra.
      const dx = wrappedDelta(e.x, e.dest.x, this.world.w);
      const dy = wrappedDelta(e.y, e.dest.y, this.world.h);
      ctx.save();
      ctx.strokeStyle = `rgba(180, 140, 255, ${0.5 + 0.4 * Math.sin(t * 20)})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.arc(dx, dy, r * 2.2 + 10 * Math.abs(Math.sin(t * 6)), 0, TAU); ctx.stroke();
      ctx.restore();
    }
    // Piezas de jefe (sin rotación con el rumbo).
    if (e.type === 'colossus') {
      ctx.fillStyle = '#3a2c22';
      ctx.strokeStyle = '#c9a27a';
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * TAU;
        const rr = r * (0.9 + 0.1 * Math.sin(i * 2.7));
        ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      if (e.telegraph) { ctx.strokeStyle = `rgba(255,90,60,${0.5 + 0.5 * Math.sin(t * 25)})`; ctx.lineWidth = 6; ctx.stroke(); }
    } else if (e.type === 'weak') {
      ctx.fillStyle = `rgba(255, 224, 102, ${0.6 + 0.4 * Math.sin(t * 8)})`;
      ctx.shadowBlur = 22;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    } else if (e.type === 'mothership') {
      ctx.fillStyle = '#0d2236';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, r * 0.55, 0, TAU); ctx.stroke();
      ctx.fillStyle = hexA(color, 0.5 + 0.3 * Math.sin(t * 3));
      ctx.beginPath(); ctx.arc(0, 0, r * 0.3, 0, TAU); ctx.fill();
    } else if (e.type === 'turret') {
      ctx.fillStyle = '#2b1a08';
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill(); ctx.stroke();
    } else if (e.type === 'twin') {
      const g = ctx.createRadialGradient(0, 0, 4, 0, 0, r);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.4, color);
      g.addColorStop(1, hexA(color, 0.1));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, r * (1 + 0.05 * Math.sin(t * 6 + e.id)), 0, TAU); ctx.fill();
    }
    ctx.shadowBlur = 0;
    // Escudo de un Escudero cercano.
    if (e.shielded) {
      ctx.strokeStyle = 'rgba(127, 216, 255, 0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, r + 6, 0, TAU); ctx.stroke();
    }
    // Barra de vida (enemigos dañados y piezas de jefe pequeñas).
    if (!e.down && e.hp < 1 && e.type !== 'colossus' && e.type !== 'mothership' && e.type !== 'twin') {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(-r, -r - 9, r * 2, 3);
      ctx.fillStyle = color;
      ctx.fillRect(-r, -r - 9, r * 2 * e.hp, 3);
    }
    ctx.restore();
    void bo;
  }

  /** Mecánicas del mapa: pozo gravitatorio y zona segura que se encoge. */
  drawMapFx(ctx, view) {
    const fx = view.mapFx;
    if (!fx) return;
    if (fx.well) {
      const { x, y, radius, core } = fx.well;
      ctx.save();
      ctx.translate(x, y);
      for (let i = 0; i < 5; i++) {
        const t = ((this.time * 0.35 + i / 5) % 1);
        ctx.strokeStyle = `rgba(160, 112, 255, ${0.22 * (1 - t)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, radius * (1 - t) + core, 0, TAU);
        ctx.stroke();
      }
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, core * 1.8);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(0.6, 'rgba(30,0,60,0.9)');
      g.addColorStop(1, 'rgba(160,112,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, core * 1.8, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    if (fx.zone) {
      const { x, y, r, stage } = fx.zone;
      ctx.save();
      // Fuera de la zona: velo rojo (evenodd = el círculo queda limpio).
      ctx.beginPath();
      ctx.rect(-this.world.w, -this.world.h, this.world.w * 3, this.world.h * 3);
      ctx.arc(x, y, r, 0, TAU, true);
      ctx.fillStyle = 'rgba(255, 40, 60, 0.13)';
      ctx.fill('evenodd');
      ctx.strokeStyle = stage === 'shrink' ? '#ff475f' : 'rgba(255, 71, 95, 0.7)';
      ctx.shadowColor = '#ff475f';
      ctx.shadowBlur = 14;
      ctx.lineWidth = stage === 'shrink' ? 4 : 2.5;
      ctx.setLineDash(stage === 'shrink' ? [] : [14, 10]);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
  }

  /** Agujeros negros: disco oscuro, espiral giratoria y radio de atracción. */
  drawVortices(ctx, view) {
    const list = view.vortices ?? [];
    if (!list.length) return;
    const glow = powerupInfo('vortex').color;
    for (const v of list) {
      const fadeIn = Math.min(1, (2.4 - v.left) * 4);
      const ending = v.left < 0.5 ? 1 + (0.5 - v.left) * 1.2 : 1;
      ctx.save();
      ctx.translate(v.x, v.y);
      ctx.globalAlpha = Math.max(0.15, fadeIn);
      // Campo de atracción (tenue) para que se vea el alcance.
      ctx.strokeStyle = hexA(glow, 0.16);
      ctx.setLineDash([6, 10]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 270, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      // Brazos en espiral.
      ctx.rotate(-this.time * 4.2);
      for (let arm = 0; arm < 4; arm++) {
        ctx.strokeStyle = hexA(arm % 2 ? '#ffffff' : glow, 0.55);
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (let i = 0; i <= 26; i++) {
          const t = i / 26;
          const a = arm * (TAU / 4) + t * 4.2;
          const r = (14 + t * 110) * ending;
          if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.stroke();
      }
      const core = ctx.createRadialGradient(0, 0, 4, 0, 0, 70 * ending);
      core.addColorStop(0, 'rgba(0, 0, 0, 1)');
      core.addColorStop(0.45, 'rgba(10, 0, 25, 0.95)');
      core.addColorStop(0.75, hexA(glow, 0.45));
      core.addColorStop(1, hexA(glow, 0));
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(0, 0, 70 * ending, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }

  /**
   * ¿El humo oculta a `p` desde la nave propia? Usa la misma geometría que el
   * servidor (segmentBlocked sobre las nubes). La propia nave y los aliados
   * derribados (aviso de rescate) siempre se ven.
   */
  smokeHides(p, isSelf = false) {
    if (!this.smokes?.length || isSelf) return false;
    const me = this.me;
    if (!me || !Number.isFinite(me.x) || !Number.isFinite(me.y)) return false;
    return hiddenBySmoke(me.x, me.y, p, this.smokes, this.world, { self: isSelf, ally: me.team === p.team });
  }

  /** Auras de Caos total alrededor de la nave (en coordenadas de mundo). */
  drawMayhemAura(ctx, p, sc) {
    const b = p.buffs;
    const r = SHIP.radius * sc;
    const t = this.time;
    if ((b.ascend ?? 0) > 0) {
      // Llamarada dorada: lenguas de fuego que suben y un halo que late.
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * TAU + Math.sin(t * 3 + i) * 0.2;
        const len = r * (1.5 + 0.6 * Math.sin(t * 11 + i * 1.7));
        ctx.strokeStyle = i % 2 ? 'rgba(255, 216, 74, 0.55)' : 'rgba(255, 250, 200, 0.45)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.9, Math.sin(a) * r * 0.9);
        ctx.quadraticCurveTo(Math.cos(a + 0.25) * len * 0.8, Math.sin(a + 0.25) * len * 0.8, Math.cos(a) * len, Math.sin(a) * len - 8);
        ctx.stroke();
      }
      const grad = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 2.4);
      grad.addColorStop(0, 'rgba(255, 236, 130, 0.45)');
      grad.addColorStop(1, 'rgba(255, 200, 40, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r * 2.4, 0, TAU);
      ctx.fill();
      // Alcance del aura (tenue) para que los rivales sepan dónde no estar.
      ctx.strokeStyle = `rgba(255, 215, 0, ${0.12 + 0.1 * Math.sin(t * 6)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, MAYHEM.ascend.pulseRadius, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
    if ((b.star ?? 0) > 0) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 6; i++) {
        const hue = (t * 540 + i * 60) % 360;
        ctx.strokeStyle = `hsla(${hue}, 100%, 65%, 0.55)`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(0, 0, r + 6 + i * 3, t * 4 + i, t * 4 + i + Math.PI * 0.9);
        ctx.stroke();
      }
      // Destellos en estrella.
      ctx.fillStyle = '#ffffff';
      for (let i = 0; i < 4; i++) {
        const a = t * 2.5 + (i * TAU) / 4;
        const d = r + 14 + Math.sin(t * 9 + i) * 4;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * d, Math.sin(a) * d, 2.2, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
    if ((b.turbo ?? 0) > 0 && p.alive) {
      // Líneas de velocidad detrás de la nave.
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 255, 163, 0.5)';
      ctx.lineWidth = 2;
      const back = p.angle + Math.PI;
      for (let i = -2; i <= 2; i++) {
        const off = i * 6 * sc;
        const ox = p.x + Math.cos(back) * r + Math.cos(back + Math.PI / 2) * off;
        const oy = p.y + Math.sin(back) * r + Math.sin(back + Math.PI / 2) * off;
        const len = 18 + ((t * 300 + i * 37) % 26);
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(ox + Math.cos(back) * len, oy + Math.sin(back) * len);
        ctx.stroke();
      }
      ctx.restore();
    }
    if ((b.snare ?? 0) > 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(154, 140, 255, 0.8)';
      ctx.setLineDash([4, 5]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 10, -t * 2, -t * 2 + TAU);
      ctx.stroke();
      ctx.restore();
    }
    if ((b.regen ?? 0) > 0 && Math.floor(t * 3) % 2 === 0) {
      ctx.save();
      ctx.fillStyle = 'rgba(93, 255, 180, 0.8)';
      ctx.font = 'bold 12px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('+', p.x + Math.sin(t * 5) * r, p.y - r - 4 - ((t * 30) % 12));
      ctx.restore();
    }
  }

  /** Impactos orbitales (avisos), torretas y rayos del cañón riel. */
  /**
   * Francotiradores: cada nave proyecta una mira láser que TODOS ven (se lee
   * hacia dónde apunta cada rival). La primera roca en la línea la corta,
   * igual que corta la bala.
   */
  /**
   * Indicador de dirección del servidor: triángulo sobre el borde del aro.
   * Se dibuja sobre las etiquetas para que no lo oculten al girar.
   */
  drawGuideSights(ctx, view, opts = {}) {
    if (opts.guideSight === false) return;
    const neon = this.graphicsStyle === 'neon';
    if (neon && !opts.hitFeedback) return;
    const isLocal = typeof opts.isLocal === 'function' ? opts.isLocal : (id) => id === opts.selfId;
    const k = 1 / Math.max(0.08, this.scale);
    const W = this.world.w;
    const H = this.world.h;
    ctx.save();
    ctx.lineCap = 'round';
    for (const p of view.players ?? []) {
      if (!p.alive || p.downed === true || p.aiming || !isLocal(p.id) || view.mode === 'asteroids' || p.weapon === 'sniper') continue;
      // null indica que el último dato del servidor es viejo o no está disponible.
      const angle = p.guideAngle !== undefined ? p.guideAngle : (Number.isFinite(p.aimAngle) ? p.aimAngle : p.angle);
      if (!Number.isFinite(angle)) continue;
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const ring = Math.max(SHIP.radius * shipScale(p.buffs) * (p.classLook ?? 1) + 19, 26 * k);
      const x = ((p.x % W) + W) % W;
      const y = ((p.y % H) + H) % H;
      if (!neon) {
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#071018';
        ctx.lineWidth = 3 * k;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(x + ux * (ring + 18 * k), y + uy * (ring + 18 * k));
        ctx.lineTo(x + ux * (ring - 2 * k) - uy * 9 * k, y + uy * (ring - 2 * k) + ux * 9 * k);
        ctx.lineTo(x + ux * (ring - 2 * k) + uy * 9 * k, y + uy * (ring - 2 * k) - ux * 9 * k);
        ctx.closePath();
        ctx.stroke();
        ctx.fill();
      }
      if (p.id === opts.selfId && opts.hitFeedback) {
        const cx = x + ux * (ring + 32 * k), cy = y + uy * (ring + 32 * k);
        ctx.strokeStyle = opts.hitFeedback.color;
        ctx.lineWidth = 2.5 * k;
        ctx.beginPath();
        for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
          ctx.moveTo(cx + dx * 9 * k, cy + dy * 9 * k);
          ctx.lineTo(cx + dx * 4 * k, cy + dy * 4 * k);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawSniperSights(ctx, view, selfId, isLocal = (id) => id === selfId, hitFeedback = null) {
    const rocks = view.asteroids ?? [];
    const covers = view.covers ?? [];
    ctx.save();
    ctx.lineCap = 'round';
    for (const p of view.players ?? []) {
      // La mira existe mientras se apunta con el rifle (Francotiradores, o el
      // arma sniper): sale de la nave y se ALEJA; el tiro llega hasta ella.
      if (!p.alive || (view.mode !== 'asteroids' && p.weapon !== 'sniper')) continue;
      if (!p.aiming && !isLocal(p.id)) continue;
      const angle = p.guideAngle === undefined ? p.angle : p.guideAngle;
      if (!Number.isFinite(angle)) continue;
      const self = p.id === selfId;
      // El rifle de duelo siempre alcanza su distancia máxima. Una marca breve
      // solo para pilotos locales indica la dirección sin llenar el mapa de rayos.
      if (view.mode === 'asteroids') {
        if (!isLocal(p.id)) continue;
        const k = 1 / Math.max(0.08, this.scale);
        const ux = Math.cos(angle), uy = Math.sin(angle);
        const dist = Math.max(SHIP.radius * 3, Math.min(90 * k, SHIP.radius * 7));
        const x = ((p.x + ux * dist) % this.world.w + this.world.w) % this.world.w;
        const y = ((p.y + uy * dist) % this.world.h + this.world.h) % this.world.h;
        ctx.strokeStyle = hexA(p.color ?? TEAM_COLORS[p.team] ?? '#ffffff', 0.65);
        ctx.lineWidth = 1.5 * k;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(x - ux * 5 * k, y - uy * 5 * k);
        ctx.lineTo(x + ux * 5 * k, y + uy * 5 * k);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, 3 * k, 0, TAU);
        ctx.stroke();
        continue;
      }
      const steady = (p.aimCharge ?? 0) >= 1;
      const L = sniperSight(p.aimTime ?? 0, view.mode !== 'asteroids' && p.aiming);
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const ox = p.x + ux * SHIP.radius;
      const oy = p.y + uy * SHIP.radius;
      let len = L;
      const W = this.world.w;
      const H = this.world.h;
      // Rocas (copias del toro: el tiro cruza los bordes como el servidor).
      for (const a of rocks) {
        const r = (ASTEROID_SIZES[a.size] ?? ASTEROID_SIZES[2]).r;
        for (const sx of [-W, 0, W]) for (const sy of [-H, 0, H]) {
          const fx = a.x + sx - ox;
          const fy = a.y + sy - oy;
          const t = fx * ux + fy * uy;
          if (t <= 0 || t - r > len) continue;
          const d2 = fx * fx + fy * fy - t * t;
          if (d2 > r * r) continue;
          len = Math.min(len, t - Math.sqrt(r * r - d2));
        }
      }
      const wrapX = (x) => ((x % W) + W) % W;
      const wrapY = (y) => ((y % H) + H) % H;
      // Coberturas (Ciudadela): el tiro se corta en la primera pared.
      if (covers.length) {
        for (let d = 0; d <= len; d += 8) {
          const qx = wrapX(ox + ux * d);
          const qy = wrapY(oy + uy * d);
          if (covers.some((c) => coverContact(qx, qy, 1, c, this.world))) { len = d; break; }
        }
      }
      if (len <= 0) continue;
      const color = p.color ?? TEAM_COLORS[p.team] ?? '#ffffff';
      const alpha = (steady ? 0.85 : 0.22 + 0.3 * (p.aimCharge ?? 0)) * (self ? 1 : 0.85);
      ctx.strokeStyle = hexA(steady ? '#ffffff' : color, alpha * 0.8);
      ctx.lineWidth = steady ? 2.2 : self ? 1.4 : 1.1;
      if (!steady) ctx.setLineDash([10, 8]);
      else ctx.setLineDash([]);
      // La línea se parte en los bordes y sigue por el lado opuesto (toro).
      ctx.beginPath();
      for (const [ax, ay, bx, by] of wrappedPieces(ox, oy, ux, uy, len, W, H)) {
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
      }
      ctx.stroke();
      // Mira (crosshair) donde llegará el tiro: tamaño constante en pantalla.
      const k = 1 / Math.max(0.08, this.scale);
      const cx = wrapX(ox + ux * len);
      const cy = wrapY(oy + uy * len);
      const blocked = len < L - 1;
      const R = (self ? 13 : 10) * k;
      ctx.setLineDash([]);
      ctx.strokeStyle = blocked ? hexA('#ff5a4e', 0.95) : hexA(steady ? '#ffffff' : color, self ? 1 : 0.85);
      ctx.shadowColor = color;
      ctx.shadowBlur = 8;
      ctx.lineWidth = 2 * k;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.moveTo(cx + dx * R * 0.45, cy + dy * R * 0.45);
        ctx.lineTo(cx + dx * R * 1.55, cy + dy * R * 1.55);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = blocked ? '#ff5a4e' : color;
      ctx.beginPath();
      ctx.arc(cx, cy, 2.2 * k, 0, TAU);
      ctx.fill();
      if (self && hitFeedback) {
        ctx.strokeStyle = hitFeedback.color;
        ctx.lineWidth = 2.5 * k;
        ctx.beginPath();
        for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
          ctx.moveTo(cx + dx * R * 1.5, cy + dy * R * 1.5);
          ctx.lineTo(cx + dx * R * 0.8, cy + dy * R * 0.8);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawMayhem(ctx, view) {
    const mh = view.mayhem;
    const t = this.time;
    for (const s of mh?.strikes ?? []) {
      if (!this.vis(s.x, s.y, MAYHEM.orbital.radius + 10)) continue;
      const k = 1 - Math.max(0, s.left) / Math.max(0.01, s.total);
      const R = MAYHEM.orbital.radius;
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.fillStyle = `rgba(255, 61, 110, ${0.08 + k * 0.22})`;
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = `rgba(255, 61, 110, ${0.5 + 0.4 * Math.sin(t * 20)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, TAU);
      ctx.stroke();
      // El anillo interior se cierra: cuando toca el centro, cae el impacto.
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(4, R * (1 - k)), 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-R * 0.25, 0); ctx.lineTo(R * 0.25, 0);
      ctx.moveTo(0, -R * 0.25); ctx.lineTo(0, R * 0.25);
      ctx.stroke();
      ctx.restore();
    }
    for (const u of mh?.turrets ?? []) {
      if (!this.vis(u.x, u.y, 30)) continue;
      ctx.save();
      ctx.translate(u.x, u.y);
      const fading = u.left < 2 && Math.floor(t * 8) % 2 === 0;
      ctx.globalAlpha = fading ? 0.45 : 1;
      ctx.fillStyle = '#1b2233';
      ctx.strokeStyle = u.color;
      ctx.shadowColor = u.color;
      ctx.shadowBlur = 10;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        ctx.lineTo(Math.cos(a) * 12, Math.sin(a) * 12);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.rotate(u.angle);
      ctx.fillStyle = '#ffe066';
      ctx.fillRect(0, -2.5, 18, 5);
      ctx.restore();
    }
    for (const r of view.rails ?? []) {
      const k = Math.max(0, r.t / 0.4);
      const len = Math.hypot(r.bx - r.ax, r.by - r.ay);
      if (len <= 0) continue;
      const ox = ((r.ax % this.world.w) + this.world.w) % this.world.w;
      const oy = ((r.ay % this.world.h) + this.world.h) % this.world.h;
      const pieces = wrappedPieces(ox, oy, (r.bx - r.ax) / len, (r.by - r.ay) / len, len, this.world.w, this.world.h);
      const path = () => { ctx.beginPath(); for (const [ax, ay, bx, by] of pieces) { ctx.moveTo(ax, ay); ctx.lineTo(bx, by); } };
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = hexA(r.color, 0.35 * k);
      ctx.lineWidth = r.w * 2.2 * k + 2;
      path();
      ctx.stroke();
      ctx.strokeStyle = `rgba(255,255,255,${0.95 * k})`;
      ctx.lineWidth = Math.max(1, r.w * 0.5 * k);
      path();
      ctx.stroke();
      ctx.restore();
    }
  }

  /** Paneles de cristal de la Nebulosa: frenan naves, el rayo los cruza. */
  drawNebulaGlass(ctx, map) {
    const t = this.time;
    ctx.save();
    for (const g of map.glass) {
      if (!this.vis(g.x, g.y, g.r + 20)) continue;
      const x = g.x - g.w / 2;
      const y = g.y - g.h / 2;
      ctx.fillStyle = 'rgba(150, 225, 255, 0.10)';
      ctx.fillRect(x - 3, y - 3, g.w + 6, g.h + 6);
      ctx.fillStyle = 'rgba(190, 240, 255, 0.22)';
      ctx.fillRect(x, y, g.w, g.h);
      ctx.strokeStyle = 'rgba(205, 245, 255, 0.85)';
      ctx.lineWidth = Math.max(1.2, 1.6 / (this.scale || 1));
      ctx.strokeRect(x, y, g.w, g.h);
      // Brillo que recorre el panel.
      const long = Math.max(g.w, g.h);
      const k = ((t * 0.35 + (g.x + g.y) * 0.001) % 1.4) - 0.2;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
      const a0 = Math.max(0, k * long);
      const a1 = Math.min(long, k * long + Math.min(48, long * 0.18));
      if (a1 > a0) {
        if (g.h > g.w) ctx.fillRect(x, y + a0, g.w, a1 - a0);
        else ctx.fillRect(x + a0, y, a1 - a0, g.h);
      }
    }
    ctx.restore();
  }

  /** Nubes de la Nebulosa (lentas, violeta y turquesa). */
  drawNebulaFog(ctx, map) {
    const t = this.time;
    ctx.save();
    for (let i = 0; i < map.fog.length; i++) {
      const f = map.fog[i];
      if (!this.vis(f.x, f.y, f.r + 40)) continue;
      const pulse = 1 + Math.sin(t * 0.6 + i * 1.7) * 0.03;
      const r = f.r * 1.12 * pulse;
      const g = ctx.createRadialGradient(f.x, f.y, f.r * 0.1, f.x, f.y, r);
      g.addColorStop(0, 'rgba(120, 70, 190, 0.80)');
      g.addColorStop(0.62, 'rgba(70, 60, 160, 0.74)');
      g.addColorStop(0.86, 'rgba(40, 110, 150, 0.40)');
      g.addColorStop(1, 'rgba(20, 60, 110, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(f.x, f.y, r, 0, Math.PI * 2);
      ctx.fill();
      // Jirones que giran despacio.
      for (let j = 0; j < 3; j++) {
        const a = t * (0.08 + j * 0.03) * (i % 2 ? 1 : -1) + j * 2.1 + i;
        const d = f.r * (0.28 + j * 0.16);
        ctx.fillStyle = `rgba(${170 - j * 30}, ${120 + j * 40}, 230, 0.13)`;
        ctx.beginPath();
        ctx.ellipse(f.x + Math.cos(a) * d, f.y + Math.sin(a) * d, f.r * 0.42, f.r * 0.22, a, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  neonHullOf(p) {
    return this.graphicsStyle === 'neon' ? neonHull(p.appearanceId ?? p.specialization) : null;
  }

  hullScaleOf(p, hull) {
    return (this.hullScales[hull.id] ?? 1) * shipScale(p.buffs);
  }

  drawShip(ctx, p, isSelf, opts = {}) {
    const teamColor = TEAM_COLORS[p.team];
    const color = p.color ?? teamColor ?? '#9fc4ff';
    const neonStyle = this.graphicsStyle === 'neon';
    const hull = opts.hull === undefined ? this.neonHullOf(p) : opts.hull;
    const visualScale = hull ? (opts.visualScale ?? this.hullScaleOf(p, hull)) : 1;
    const sprite = hull ? selectHullSprite(this.neonTextures, hull, p.team, this.scale * this.dpr * visualScale) : null;
    const extent = sprite ? hull.extent * visualScale : 0;
    // Clase de nave: la Pesada se ve más grande y la Ligera más chica.
    const sc = shipScale(p.buffs) * (p.classLook ?? 1);
    const texture = this.graphicsStyle === 'remastered' && p.specialization === 'guardiana'
      ? guardianaTexture(this.guardianaTextures, p.team, this.scale * this.dpr * SHIP.radius * (p.downed === true ? 1 : sc))
      : null;

    // Nave derribada: casco averiado, SOS, temporizador y progreso de rescate.
    if (p.downed === true) {
      const info = tacticalPlayer(p, TACTICAL);
      drawDownedShip(ctx, p, {
        time: this.time,
        radius: SHIP.radius,
        color: sprite ? teamColor ?? color : color,
        scale: this.scale,
        isSelf,
        info,
        label: downedBadgeLabel(p, isSelf),
        seconds: TACTICAL.downed.seconds,
        downedMaxHp: TACTICAL.downed.hp,
        helpInRange: opts.helpInRange === true,
        hullTexture: texture,
        sprite, hull, visualScale,
        showLocator: !neonStyle,
      });
      return;
    }

    const protectedNow = p.protected > 0;
    const blink = protectedNow && Math.floor(this.time * 8) % 2 === 0;
    const plasmaFlicker = p.plasma ? 0.85 + Math.sin(this.time * 30) * 0.12 : 0;

    // Referencia visual de la propia nave cuando la escala es pequeña (arena
    // enorme vista completa o zoom "Lejos"): el casco no cambia de tamaño.
    // Aros alrededor de la nave, de dentro hacia fuera y con separación
    // constante en PANTALLA (no se enciman en ningún zoom ni con mini/gigante):
    //   aro de piloto (18 px) · protección (22 px) · esquiva o referencia (26 px).
    const ringK = 1 / Math.max(this.scale, 0.08);
    // La referencia blanca solo hace falta sin el dial de esquiva (que ya
    // marca la propia nave en los modos tácticos).
    if (!neonStyle && isSelf && this.scale < 0.55 && !opts.tactical) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 1.2 / this.scale;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(SHIP.radius * sc + 19, 26 * ringK), 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // Caos total: aura bajo el casco (estrella, ascensión, turbo, cepo).
    if (p.buffs) this.drawMayhemAura(ctx, p, sc);

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.globalAlpha = protectedNow && blink ? 0.55 : 1;
    if (sprite) {
      ctx.save();
      if (visualScale !== 1) ctx.scale(visualScale, visualScale);
    } else if (sc !== 1) ctx.scale(sc, sc);

    if (p.thrusting) {
      drawHullThruster(ctx, p.model, {
        color: sprite ? teamColor ?? color : color,
        boosting: p.boosting,
        radius: sprite ? hull.thrustSize : SHIP.radius,
        thrusters: sprite ? hull.thrusters : texture ? GUARDIANA_THRUSTERS : undefined,
      });
    }
    if (sprite) {
      drawSpriteLayer(ctx, sprite.body, hull, 1, sprite.padding);
      if (sprite.charge && p.charging && p.charge01 > 0) drawSpriteLayer(ctx, sprite.charge, hull, Math.min(1, p.charge01));
      if (sprite.shieldLight && p.plasma) drawSpriteLayer(ctx, sprite.shieldLight, hull, plasmaFlicker);
      if (p.muzzleFlash > 0) drawMuzzleFlash(ctx, hull.muzzle, p.muzzleFlash, teamColor ?? color);
      ctx.restore();
      if (sc !== 1) ctx.scale(sc, sc);
    } else {
      const star = (p.buffs?.star ?? 0) > 0;
      const ascend = (p.buffs?.ascend ?? 0) > 0;
      const hullColor = star ? `hsl(${(this.time * 540) % 360}, 100%, 66%)` : ascend ? '#ffd84a' : color;
      if (texture) drawGuardianaHull(ctx, texture, SHIP.radius, star || ascend ? hullColor : null);
      else drawShipHull(ctx, p.model, { color: hullColor, isSelf, radius: SHIP.radius, time: this.time });
    }

    // Marca de buffs activos sobre el casco (rápido / triple).
    if (p.rapid) {
      ctx.beginPath();
      ctx.moveTo(-SHIP.radius * 1.05, -6);
      ctx.lineTo(-SHIP.radius * 1.6, 0);
      ctx.lineTo(-SHIP.radius * 1.05, 6);
      ctx.strokeStyle = powerupInfo('rapid').color;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (p.spread) {
      ctx.strokeStyle = powerupInfo('spread').color;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(SHIP.radius + 2, -5);
      ctx.lineTo(SHIP.radius + 11, -9);
      ctx.moveTo(SHIP.radius + 2, 5);
      ctx.lineTo(SHIP.radius + 11, 9);
      ctx.stroke();
    }
    ctx.restore();

    // Halo de protección
    if (protectedNow) {
      ctx.save();
      ctx.globalAlpha = 0.42 + 0.22 * Math.sin(this.time * 9);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.6, 1.6 * ringK);
      ctx.setLineDash([5 * Math.max(1, ringK), 5 * Math.max(1, ringK)]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(SHIP.radius * sc + 12, 22 * ringK), 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // Escudo de powerup: burbuja sólida y giratoria.
    if (p.shield) {
      ctx.save();
      const shieldColor = powerupInfo('shield').color;
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = shieldColor;
      ctx.shadowColor = shieldColor;
      ctx.shadowBlur = 16;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, SHIP.radius * sc + 13, this.time * 1.4, this.time * 1.4 + TAU * 0.82);
      ctx.stroke();
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = shieldColor;
      ctx.beginPath();
      ctx.arc(p.x, p.y, SHIP.radius * sc + 13, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    // Láser cargándose (Francotiradora): brillo en el morro que crece con la
    // carga y, en la propia nave, el alcance que tendrá el disparo.
    if (p.charging) {
      const c = Math.max(0, Math.min(1, p.charge01 ?? 0));
      const nose = SHIP.radius * sc + 4;
      const buster = p.chargeKind === 'buster';
      // Cañón: amarillo con la bola mediana, color de equipo con la grande.
      // Parpadea cuando la bola está lista.
      const beamColor = teamColor ?? '#9ff0ff';
      const lvl2 = buster && p.busterStage === 2;
      const chargeColor = buster ? (lvl2 ? beamColor : p.busterStage === 1 ? '#ffe066' : '#ffffff') : beamColor;
      ctx.save();
      // La textura emisiva Neón ocupa el lugar del brillo del morro.
      if (!sprite?.charge || buster) {
        const nx = p.x + Math.cos(p.angle) * nose;
        const ny = p.y + Math.sin(p.angle) * nose;
        ctx.shadowColor = chargeColor;
        ctx.shadowBlur = 10 + c * 18;
        ctx.fillStyle = chargeColor;
        ctx.globalAlpha = (0.55 + c * 0.45) * (lvl2 ? 0.75 + Math.sin(this.time * 28) * 0.25 : 1);
        ctx.beginPath();
        ctx.arc(nx, ny, buster ? 3 + c * 8 : 2.5 + c * 4.5, 0, TAU);
        ctx.fill();
        if (buster && c > 0.2) {
          // Chispas que giran alrededor de la nave mientras carga.
          ctx.globalAlpha = 0.6;
          ctx.lineWidth = 2;
          ctx.strokeStyle = chargeColor;
          const r = SHIP.radius * sc + 6 + c * 6;
          for (let i = 0; i < 3; i++) {
            const a = this.time * (6 + c * 8) + (i * TAU) / 3;
            ctx.beginPath();
            ctx.arc(p.x, p.y, r, a, a + 0.5);
            ctx.stroke();
          }
        }
      }
      const laserAngle = p.guideAngle === undefined ? p.angle : p.guideAngle;
      if (isSelf && Number.isFinite(p.laserGuideRange) && Number.isFinite(laserAngle)) {
        const len = p.laserGuideRange;
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 0.22 + c * 0.25;
        ctx.strokeStyle = chargeColor;
        ctx.lineWidth = Math.max(1, 1.2 / Math.max(this.scale, 0.08));
        ctx.setLineDash([10, 8]);
        ctx.beginPath();
        const dx = Math.cos(laserAngle);
        const dy = Math.sin(laserAngle);
        const end = nose + len;
        // En cascos grandes la guía empieza delante del cañón y termina en el alcance real.
        const start = sprite ? Math.min(end, Math.max(nose, hull.muzzle.x * visualScale)) : nose;
        ctx.moveTo(p.x + dx * start, p.y + dy * start);
        ctx.lineTo(p.x + dx * end, p.y + dy * end);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Escudo de plasma de la Pesada: arco brillante que cubre el frente.
    if (p.plasma) {
      ctx.save();
      // Por fuera de todos los aros (piloto, protección, esquiva).
      const k = 1 / Math.max(this.scale, 0.08);
      const r = Math.max(SHIP.radius * sc + 27, 33 * k);
      const arc = 1.2; // = PLASMA_SHIELD.arc
      const width = Math.max(5, 4 * k);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, p.angle - arc, p.angle + arc);
      if (sprite?.shieldLight) {
        ctx.strokeStyle = `rgba(115, 220, 255, ${plasmaFlicker * 0.30})`;
        ctx.lineWidth = width * 1.9;
        ctx.stroke();
      } else {
        ctx.shadowColor = '#9be7ff';
        ctx.shadowBlur = 22;
      }
      ctx.strokeStyle = `rgba(185, 240, 255, ${plasmaFlicker})`;
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = '#9be7ff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, p.angle - arc, p.angle + arc);
      ctx.arc(p.x, p.y, r * 0.78, p.angle + arc, p.angle - arc, true);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Aro de piloto humano: identifica tu nave (y la de tus amigos) frente a
    // bots, asteroides y fondo, con grosor constante en pantalla.
    if (!neonStyle && !p.bot) {
      ctx.save();
      const k = 1 / Math.max(this.scale, 0.08);
      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 8;
      ctx.lineWidth = Math.max(2, 2.2 * k);
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(SHIP.radius * sc + 7, 18 * k), 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // Nombre + barra de vida (legibles a cualquier escala).
    const labelScale = Math.min(1, 1 / Math.max(this.scale, 0.25));
    const lift = Math.max(SHIP.radius * sc + 16, 26 / this.scale, extent + 7);
    ctx.save();
    ctx.font = `600 ${Math.max(11, 12 * labelScale)}px ui-monospace, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.fillStyle = hexA(color, 0.9);
    ctx.fillText(p.name ?? '', p.x, p.y - lift);

    const w = Math.max(34, 30 * labelScale);
    const barY = p.y - lift + 5;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(p.x - w / 2, barY, w, 3.5);
    const hpFrac = Math.max(0, Math.min(1, p.hp / SHIP.maxHp));
    ctx.fillStyle = hpFrac > 0.55 ? '#6ef7a8' : hpFrac > 0.28 ? '#ffd166' : '#ff6b5e';
    ctx.fillRect(p.x - w / 2, barY, w * hpFrac, 3.5);
    ctx.restore();

    // La insignia de piloto sigue disponible en todos los estilos.
    if (p.badge) {
      if (!neonStyle) this.drawSpawnBeacon(ctx, p, color);
      this.drawBadge(ctx, p, color, isSelf);
    }

    // Indicadores propios del prototipo táctico (solo la propia nave).
    // Con el rifle (Francotiradores o arma sniper) la única mira es la del
    // francotirador (`drawSniperSights`): no se dibuja la retícula genérica.
    if (opts.tactical && isSelf) this.drawTacticalSelf(ctx, p, opts.mode, extent);
    else if (isSelf && p.aiming && opts.mode !== 'asteroids' && p.weapon !== 'sniper') {
      drawAimReticle(ctx, p, { time: this.time, scale: Math.max(0.08, this.scale), charge01: p.aimCharge ?? 0, aimAngle: p.angle });
    }
  }

  /** Dial de recarga de la esquiva alrededor del casco. */
  drawDashDial(ctx, p, info) {
    const dash = dashState(info, this.dashCooldown);
    const ready = dash.ready;
    const frac = dash.fraction;
    // Por fuera del aro de piloto y de la protección en cualquier zoom, y
    // creciendo con la nave (gigante / mini / ascensión).
    const ringK = 1 / Math.max(this.scale, 0.08);
    const ringR = Math.max(SHIP.radius * shipScale(p.buffs) * (p.classLook ?? 1) + 19, 26 * ringK);

    if (Array.isArray(p.dashCharges) && !dash.zero) {
      ctx.save();
      ctx.lineWidth = Math.max(2.6, 2.4 * ringK);
      for (let i = 0; i < 2; i++) {
        const start = -Math.PI / 2 + i * Math.PI + 0.10;
        const span = Math.PI - 0.20;
        const fraction = Math.max(0, Math.min(1, 1 - p.dashCharges[i] / dash.cooldown));
        ctx.strokeStyle = 'rgba(150, 175, 205, 0.25)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, ringR, start, start + span);
        ctx.stroke();
        if (fraction > 0) {
          ctx.strokeStyle = p.dashCharges[i] <= 0 ? '#7ef7c8' : 'rgba(143, 176, 208, 0.85)';
          ctx.beginPath();
          ctx.arc(p.x, p.y, ringR, start, start + span * fraction);
          ctx.stroke();
        }
      }
      ctx.restore();
    } else {
      ctx.save();
      ctx.strokeStyle = 'rgba(150, 175, 205, 0.16)';
      ctx.lineWidth = Math.max(2.2, 2 * ringK);
      ctx.beginPath();
      ctx.arc(p.x, p.y, ringR, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = ready ? '#7ef7c8' : 'rgba(143, 176, 208, 0.75)';
      ctx.lineWidth = Math.max(2.6, 2.4 * ringK);
      if (ready) {
        ctx.shadowColor = '#7ef7c8';
        ctx.shadowBlur = 10;
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, ringR, -Math.PI / 2, -Math.PI / 2 + TAU * frac);
      ctx.stroke();
      ctx.restore();
    }
  }

  /** Retícula y arma equipada de la nave propia. */
  drawTacticalSelf(ctx, p, mode, extent = 0) {
    const info = tacticalPlayer(p, TACTICAL);
    // En Neón, la recarga de esquiva se lee en el HUD.
    if (this.graphicsStyle !== 'neon') this.drawDashDial(ctx, p, info);

    // Retícula de apuntado (botón derecho / LT-L2): pequeña, con la carga
    // estable del disparo. Nunca cambia el zoom: se dibuja en unidades de mundo.
    // Va ANTES del corte por insignia: el apuntado no se pierde al reaparecer.
    if (info.aiming && mode !== 'asteroids' && p.weapon !== 'sniper') {
      drawAimReticle(ctx, p, {
        time: this.time,
        scale: Math.max(0.08, this.scale),
        charge01: info.aimCharge,
        aimAngle: Number.isFinite(p.aimAngle) ? p.aimAngle : p.angle,
      });
    }

    if (p.badge) return; // la insignia de reaparición ya ocupa esa franja

    const kind = weaponKind(p);
    const plasma = kind === 'plasma';
    const style = WEAPON_STYLE[kind] ?? WEAPON_STYLE.auto;
    const scale = Math.max(0.08, this.scale);
    const k = Math.max(0.6, Math.min(2.6, 1 / scale));
    const fontPx = Math.max(9, 10 * Math.min(k, 1.4));
    // Munición del arma especial: el sniper y el boomer sólo se pueden pedir si
    // quedan balas, así que el contador forma parte de la lectura de estado.
    const ammo = kind === 'sniper' ? info.ammoSniper : kind === 'boomer' ? info.ammoBoomer : 0;
    const chip = kind === 'sniper' || kind === 'boomer' ? `${style.label} ${ammo}` : style.label;
    const accent = style.accent;
    const cy = p.y + Math.max(SHIP.radius + 14, 19 / scale, extent + 8);

    ctx.save();
    ctx.font = `700 ${fontPx}px ui-monospace, Menlo, monospace`;
    const textW = ctx.measureText(chip).width;
    const h = fontPx * 1.5;
    const dots = plasma ? 3 : kind === 'sniper' || kind === 'boomer' ? Math.min(4, ammo) : 0;
    const dotsW = dots > 0 ? dots * h * 0.34 + h * 0.36 : 0;
    const w = Math.max(30, textW + dotsW + fontPx * 1.2);
    const left = p.x - w / 2;
    ctx.globalAlpha = 0.92;
    panelPath(ctx, left, cy - h / 2, w, h, h / 2);
    ctx.fillStyle = 'rgba(4, 8, 18, 0.72)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    if (dots > 0) {
      ctx.fillStyle = accent;
      for (let i = 0; i < dots; i++) {
        ctx.beginPath();
        ctx.arc(left + h * 0.34 + i * h * 0.34, cy, Math.max(0.9, fontPx * 0.13), 0, TAU);
        ctx.fill();
      }
    }
    ctx.fillStyle = hexA(accent, 0.95);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(chip, left + dotsW + fontPx * 0.6 + textW / 2, cy + 0.5);
    ctx.restore();
  }

  /**
   * Faro de reaparición: tres anillos del color de la nave que se cierran sobre
   * ella y una flecha grande que parpadea. Tamaño constante en PANTALLA, así se
   * ve igual en la vista de arena completa de la TV que en el celular.
   */
  drawSpawnBeacon(ctx, p, color) {
    const t = p.badge.progress;            // 0 → 1 en SPAWN_BADGE_MS
    const k = 1 / Math.max(this.scale, 0.08);
    const near = Math.max(SHIP.radius * shipScale(p.buffs) * (p.classLook ?? 1) + 8, 20 * k);
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 18;
    // Anillos que convergen (3 pulsos en los primeros 2/3 del tiempo).
    if (t < 0.67) {
      const phase = (t / 0.67 * 3) % 1;
      const ease = 1 - (1 - phase) ** 3;
      const r = near + (170 * k - near) * (1 - ease);
      ctx.globalAlpha = 0.95 - phase * 0.55;
      ctx.lineWidth = 5 * k;
      ctx.strokeStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, TAU);
      ctx.stroke();
      ctx.lineWidth = 3 * k;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    // Flecha grande que apunta a la nave y parpadea (encendida/apagada).
    const on = Math.sin(t * Math.PI * 10) > -0.35;
    if (on) {
      const size = 30 * k;
      const bob = Math.sin(this.time * 9) * 4 * k;
      const flip = p.y - near - size * 1.6 < 0; // pegada al borde superior → por debajo
      const dir = flip ? -1 : 1;
      const tipY = p.y - dir * (near + 20 * k + bob);
      const baseY = tipY - dir * size;
      ctx.globalAlpha = 1 - Math.max(0, t - 0.8) * 4;
      ctx.beginPath();
      ctx.moveTo(p.x, tipY);
      ctx.lineTo(p.x - size * 0.62, baseY);
      ctx.lineTo(p.x + size * 0.62, baseY);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 3 * k;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Indicador sobre la nave al reaparecer: número de plaza estable (1P, 2P…),
   * con "TÚ" añadido en la propia. Grande y legible al escalar la arena,
   * parpadea y se desvanece al agotarse.
   */
  drawBadge(ctx, p, color, isSelf) {
    const { label, progress } = p.badge;
    if (!label) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Las etiquetas conservan un mínimo de 12 px CSS aunque la escala del mundo
    // sea pequeña (arena enorme o zoom "Lejos").
    const size = Math.max(isSelf ? 22 : 20, 12 / this.scale);
    ctx.font = `700 ${size}px ui-monospace, Menlo, monospace`;

    const w = Math.max(64, ctx.measureText(label).width + Math.max(26, 12 / this.scale));
    const h = Math.max(28, 20 / this.scale);
    const margin = Math.max(12, 3 / this.scale);
    const gap = Math.max(90, h / 2 + 80 / this.scale);
    const above = p.y - SHIP.radius - gap;
    const belowGap = Math.max(30, h / 2 + 12 / this.scale);
    const preferredY = above - h / 2 < margin ? p.y + SHIP.radius + belowGap : above;
    const x = clampRange(p.x, margin + w / 2, this.world.w - margin - w / 2);
    const y = clampRange(preferredY, margin + h / 2, this.world.h - margin - h / 2);
    const radius = Math.max(8, 5 / this.scale);
    ctx.globalAlpha = 0.45 + 0.55 * Math.abs(Math.sin(this.time * 6)) * (1 - progress * 0.7);
    ctx.fillStyle = 'rgba(4, 8, 18, 0.78)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x - w / 2, y - h / 2, w, h, radius);
    else ctx.rect(x - w / 2, y - h / 2, w, h);
    ctx.fill();
    ctx.strokeStyle = isSelf ? '#ffffff' : color;
    ctx.lineWidth = Math.max(isSelf ? 2.4 : 1.8, 1 / this.scale);
    ctx.stroke();

    ctx.fillStyle = isSelf ? '#ffffff' : hexA(color, 0.95);
    ctx.fillText(label, x, y + 1);
    ctx.restore();
  }

  /** Posición en pantalla de un punto del mundo con la cámara activa. */
  screenOf(x, y) {
    return screenPoint(this.camera, this.world, x, y);
  }
}

function clampRange(value, min, max) {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

function hexA(hex, alpha) {
  if (hex.startsWith('rgba') || hex.startsWith('rgb')) return hex;
  const v = hex.replace('#', '');
  const bigint = parseInt(v.length === 3 ? v.split('').map((c) => c + c).join('') : v, 16);
  const r = (bigint >> 16) & 255;
  const g = (bigint >> 8) & 255;
  const b = bigint & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
