// Orbit Hill — cliente.
// Autoridad total del servidor: este archivo solo envía intenciones, interpola
// el estado autoritativo y predice localmente SU PROPIA nave para que se sienta
// fluida (la corrección se hace suave, jamás hacia atrás).

import {
  WORLD,
  HILL,
  SHIP,
  BULLET,
  KNOCKOUT,
  TEAM_COLORS,
  CHAOS_MIX_MODES,
  TEAM_LABEL,
  SCORE_TO_WIN,
  MODE_LABEL,
  MODE_OBJECTIVE,
  MODE_DEFAULT,
  MODE_GROUPS,
  POWERUP_TYPES,
  POWERUP,
  powerupInfo,
  autoShotProfile,
  ARCADE,
  FLAG,
  STOCK_OPTIONS,
  STOCKS_DEFAULT,
} from '/shared/constants.js';
import { angleDelta, clamp, wrap } from '/shared/physics.js';
import { TACTICAL } from '/shared/tactical.js';
import { ARSENAL } from '/shared/arsenal.js';
import { SHIP_MODELS } from '/shared/ships.js';
import { createHangar, drawMapPreview, drawShipThumb } from './menu-ui.js';
import { preloadGuardianaTextures } from './guardiana-sprites.js';
import { HULL_SCALE_PRESETS, NEON_HULLS, preloadNeonSprites, sanitizeHullScale } from './sprite-hulls.js';
import { modelTag } from './ship-models.js';
import { BATTLEFIELDS, coverContact, inFog, pushOutOfGlass, sniperMap, SNIPER_FOG } from '/shared/battlefield.js';
import { busterLevel, busterSnapshotLevel, classesActive, laserRange, sanitizeShipClass, sanitizeLightSpecialization, sanitizeHeavySpecialization, sanitizeLaserSpecialization, sanitizeSupportSpecialization, sanitizeCannonSpecialization, sanitizeFighterSpecialization, shipClassFor } from '/shared/classes.js';

const ABILITY_LABEL = { plasma: 'ESCUDO', pulse: 'PULSO', smoke: 'HUMO' };
import { sanitizeName, sanitizeRoomCode, modeInfo, listModes } from '/shared/rules.js';
import { SpawnBadges } from '/shared/indicators.js';
import { ARCADE2, BOSSES, UPGRADES, waveInfo } from '/shared/arcade2.js';
import { MAYHEM_BUFFS, MAYHEM_EVENTS, mayhemSpeed } from '/shared/mayhem.js';
import { Net } from './net.js';
import { Sfx } from './audio.js';
import { MUZZLE_FLASH_SECONDS, Particles, Shake } from './fx.js';
import { Renderer } from './render.js';
import { Controller } from './gamepad.js';
import { GAMEPAD_PROFILES, loadGamepadProfile, saveGamepadProfile, gamepadProfile, profileControls } from './gamepad-profiles.js';
import { TouchController } from './touch.js';
import { couch, drawQr, joinUrl, keepAwake, PadPilots, resolveJoinBase } from './couch.js';
import {
  ARENAS,
  CAMERA_MODE_HINT,
  CAMERA_MODE_ICON,
  CAMERA_MODE_LABEL,
  DEFAULT_HILL_SECONDS,
  HILL_SECONDS_OPTIONS,
  ZOOM_PRESETS,
  arenaDims,
  arenaText,
  createRoomOptions,
  defaultCameraPrefs,
  hillSecondsLabel,
  hillSecondsText,
  loadArenaChoice,
  loadCameraPrefs,
  loadHillChoice,
  normalizeArena,
  normalizeCameraMode,
  normalizeHillSeconds,
  normalizeZoom,
  saveArenaChoice,
  saveCameraPrefs,
  saveHillChoice,
  zoomLabel,
} from './camera-options.js';
import { hillTarget, hillTimerText, sameWorld, viewConfig } from './worldview.js';
import {
  aimState,
  battlefieldChip,
  bounceState,
  cycleAvailableWeapon,
  dashState,
  downedStatusText,
  emptyTactical,
  inputWireIntent,
  nearestPad,
  nearestReviveTarget,
  padPromptText,
  parseBulletKind,
  parseTactical,
  reviveStatusText,
  sanitizeInputIntent,
  smokeRail,
  tacticalOf,
  weaponAvailable,
  weaponHudRows,
  weaponInfo,
} from './tactical-client.js';
import {
  ACTION_FIELDS,
  FLANK_KEYS,
  aimAngleFromPoint,
  battlefieldHint,
  battlefieldMeta,
  createActionLatch,
  createDashLatch,
  createInputSender,
  edgeTracker,
  flightHint,
  intentDigest,
  keyFlankAction,
  modelMeta,
  resolveFlightIntent,
  sanitizeBattlefieldChoice,
  sanitizeModelChoice,
} from './citadel-client.js';
import {
  advancePrediction,
  correctPrediction,
  interpolationFactor,
  lerpAngle,
  lerpPos,
  muzzlePoint,
  serverGuideAngle,
  torusDistance,
  SnapshotBuffer,
} from './motion.js';

const $ = (id) => document.getElementById(id);
const INTERP_DELAY = 95; // ms de colchón de interpolación (~2 snapshots)
// Snapshots ordenados por el reloj del servidor (tick): sin saltos hacia atrás
// aunque lleguen a tirones. El colchón crece solo si la red es irregular.
const snapBuf = new SnapshotBuffer({ tickRate: 60, baseDelay: INTERP_DELAY });

const el = {
  screen: $('screen'),
  hud: $('hud'),
  menu: $('menu'),
  lobby: $('lobby'),
  endgame: $('endgame'),
  help: $('help'),
  scoreboard: $('scoreboard'),
  rosterPanel: $('roster-panel'),
  rosterList: $('roster-list'),
  selfPanel: $('self-panel'),
  chatBox: $('chat-box'),
  chatLog: $('chat-log'),
  chatInput: $('chat-input'),
  killFeed: $('kill-feed'),
  toast: $('toast'),
  banner: $('connection-banner'),
  nameInput: $('name-input'),
  codeInput: $('code-input'),
  menuError: $('menu-error'),
  lobbyError: $('lobby-error'),
  lobbyCode: $('lobby-code'),
  scoreCyan: $('score-cyan'),
  scoreCoral: $('score-coral'),
  barCyan: $('bar-cyan'),
  barCoral: $('bar-coral'),
  timer: $('timer'),
  hillState: $('hill-state'),
  hpBar: $('hp-bar'),
  hpNum: $('hp-num'),
  boostBar: $('boost-bar'),
  boostNum: $('boost-num'),
  weaponVital: $('weapon-vital'),
  weaponStrip: $('weapon-strip'),
  weaponSeg: $('weapon-seg'),
  chaosArmoryBtn: $('chaos-armory-btn'),
  chaosArmoryTop: $('chaos-armory-top'),
  dashVital: $('dash-vital'),
  dashBar: $('dash-bar'),
  dashNum: $('dash-num'),
  smokeVital: $('smoke-vital'),
  smokeNum: $('smoke-num'),
  bounceVital: $('bounce-vital'),
  bounceBar: $('bounce-bar'),
  bounceNum: $('bounce-num'),
  aimVital: $('aim-vital'),
  aimNum: $('aim-num'),
  touchFire: $('touch-fire'),
  padPrompt: $('pad-prompt'),
  mapChip: $('map-chip'),
  modelPicker: $('model-picker'),
  hangarCanvas: $('hangar-canvas'),
  hangarName: $('hangar-name'),
  hangarTag: $('hangar-tag'),
  hangarPrev: $('hangar-prev'),
  hangarNext: $('hangar-next'),
  mapCards: $('map-cards'),
  modelNote: $('model-note'),
  battlefieldSelect: $('battlefield-select'),
  battlefieldNote: $('battlefield-note'),
  padHint: $('menu-pad-hint'),
  tacStatus: $('tac-status'),
  tacHint: $('tac-hint'),
  muteBtn: $('mute-btn'),
  fxVolume: $('fx-volume'),
  musicVolume: $('music-volume'),
  engineVolume: $('engine-volume'),
  soundPackBtn: $('sound-pack-btn'),
  soundPackMenuBtn: $('sound-pack-menu-btn'),
  soundPack: $('sound-pack'),
  soundPackList: $('sound-pack-list'),
  soundPackClose: $('sound-pack-close'),
  netStats: $('net-stats'),
  selfName: $('self-name'),
  selfTeam: $('self-team'),
  selfStats: $('self-stats'),
  roomMini: $('room-code-mini'),
  modeChip: $('mode-chip'),
  objectiveText: $('objective-text'),
  waveInfo: $('wave-info'),
  ffaBoard: $('ffa-board'),
  buffBar: $('buff-bar'),
  sbMode: $('sb-mode'),
  sbCyanLabel: $('sb-cyan-label'),
  sbCoralLabel: $('sb-coral-label'),
  scoreCyanLabel: $('score-cyan-label'),
  scoreCoralLabel: $('score-coral-label'),
  sbTeams: $('sb-teams'),
  sbFlat: $('sb-flat'),
  endMode: $('end-mode'),
  endTeams: $('end-teams'),
  endFlat: $('end-flat'),
  helpMode: $('help-mode'),
  modeButtons: $('mode-buttons'),
  modeNote: $('mode-note'),
  teamNote: $('team-note'),
  teamPicker: $('team-picker'),
  lobbyMode: $('lobby-mode'),
  lobbyObjective: $('lobby-objective'),
  lobbyRules: $('lobby-rules'),
  lobbyModes: $('lobby-modes'),
  lobbyTeamsGrid: $('lobby-teams-grid'),
  lobbyFlat: $('lobby-flat'),
  camBtn: $('cam-btn'),
  zoomSelect: $('zoom-select'),
  helpZoom: $('help-zoom'),
  cameraModes: $('camera-mode-buttons'),
  cameraNote: $('camera-note'),
  arenaSelect: $('arena-select'),
  hillCreate: $('hill-seconds-create'),
  stocksCreate: $('stocks-create'),
  lobbySettings: $('lobby-settings'),
  endSettings: $('end-settings'),
  helpSettings: $('help-settings'),
};

const renderer = new Renderer(el.screen, { world: WORLD, hill: HILL, cameraMode: 'overview' });
preloadGuardianaTextures().then((textures) => { renderer.guardianaTextures = textures; });
const sfx = new Sfx();
const particles = new Particles();
const muzzleFlashes = new Map();
const shake = new Shake();
const net = new Net({});
// Local diagnostics: never changes room settings or gameplay.
let debugFrames = 0, debugFps = 0, debugSnapshots = 0, debugSnapshotHz = 0, debugHttp = null, debugHttpBusy = false, debugHttpAt = 0;
let debugLoopMax = 0, debugLoopAt = performance.now(), debugHttpSampleAt = null;
setInterval(() => {
  const now = performance.now();
  if (net.debugEnabled && !document.hidden) debugLoopMax = Math.max(debugLoopMax, now - debugLoopAt - 100);
  debugLoopAt = now;
}, 100);
let debugMatchSequence = 0, debugMatchId = null, debugMatchLive = false, debugMatchRoom = null;
function debugMatchContext() {
  const live = state.screen !== 'menu' && (state.phase === 'countdown' || state.phase === 'playing');
  if (live && (!debugMatchLive || debugMatchRoom !== state.code)) {
    debugMatchId = ++debugMatchSequence;
    debugMatchRoom = state.code;
  }
  debugMatchLive = live;
  return debugMatchId;
}
function debugRole() { return couch.tv ? 'tv' : padMode && padAvailable() ? 'controller' : 'player'; }
net.debugContext = () => ({ matchId: debugMatchContext(), phase: state.screen === 'menu' ? 'menu' : state.phase, mode: state.mode, map: state.battlefield, tv: !!couch.tv, role: debugRole(), hidden: document.hidden, fps: debugFps, snapshotHz: debugSnapshotHz, httpRtt: debugHttp, httpSampleAt: debugHttpSampleAt, clientLoopMaxMs: Math.round(debugLoopMax), players: [...state.roster.values()].filter(p => !p.bot).length, bots: [...state.roster.values()].filter(p => p.bot).length });
const debugPanel = document.createElement('aside');
debugPanel.hidden = true;
debugPanel.style.cssText = 'position:fixed;top:env(safe-area-inset-top,0px);right:0;z-index:9999;background:transparent;color:white;padding:4px;font:10px monospace;max-width:70vw;max-height:75vh;overflow:visible;pointer-events:none;text-shadow:0 1px 3px #000';
const debugLauncher = document.createElement('button');
debugLauncher.type = 'button';
debugLauncher.textContent = 'NET';
debugLauncher.hidden = true;
debugLauncher.style.cssText = 'position:fixed;top:calc(env(safe-area-inset-top,0px) + 42px);right:env(safe-area-inset-right,0px);z-index:10000;background:transparent;color:white;text-shadow:0 1px 3px #000;border:1px solid #64748b;border-radius:4px;padding:6px;font:11px monospace;touch-action:manipulation';
debugLauncher.addEventListener('click', () => toggleNetworkDebug(!net.debugEnabled));
const debugText = document.createElement('pre');
debugText.style.margin = '0';
const debugExport = document.createElement('button');
debugExport.textContent = 'Export JSON';
debugExport.onclick = () => {
  const blob = new Blob([JSON.stringify({ version: '2.3', exportedAt: new Date().toISOString(), device: navigator.userAgent, role: debugRole(), samples: net.samples, matches: [...new Set(net.samples.filter(s => s.matchId != null).map(s => s.matchId))].map(id => ({ id, samples: net.samples.filter(s => s.matchId === id).length })), spikes: net.samples.filter(s => s.rtt >= 200).map(s => ({ time: s.time, matchId: s.matchId, rtt: s.rtt, clientLoopMaxMs: s.clientLoopMaxMs, httpRtt: s.httpRtt, httpSampleAt: s.httpSampleAt, clientMetrics: s.clientMetrics, nearbyIncidents: s.nearbyIncidents })), timeouts: net.pingTimeouts }, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = 'orbit-hill-network.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const debugClose = document.createElement('button');
debugClose.textContent = '×';
function toggleNetworkDebug(enabled) {
  net.debugEnabled = enabled;
  debugPanel.hidden = !enabled;
  if (enabled) { resetDebug(); setDebugCompact(padModeActive()); }
  debugLauncher.hidden = !padModeActive() || enabled;
}
debugClose.onclick = () => toggleNetworkDebug(false);
function resetDebug() {
  net.debugEpoch++; net.clientMetrics = net.newClientMetrics(); debugLoopMax = 0; debugLoopAt = performance.now(); debugHttpSampleAt = null; net.samples = []; net.debugPending.clear(); net.pingTimeouts = 0;
  debugFrames = debugSnapshots = debugFps = debugSnapshotHz = 0; debugHttp = null; debugLast = performance.now(); debugText.textContent = 'Waiting for samples…';
}
const debugReset = document.createElement('button'); debugReset.textContent = 'Reset Statistics'; debugReset.onclick = resetDebug;
const debugGraph = document.createElement('canvas'); debugGraph.width = 260; debugGraph.height = 70; debugGraph.style.maxWidth = '100%';
const debugCompact = document.createElement('button');
debugCompact.textContent = 'Compact';
let compact = false;
function setDebugCompact(on) { compact = on; debugText.hidden = on; debugGraph.hidden = on; debugExport.hidden = on; debugReset.hidden = on; debugCompact.textContent = on ? 'NET · '+net.ping+' ms' : 'Compact'; }
debugCompact.onclick = () => setDebugCompact(!compact);
for (const button of [debugExport, debugReset, debugClose, debugCompact]) {
  button.style.cssText = 'pointer-events:auto;font:10px monospace;padding:3px;margin:1px;background:rgba(16,24,39,.75);color:white;border:1px solid #64748b;border-radius:4px';
}
debugPanel.append(debugCompact, debugClose, debugText, debugGraph, debugExport, debugReset);
document.body.append(debugPanel, debugLauncher);
let debugLast = performance.now(), lastLoopSample = null;
setInterval(() => {
  const now = performance.now();
  debugFps = Math.round(debugFrames * 1000 / Math.max(1, now - debugLast));
  debugSnapshotHz = debugSnapshots * 1000 / Math.max(1, now - debugLast);
  debugSnapshots = 0; debugFrames = 0; debugLast = now;
  if (!net.debugEnabled) return;
  const phase = net.debugContext().phase;
  const samples = net.samples.filter(s => s.matchId === debugMatchId && s.phase === phase && s.endPhase === phase && !s.hidden);
  if (!debugHttpBusy && now - debugHttpAt >= 5000) {
    debugHttpBusy = true; debugHttpAt = now; const epoch = net.debugEpoch;
    const abort = new AbortController(); const timer = setTimeout(() => abort.abort(), 4000);
    fetch('/network-ping', {cache:'no-store', signal:abort.signal}).then(r => { if (r.status === 204 && epoch === net.debugEpoch) { debugHttp = Math.round(performance.now()-now); debugHttpSampleAt = Date.now(); } }).catch(() => {}).finally(() => {clearTimeout(timer); debugHttpBusy = false;});
  }
  const latest = net.samples.at(-1);
  if (latest && latest.time !== lastLoopSample) { lastLoopSample = latest.time; debugLoopMax = 0; }
  if (compact) { debugCompact.textContent = 'NET · '+net.ping+' ms'; return; }
  const ctx = debugGraph.getContext('2d'); ctx.clearRect(0,0,260,70);
  const recent = samples.slice(-60);
  for (const [key, color, scale] of [['rtt','#60a5fa',Math.max(200,...recent.map(s=>s.rtt))],['fps','#4ade80',65]]) {
    ctx.strokeStyle=color; ctx.beginPath(); recent.forEach((s,i)=>{const x=i*260/59,y=70-68*Math.min(1,(s[key]??0)/scale); if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}); ctx.stroke();
  }
  const rtts = samples.map(s => s.rtt);
  const jitter = rtts.length > 1 ? Math.round(rtts.slice(1).reduce((sum, v, i) => sum + Math.abs(v-rtts[i]), 0)/(rtts.length-1)) : 0;
  const d = net.serverDebug;
  const incident = d?.incidents?.at(-1);
  const correlated = samples.filter(s => s.nearbyIncidents?.length).at(-1);

  debugText.textContent = [
    'NETWORK DEBUG v2.3 | '+phase, 'RTT: '+net.ping+' ms | phase avg: '+(rtts.length ? Math.round(rtts.reduce((a,b)=>a+b,0)/rtts.length) : '—'),
    'HTTP: '+(debugHttp ?? '—')+' ms | Snap: '+debugSnapshotHz.toFixed(1)+' Hz',
    'Tick Hz: '+(d?.tickHz?.toFixed(1) ?? '—')+' | Max delay: '+(d?.maxTimerDelayMs ?? '—')+' ms',
    'Role: '+debugRole()+' | Mode: '+state.mode,
    'Graph: RTT blue / FPS green',
    'Min/max: '+(rtts.length ? Math.min(...rtts)+'/'+Math.max(...rtts) : '—'),
    'Jitter: '+jitter+' ms | FPS: '+debugFps,
    'Client loop max: '+(latest?.clientLoopMaxMs ?? '—')+' ms',
    'Parse/dispatch max: '+(latest?.clientMetrics?.maxParseMs?.toFixed(2) ?? '—')+'/'+(latest?.clientMetrics?.maxDispatchMs?.toFixed(2) ?? '—')+' ms',
    'RX chars/s: '+(latest?.clientMetrics ? Math.round(latest.clientMetrics.textChars*1000/latest.clientMetrics.windowMs) : '—'),
    'Client queue: '+(net.socket?.bufferedAmount ?? 0)+' B',
    'Server tick: '+(Number.isFinite(d?.tickMs) ? d.tickMs.toFixed(1)+' ms' : '—'),
    'Timer delay: '+(d ? d.timerDelayMs+' ms' : '—'),
    'Server queue: '+(d?.buffered ?? '—')+' B',
    'Connections: '+(d?.connections ?? '—'),
    'CPU/RAM: '+(d?.resources?.cpuPercent ?? '—')+'% / '+(d?.resources ? Math.round(d.resources.rssBytes/1048576)+' MB' : '—'),
    'GC: '+(d?.gc?.count ?? '—')+' | EL max: '+(d?.eventLoop?.maxMs ?? '—')+' ms',
    'Incidents > '+(d?.budgetMs ?? 16.67)+' ms: '+(d?.incidents?.length ?? '—')+' | Timeouts: '+net.pingTimeouts,
    'Last incident: '+(incident ? new Date(incident.at).toISOString()+' / '+incident.tickMs+' ms' : '—'),
    'RTT overlap: '+(correlated ? correlated.rtt+' ms @ '+new Date(correlated.time).toISOString() : '—')
  ].join('\n');
}, 1000);

const controller = new Controller();
let controllerProfileChoice = 'citadel';
const badges = new SpawnBadges();

// ────────────────────────────────── LAB CIUDADELA: flancos y ritmo de envío
// Instancias declaradas ANTES de cualquier setScreen(): `resetMatchState` y
// `releaseFlight` las usan ya en el arranque (un `const` sin inicializar aquí
// sería un ReferenceError en el primer frame, no un error de sintaxis).
//   · `inputSender`: planifica el envío del input (30 Hz, tope 60/s).
//   · `edges`: detecta flancos de humo/rebote (mantener no repite).
//   · `actions`: retiene un flanco hasta que viaja de verdad en un mensaje.
//   · `arenaEdges`: flancos de cambios de arena/mapa.
const inputSender = createInputSender({});
const edges = edgeTracker();
const actions = createActionLatch();
const dashActions = createDashLatch();
const arenaEdges = edgeTracker();
// Ratón en espacio de PANTALLA; el ángulo se calcula contra el mundo real.
const mouse = { x: 0, y: 0, inside: false, aiming: false, fire: false };

// ───────────────────────────────────── preferencias individuales de vista
// Cámara independiente de los controles: se guarda por jugador y se aplica
// EN VIVO (botón del HUD, ayuda, tecla C y selector de zoom).
const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return null; // modo privado: se juega con los valores por defecto
  }
})();
const defaultPrefs = defaultCameraPrefs(navigator, {
  coarsePointer: matchMedia('(pointer: coarse)').matches,
});
const cameraPrefs = loadCameraPrefs(storage, defaultPrefs);
renderer.setCameraMode(cameraPrefs.mode);
renderer.setZoom(cameraPrefs.zoom);
let padInput = { rot: 0 };
let padTactical = { dash: 0, interact: false };
let padStatus = '';
let touchTable = false;
let touchMode = navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches;
try { const savedTouch = localStorage.getItem('orbit-hill-touch'); if (savedTouch !== null) touchMode = savedTouch === '1'; } catch { /* private mode */ }
// Modo local: la pantalla TV nunca usa táctil; el celular que entra por QR, siempre.
if (couch.tv) touchMode = false;
else if (couch.joinCode && couch.padDefault) touchMode = true;
// Modo mando del celular (pantalla completa de controles en partida).
let padMode = couch.padDefault;
try { const savedPad = localStorage.getItem('orbit-hill-padmode'); if (savedPad !== null && !couch.joinCode) padMode = savedPad === '1'; } catch { /* private mode */ }
const padPilots = new PadPilots({ tactical: () => state.tactical, onChange: (rows) => renderCouchPads(rows) });
const touch = new TouchController({
  root: $('touch-controls'), stick: $('touch-stick'), knob: $('touch-knob'),
  buttons: { fire: $('touch-fire'), boost: $('touch-boost'), brake: $('touch-brake') },
  onGesture: () => sfx.unlock(),
});
$('touch-toggle').checked = touchMode;
/** Con qué juega este cliente (se muestra en la presentación de equipos). */
function inputDevice() {
  if (couch.tv) return 'kb';
  if (touchMode) return 'touch';
  return state.padActive ? 'pad' : 'kb';
}

/**
 * "Celular como mando" (pantalla de controles grandes sin ver el juego) solo
 * tiene sentido si el juego se ve en OTRA pantalla: una TV conectada a la
 * sala, o si entraste escaneando el QR de la TV. Si no, jugarías a ciegas.
 */
function padAvailable() {
  return touchMode && !couch.tv && !state.spectator && (state.tvRoom === true || couch.padDefault === true);
}
function padModeActive() {
  return padMode && padAvailable() && state.screen === 'playing';
}
function updateTouchLayout() {
  const root = document.documentElement;
  root.classList.toggle('touch-mode', touchMode);
  root.classList.toggle('in-game', state.screen === 'playing');
  root.classList.toggle('tv-mode', couch.tv);
  root.classList.toggle('pad-mode', padMode && padAvailable());
  show($('touch-controls'), touchMode && state.screen === 'playing' && !state.spectator);
  show($('pad-view-toggle'), padAvailable() && !padMode && state.screen === 'playing');
  debugLauncher.hidden = !padModeActive() || net.debugEnabled;
  keepAwake(padModeActive());
  renderCouchPanel();
  renderer.resize();
}
function setPadMode(on) {
  padMode = !!on;
  try { localStorage.setItem('orbit-hill-padmode', padMode ? '1' : '0'); } catch { /* private mode */ }
  touch.clear();
  updateTouchLayout();
}
$('pad-view-btn').addEventListener('click', () => setPadMode(false));
// En el celular el botón 🎮 vive en la fila de botones del HUD (no tapa la arena).
document.querySelector('.hud-buttons')?.insertBefore($('pad-view-toggle'), $('touch-table'));
$('pad-view-toggle').addEventListener('click', () => setPadMode(true));

// ── Modo TV: QR + lista de mandos ──
let couchQrSig = '';
function renderCouchPanel() {
  const panel = $('couch-panel');
  const on = couch.tv && !!state.code && state.screen !== 'menu';
  show(panel, on);
  if (!on) return;
  $('couch-code').textContent = state.code;
  const sig = state.code;
  if (sig === couchQrSig) return;
  couchQrSig = sig;
  resolveJoinBase().then(({ base, note }) => {
    if (couchQrSig !== sig) return;
    panel.classList.toggle('no-url', !base);
    $('couch-note').textContent = note || 'Mandos en esta pantalla: ✕/A para unirte · stick izq. mueve, stick der. gira, LT reduce el giro, RT dispara, LB propulsa · Share/View sale (en la sala).';
    if (!base) { $('couch-url').textContent = ''; return; }
    const url = joinUrl(base, state.code);
    $('couch-url').textContent = url.replace(/^https?:\/\//, '');
    drawQr($('couch-qr'), url);
  });
}
function renderCouchPads(rows) {
  const list = $('couch-pads');
  if (!list) return;
  list.innerHTML = rows.map((r) => `<li class="${r.joined ? 'joined' : ''}">🎮 ${escapeHtml(r.family)} · ${
    r.joined ? `${escapeHtml(r.name)} (${escapeHtml(r.status)})` : r.supported ? 'pulsa ✕/A para unirte' : 'sin mapa estándar'}</li>`).join('');
}

// ── Celular en modo mando: color, vida y aviso de golpe ──
let padBarAcc = 0;
let padLastHp = null;
let padLastAlive = null;
let padSpawnUntil = 0;
function updatePadBar(dt, view) {
  padBarAcc += dt;
  if (padBarAcc < 0.08) return;
  padBarAcc = 0;
  const me = view?.players?.find((p) => p.id === state.selfId);
  const meta = state.roster.get(state.selfId);
  const color = meta?.color ?? TEAM_COLORS[state.team] ?? '#3ff2ff';
  const controls = $('touch-controls');
  const rootStyle = document.documentElement.style;
  if (rootStyle.getPropertyValue('--pad-color') !== color) rootStyle.setProperty('--pad-color', color);
  const name = meta?.name ?? state.name;
  const nameNode = $('pad-name');
  if (nameNode.textContent !== name) nameNode.textContent = name;
  const hp = me ? clamp(me.hp, 0, 100) : 0;
  const hpNode = $('pad-hp');
  const hpWidth = `${me?.alive ? hp : 0}%`;
  if (hpNode.style.width !== hpWidth) hpNode.style.width = hpWidth;
  const statusNode = $('pad-status');
  const status = !me ? '' : me.downed ? 'DERRIBADO' : !me.alive ? 'REAPARECIENDO' : `${me.kills ?? 0} bajas · ${net.ping || '—'} ms`;
  controls.classList.toggle('down', !!me && (!me.alive || me.downed));
  if (me && padLastHp !== null && me.hp < padLastHp - 0.5) {
    controls.classList.add('hit');
    setTimeout(() => controls.classList.remove('hit'), 140);
  }
  padLastHp = me ? me.hp : null;
  // Al reaparecer el celular parpadea con el color de la nave: busca la flecha.
  const alive = !!me?.alive && !me?.downed;
  if (alive && padLastAlive === false) {
    controls.classList.remove('spawn');
    void controls.offsetWidth;
    controls.classList.add('spawn');
    padSpawnUntil = performance.now() + 2200;
  }
  const spawning = performance.now() < padSpawnUntil;
  const nextStatus = spawning ? '¡REAPARECISTE! Busca la flecha ▼' : status;
  if (statusNode.textContent !== nextStatus) statusNode.textContent = nextStatus;
  if (!spawning) controls.classList.remove('spawn');
  padLastAlive = me ? alive : null;
}
function flightBlocked() {
  return state.spectator || state.screen !== 'playing' || document.hidden || !document.hasFocus() || !net.connected ||
    !el.help.classList.contains('hidden') || !el.scoreboard.classList.contains('hidden') ||
    isTypingTarget(document.activeElement);
}

function updateTouch() {
  touch.setEnabled(touchMode && !flightBlocked());
}
$('touch-toggle').addEventListener('change', () => {
  touchMode = $('touch-toggle').checked;
  try { localStorage.setItem('orbit-hill-touch', touchMode ? '1' : '0'); } catch { /* private mode */ }
  touch.clear(); updateTouchLayout();
});
$('touch-table').addEventListener('click', () => {
  touchTable = !touchTable; touch.clear();
  if (touchTable) renderScoreboard();
  show(el.scoreboard, touchTable); updateTouch();
});
$('table-close').addEventListener('click', () => {
  touchTable = false; keys.delete('Tab'); show(el.scoreboard, false); touch.clear();
});

// ───────────────────────────────────────────────────── cámara (en vivo)
/** Cancela cualquier acción de vuelo pendiente al tocar formularios/selectores. */
function clearFlightInput() {
  releaseFlight();
  touch.clear();
  padInput = { rot: 0, thrust: false, brake: false, fire: false, boost: false };
  padTactical = { dash: 0, interact: false };
}

function setCameraMode(mode, { announce = true, persist = true } = {}) {
  const next = normalizeCameraMode(mode, cameraPrefs.mode);
  if (next === cameraPrefs.mode) return;
  cameraPrefs.mode = next;
  // La pantalla TV fuerza la arena completa sin pisar la preferencia guardada.
  if (persist) saveCameraPrefs(storage, cameraPrefs);
  renderer.setCameraMode(next);
  if (announce) toast(`Cámara: ${CAMERA_MODE_LABEL[next]}${next === 'follow' ? ` · ${zoomLabel(cameraPrefs.zoom)}` : ''}`, 1700);
  syncCameraUi();
}

function setCameraZoom(value, { announce = true } = {}) {
  const next = normalizeZoom(value, cameraPrefs.zoom);
  if (next === cameraPrefs.zoom) return;
  cameraPrefs.zoom = next;
  saveCameraPrefs(storage, cameraPrefs);
  renderer.setZoom(next);
  if (announce) {
    const extra = cameraPrefs.mode === 'follow' ? '' : ' (se aplica en seguimiento)';
    toast(`Zoom: ${zoomLabel(next)}${extra}`, 1700);
  }
  syncCameraUi();
}

function syncCameraUi() {
  const follow = cameraPrefs.mode === 'follow';
  document.documentElement.classList.toggle('cam-follow', follow);
  el.camBtn.textContent = CAMERA_MODE_ICON[cameraPrefs.mode];
  el.camBtn.title = `Cámara: ${CAMERA_MODE_LABEL[cameraPrefs.mode]} (C)`;
  el.camBtn.setAttribute('aria-label', `Cambiar cámara (ahora ${CAMERA_MODE_LABEL[cameraPrefs.mode]})`);
  el.camBtn.classList.toggle('follow', follow);
  for (const btn of el.cameraModes.querySelectorAll('button')) {
    btn.classList.toggle('selected', btn.dataset.mode === cameraPrefs.mode);
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === cameraPrefs.mode));
  }
  const zoomText = `${zoomLabel(cameraPrefs.zoom)} (${cameraPrefs.zoom}×)`;
  el.zoomSelect.value = String(cameraPrefs.zoom);
  el.helpZoom.value = String(cameraPrefs.zoom);
  el.cameraNote.textContent =
    `${CAMERA_MODE_LABEL[cameraPrefs.mode]} · zoom ${zoomText}. ${CAMERA_MODE_HINT[cameraPrefs.mode]}` +
    (follow ? ' Atajos: C alterna; el zoom se guarda para tu cuenta.' : ' El zoom elegido se guarda y se aplica en seguimiento.');
}

function buildCameraUi() {
  el.cameraModes.innerHTML = Object.keys(CAMERA_MODE_LABEL)
    .map((mode) => `<button type="button" data-mode="${mode}">${CAMERA_MODE_LABEL[mode]}</button>`)
    .join('');
  const zoomOptions = ZOOM_PRESETS
    .map((p) => `<option value="${p.value}">${p.label} · ${p.value}×</option>`)
    .join('');
  el.zoomSelect.innerHTML = zoomOptions;
  el.helpZoom.innerHTML = zoomOptions;
  el.zoomSelect.setAttribute('aria-label', 'Zoom de la cámara de seguimiento');
  el.helpZoom.setAttribute('aria-label', 'Zoom de la cámara de seguimiento');

  el.camBtn.addEventListener('click', () => setCameraMode(cameraPrefs.mode === 'follow' ? 'overview' : 'follow'));
  el.cameraModes.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-mode]');
    if (btn) setCameraMode(btn.dataset.mode);
    clearFlightInput();
  });
  for (const select of [el.zoomSelect, el.helpZoom]) {
    select.addEventListener('change', () => {
      setCameraZoom(select.value);
      clearFlightInput();
    });
    // Al abrir el selector se suelta el vuelo: nada queda "pegado".
    select.addEventListener('pointerdown', clearFlightInput);
  }
  document.querySelectorAll('#zoom-select, #help-zoom, #arena-select, #hill-seconds-create, .ws-hill')
    .forEach((node) => node.addEventListener('pointerdown', clearFlightInput));
  syncCameraUi();
}

// ────────────────────────────────────── arena, mapa y colina (anfitrión)
const hillOptionsHtml = HILL_SECONDS_OPTIONS
  .map((s) => `<option value="${s}">${hillSecondsLabel(s)}</option>`)
  .join('');
const arenaOptionsHtml = ARENAS
  .map((a) => `<option value="${a.id}">${a.label} · ${a.w}×${a.h}</option>`)
  .join('');
// Mapa de combate: es una elección de SALA (no de settings: el contrato de
// `settings` conserva arena + colina). El servidor lo confirma aparte.
const battlefieldOptionsHtml = BATTLEFIELDS
  .map((b) => `<option value="${b.id}">${b.label}</option>`)
  .join('');

/** Bloque compacto de ajustes, idéntico en sala, pausa final y ayuda. */
function worldSettingsHtml() {
  return `<div class="world-settings">
    <label class="ws-field">MAPA
      <select class="ws-map" aria-label="Mapa de combate">${battlefieldOptionsHtml}</select>
    </label>
    <label class="ws-field">ARENA
      <select class="ws-arena" aria-label="Tamaño de la sala">${arenaOptionsHtml}</select>
    </label>
    <label class="ws-field">COLINA CADA
      <select class="ws-hill" aria-label="Cada cuánto se mueve la colina">${hillOptionsHtml}</select>
    </label>
    <label class="ws-field">STOCKS
      <select class="ws-stocks" aria-label="Vidas por piloto">${STOCK_OPTIONS.map((n) => `<option value="${n}">${n} ${n === 1 ? 'vida' : 'vidas'}</option>`).join('')}</select>
    </label>
    <span class="ws-note"></span>
    <canvas class="ws-preview" data-w="168" data-h="112" aria-hidden="true"></canvas>
  </div>`;
}

function buildWorldSettings() {
  for (const box of [el.lobbySettings, el.endSettings, el.helpSettings]) {
    box.innerHTML = worldSettingsHtml();
    const debugButton = document.createElement('button');
    debugButton.type = 'button';
    debugButton.textContent = 'Network Debug';
    debugButton.addEventListener('click', () => toggleNetworkDebug(!net.debugEnabled));
    box.append(debugButton);
    box.querySelector('.ws-map').addEventListener('change', (event) => requestBattlefield(event.target.value));
    box.querySelector('.ws-arena').addEventListener('change', (event) => requestSettings({ arena: event.target.value }));
    box.querySelector('.ws-hill').addEventListener('change', (event) => requestSettings({ hillSeconds: event.target.value }));
    box.querySelector('.ws-stocks').addEventListener('change', (event) => requestSettings({ stocks: event.target.value }));
    // Aviso explícito si se intenta tocar los ajustes en partida.
    box.querySelector('.world-settings').addEventListener('pointerdown', () => {
      if (state.phase === 'playing' || state.phase === 'countdown') {
        toast('No se puede cambiar la sala en partida: hazlo en la sala, entre rondas.', 2600);
      }
    });
    for (const select of box.querySelectorAll('select')) select.addEventListener('pointerdown', clearFlightInput);
  }
}

function canEditSettings() {
  return state.host === state.selfId && (state.phase === 'lobby' || state.phase === 'ended');
}

/**
 * El anfitrión pide cambiar arena y/o ajuste de colina entre partidas.
 * El servidor es la fuente de verdad: los demás jugadores ven el cambio en
 * cuanto llega su mensaje `settings`.
 */
let settingsPending = null;
function requestSettings(patch = {}) {
  const wanted = {
    arena: normalizeArena(patch.arena ?? state.settings.arena, state.settings.arena),
    hillSeconds: normalizeHillSeconds(patch.hillSeconds ?? state.settings.hillSeconds, state.settings.hillSeconds),
    stocks: STOCK_OPTIONS.includes(Number(patch.stocks ?? state.settings.stocks)) ? Number(patch.stocks ?? state.settings.stocks) : STOCKS_DEFAULT,
  };
  if (wanted.arena === state.settings.arena && wanted.hillSeconds === state.settings.hillSeconds && wanted.stocks === (state.settings.stocks ?? STOCKS_DEFAULT)) {
    renderWorldSettings();
    return;
  }
  if (state.phase === 'playing' || state.phase === 'countdown') {
    toast('No se puede cambiar la sala en partida: hazlo en la sala, entre rondas.', 2600);
    renderWorldSettings();
    return;
  }
  if (!canEditSettings()) {
    toast('Solo el anfitrión puede cambiar la sala.', 2400);
    renderWorldSettings();
    return;
  }
  net.send({ t: 'settings', arena: wanted.arena, hillSeconds: wanted.hillSeconds, stocks: wanted.stocks });
  toast(`Aplicando ${arenaText(wanted.arena)} · ${wanted.stocks} vidas…`, 1800);
  clearTimeout(settingsPending);
  settingsPending = setTimeout(() => {
    if (state.settings.arena !== wanted.arena || state.settings.hillSeconds !== wanted.hillSeconds || state.settings.stocks !== wanted.stocks) {
      toast('No se pudo aplicar el cambio. Inténtalo de nuevo.', 2600);
      renderWorldSettings();
    }
  }, 1800);
}

/**
 * El anfitrión pide cambiar el MAPA entre partidas. Es un mensaje propio
 * (`battlefield`): el servidor lo valida y lo difunde solo en sala/final; en
 * partida la autoridad es `tac.map` y la petición se rechaza sin efecto.
 */
let battlefieldPending = null;
function requestBattlefield(id) {
  const wanted = sanitizeBattlefieldChoice(id, state.battlefield);
  if (state.phase === 'playing' || state.phase === 'countdown') {
    toast('El mapa no se cambia en partida: hazlo en la sala, entre rondas.', 2600);
    renderWorldSettings(true);
    return;
  }
  if (!canEditSettings()) {
    toast('Solo el anfitrión puede cambiar el mapa.', 2400);
    renderWorldSettings(true);
    return;
  }
  if (wanted === state.battlefield) {
    renderWorldSettings(true);
    return;
  }
  net.send({ t: 'battlefield', battlefield: wanted });
  toast(`Mapa: ${battlefieldMeta(wanted).label}…`, 1800);
  clearTimeout(battlefieldPending);
  battlefieldPending = setTimeout(() => {
    if (state.battlefield !== wanted) {
      toast('No se pudo aplicar el mapa. Inténtalo de nuevo.', 2600);
      renderWorldSettings(true);
    }
  }, 1800);
}

let settingsSig = '';
function renderWorldSettings(force = false) {
  const editable = canEditSettings();
  const live = state.phase === 'playing' || state.phase === 'countdown';
  // Se llama en cada snapshot: solo se toca el DOM cuando algo cambió.
  const sig = `${state.settings.arena}|${state.settings.hillSeconds}|${state.settings.stocks}|${state.battlefield}|${state.phase}|${editable}|${state.mode}`;
  if (!force && sig === settingsSig) return;
  settingsSig = sig;
  for (const box of [el.lobbySettings, el.endSettings, el.helpSettings]) {
    const map = box.querySelector('.ws-map');
    const arena = box.querySelector('.ws-arena');
    const select = box.querySelector('.ws-hill');
    const stocks = box.querySelector('.ws-stocks');
    const note = box.querySelector('.ws-note');
    if (!map || !arena || !select || !note) continue;
    if (map.value !== state.battlefield) map.value = state.battlefield;
    const preview = box.querySelector('.ws-preview');
    if (preview && preview.dataset.map !== state.battlefield) {
      preview.dataset.map = state.battlefield;
      drawMapPreview(preview, state.battlefield);
    }
    if (arena.value !== state.settings.arena) arena.value = state.settings.arena;
    if (select.value !== String(state.settings.hillSeconds)) select.value = String(state.settings.hillSeconds);
    if (stocks.value !== String(state.settings.stocks ?? STOCKS_DEFAULT)) stocks.value = String(state.settings.stocks ?? STOCKS_DEFAULT);
    map.disabled = !editable;
    arena.disabled = !editable;
    select.disabled = !editable;
    stocks.disabled = !editable;
    const reason = live ? 'En partida no se toca' : editable ? 'Puedes cambiarlo entre partidas' : 'Lo decide el anfitrión';
    map.title = `Mapa: ${battlefieldMeta(state.battlefield).label} · ${reason}`;
    arena.title = `${arenaText(state.settings.arena)} · ${reason}`;
    select.title = `${hillSecondsText(state.settings.hillSeconds)} · ${reason}`;
    stocks.title = `${state.settings.stocks ?? STOCKS_DEFAULT} vidas por piloto · ${reason}`;
    // Solo se muestran los ajustes que el modo usa (colina en koth, vidas en stocks).
    const usesHill = state.mode === 'koth';
    const usesStocks = state.mode === 'stocks';
    select.closest('.ws-field')?.classList.toggle('hidden', !usesHill);
    stocks.closest('.ws-field')?.classList.toggle('hidden', !usesStocks);
    // Francotiradores tiene mapa único (Nebulosa): el selector no aplica.
    const sniperMapOnly = state.mode === 'asteroids';
    map.closest('.ws-field')?.classList.toggle('hidden', sniperMapOnly);
    preview?.classList.toggle('hidden', sniperMapOnly);
    note.textContent = [
      sniperMapOnly ? 'Mapa: Nebulosa' : battlefieldMeta(state.battlefield).label,
      arenaText(state.settings.arena),
      usesHill ? hillSecondsText(state.settings.hillSeconds) : null,
      usesStocks ? `${state.settings.stocks ?? STOCKS_DEFAULT} ${(state.settings.stocks ?? STOCKS_DEFAULT) === 1 ? 'vida' : 'vidas'}` : null,
    ].filter(Boolean).join(' · ');
  }
  renderBattlefieldChoiceUi();
}

/** Selector de mapa de la portada + pista visual del mapa elegido. */
function renderBattlefieldChoiceUi() {
  if (el.battlefieldSelect && el.battlefieldSelect.value !== state.battlefieldChoice) {
    el.battlefieldSelect.value = state.battlefieldChoice;
  }
  for (const card of el.mapCards?.querySelectorAll('button[data-map]') ?? []) {
    const on = card.dataset.map === state.battlefieldChoice;
    card.classList.toggle('selected', on);
    card.setAttribute('aria-pressed', String(on));
  }
  if (el.battlefieldNote) {
    const meta = battlefieldMeta(state.battlefieldChoice);
    el.battlefieldNote.textContent = `${meta.label}: ${battlefieldHint(meta.id)}`;
  }
}

function buildCreateOptions() {
  el.arenaSelect.innerHTML = arenaOptionsHtml;
  el.hillCreate.innerHTML = hillOptionsHtml;
  el.battlefieldSelect.innerHTML = battlefieldOptionsHtml;
  el.arenaSelect.value = state.arenaChoice;
  el.hillCreate.value = String(state.hillSecondsChoice);
  el.stocksCreate.value = String(STOCKS_DEFAULT);
  el.battlefieldSelect.value = state.battlefieldChoice;
  el.arenaSelect.addEventListener('change', () => {
    state.arenaChoice = saveArenaChoice(storage, el.arenaSelect.value);
    clearFlightInput();
  });
  el.hillCreate.addEventListener('change', () => {
    state.hillSecondsChoice = saveHillChoice(storage, el.hillCreate.value);
    clearFlightInput();
  });
  el.stocksCreate.addEventListener('change', clearFlightInput);
  // Tarjetas de mapa con vista previa real (misma geometría que el servidor).
  if (el.mapCards) {
    el.mapCards.innerHTML = BATTLEFIELDS.map((b) => `<button type="button" class="map-card" data-map="${b.id}" aria-pressed="false" title="${escapeHtml(battlefieldHint(b.id))}">
        <canvas class="map-preview" aria-hidden="true"></canvas>
        <b>${escapeHtml(b.label)}</b>
      </button>`).join('');
    el.mapCards.addEventListener('click', (event) => {
      const card = event.target.closest('button[data-map]');
      if (!card) return;
      el.battlefieldSelect.value = card.dataset.map;
      el.battlefieldSelect.dispatchEvent(new Event('change'));
    });
    requestAnimationFrame(drawMapCards);
    window.addEventListener('resize', () => requestAnimationFrame(drawMapCards));
  }
  el.battlefieldSelect.addEventListener('change', () => {
    state.battlefieldChoice = sanitizeBattlefieldChoice(el.battlefieldSelect.value);
    saveBattlefieldChoice(state.battlefieldChoice);
    sfx.ui();
    renderBattlefieldChoiceUi();
    clearFlightInput();
  });
  renderBattlefieldChoiceUi();
}

function drawMapCards() {
  for (const card of el.mapCards?.querySelectorAll('button[data-map]') ?? []) {
    drawMapPreview(card.querySelector('canvas'), card.dataset.map);
  }
}

// ─────────────────────────── selección de casco (cosmético, sin stats)
let hangar = null;

function buildModelPicker() {
  el.modelPicker.innerHTML = SHIP_MODELS
    .map((m) => `<button type="button" class="model-btn" data-model="${m.id}" aria-pressed="false" title="${escapeHtml(modelMeta(m.id).label)}">
        <canvas class="model-thumb" aria-hidden="true"></canvas>
        <b>${modelMeta(m.id).label}</b>
      </button>`)
    .join('');
  if (el.hangarCanvas) hangar = createHangar(el.hangarCanvas);
  const step = (dir) => {
    const i = SHIP_MODELS.findIndex((m) => m.id === state.model);
    selectModel(SHIP_MODELS[(i + dir + SHIP_MODELS.length) % SHIP_MODELS.length].id, { announce: false });
  };
  el.hangarPrev?.addEventListener('click', () => step(-1));
  el.hangarNext?.addEventListener('click', () => step(1));
  requestAnimationFrame(() => {
    for (const btn of el.modelPicker.querySelectorAll('button[data-model]')) drawShipThumb(btn.querySelector('canvas'), btn.dataset.model);
  });
  el.modelPicker.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-model]');
    if (!btn) return;
    selectModel(btn.dataset.model);
    clearFlightInput();
  });
  renderModelUi();
}

/** Cambio de casco: se envía de inmediato si ya estamos dentro de una sala. */
function selectModel(next, { announce = true } = {}) {
  const wanted = sanitizeModelChoice(next);
  if (wanted === state.model) return;
  state.model = wanted;
  saveModelChoice(wanted);
  if (announce) toast(`Casco: ${modelMeta(wanted).label}`, 1500);
  sfx.ui();
  renderModelUi();
  state.lastSentSig = '';
  state.lastActionSig = '';
}

function renderModelUi() {
  for (const btn of el.modelPicker.querySelectorAll('button[data-model]')) {
    const on = btn.dataset.model === state.model;
    btn.classList.toggle('selected', on);
    btn.setAttribute('aria-pressed', String(on));
  }
  const meta = modelMeta(state.model);
  if (el.modelNote) el.modelNote.textContent = meta.blurb;
  if (el.hangarName) el.hangarName.textContent = meta.label;
  if (el.hangarTag) el.hangarTag.textContent = modelTag(state.model);
  hangar?.setModel(state.model);
}

const state = {
  screen: 'menu',
  name: loadName(),
  preferredTeam: 'cyan',
  createMode: 'chaos',      // Caos es lo primero del selector
  mode: MODE_DEFAULT,
  modes: [],
  team: null,
  code: null,
  selfId: null,
  host: null,
  roster: new Map(),   // id -> {id,name,team,bot}
  snapA: null,
  snapB: null,
  view: null,
  latest: null,
  phase: 'lobby',
  winner: null,
  pred: null,
  predFireCd: 0,
  predBoostTimer: 0,
  shotLedger: [],        // disparos propios ya sonados por predicción (ms)
  prevBuffs: {},         // para detectar cuándo se acaba un efecto propio
  predBoostCd: 0,
  lastInputSent: 0,
  lastSentSig: '',
  lastActionSig: '',
  seq: 0,
  frames: 0,
  fps: 0,
  fpsAt: performance.now(),
  reconnectAt: null,
  announcedCapture: null,
  buffs: { shield: 0, rapid: 0, spread: 0, nova: 0 },
  // Mundo y sala: respaldo local hasta que el servidor confirma (fuente de verdad).
  world: { w: WORLD.w, h: WORLD.h },
  settings: { arena: 'wide', hillSeconds: DEFAULT_HILL_SECONDS, stocks: STOCKS_DEFAULT },
  hill: { x: HILL.x, y: HILL.y, r: HILL.radius, remaining: null, nextX: null, nextY: null },
  hillSecondsChoice: loadHillChoice(storage, DEFAULT_HILL_SECONDS),
  arenaChoice: loadArenaChoice(storage),
  // ─── LAB CIUDADELA v0.2 ───
  battlefield: 'citadel',                       // mapa AUTORITATIVO de la partida
  battlefieldChoice: loadBattlefieldChoice(),   // elección del anfitrión (crear sala)
  model: loadModelChoice(),                     // cosmético propio (create/join/input)
  lightSpecialization: loadLightSpecialization(),
  heavySpecialization: loadHeavySpecialization(),
  laserSpecialization: loadLaserSpecialization(),
  supportSpecialization: loadSupportSpecialization(),
  cannonSpecialization: loadCannonSpecialization(),
  fighterSpecialization: loadFighterSpecialization(),
  shipClass: loadClassChoice(),                 // clase de nave (Rey de la colina / Equipos)
  aiming: false,                                // intención de apuntado vigente
  aimAngle: 0,                                  // último ángulo apuntado (stick neutro)
  aimCharge: 0,                                 // carga de puntería estable del servidor
  mouseAim: false,                              // el ratón manda el apuntado ahora
  pad: null,                                    // último mando leído (overrides)
  hintSig: '',
  frameInput: null,                             // muestreo ÚNICO del frame
  intent: null,                                 // última intención plana enviada
  ammoSig: '',                                  // huella del HUD de armas
  requestSmoke: false,                          // petición de humo (se consume 1 vez)
  requestBounce: false,                         // petición de rebote (se consume 1 vez)
  // ─── LAB TÁCTICO (autoridad del servidor: aquí solo intención + vista) ───
  tactical: false,          // tac.on confirmado por el servidor (koth/tdm)
  tac: emptyTactical(),     // último bloque tácito parseado
  weapon: 'auto',           // selección local (absoluta) enviada al servidor
  weaponAt: 0,              // instante del último cambio (evita parpadeo)
  dashCd: 0,                // cooldown de esquiva AUTORITATIVO por jugador
  dashCooldown: TACTICAL.dash.cooldown, // cooldown de sala AUTORITATIVO (0 = sin espera)
  selfDowned: false,        // mi nave está derribada ahora mismo
  selfTac: null,            // fila táctica propia (armas, munición, rebote, humo)
  tacticalUiOn: null,       // última visibilidad tácita aplicada al DOM
  padActive: false,         // hay un mando estándar en uso (para la pista)
  spectator: false,         // esta pantalla es la TV del modo local (sin nave)
};

// ─────────────────────────────────────────────────────────── utilidades UI
function show(node, on = true) {
  node.classList.toggle('hidden', !on);
}

function setScreen(name) {
  state.screen = name;
  if (net.debugEnabled) debugMatchContext();
  if (name !== 'playing') show($('respawn-class'), false);
  if (name === 'menu' || name === 'lobby' || name === 'ended') sfx.stopMusic();
  touchTable = false; touch.clear(); show(el.scoreboard, false);
  show(el.menu, name === 'menu');
  show(el.lobby, name === 'lobby');
  show(el.endgame, name === 'ended');
  show(el.hud, name === 'playing' || name === 'ended');
  show(el.rosterPanel, name !== 'menu');
  show(el.selfPanel, name === 'playing' || name === 'ended');
  show(el.chatBox, name !== 'menu');
  show(el.killFeed, name === 'playing');
  updateTouchLayout();
  renderWorldSettings();
  if (name === 'menu') {
    resetMatchState();
    el.rosterList.innerHTML = '';
  }
}

let toastTimer = null;
function toast(text, ms = 2600) {
  el.toast.textContent = text;
  show(el.toast, true);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => show(el.toast, false), ms);
}

function showError(node, text) {
  node.textContent = text;
  show(node, true);
  sfx.error();
}
function clearError(node) {
  show(node, false);
}

function loadName() {
  try {
    return localStorage.getItem('orbit-hill-name') || 'Piloto';
  } catch {
    return 'Piloto';
  }
}
function saveName(name) {
  try {
    localStorage.setItem('orbit-hill-name', name);
  } catch {
    /* modo privado */
  }
}

function loadClassChoice() {
  try {
    return sanitizeShipClass(localStorage.getItem('orbit-hill-class'));
  } catch {
    return 'caza';
  }
}

/** Clase efectiva de un piloto (Caza fuera de los modos con clases). */
function classOfId(id) {
  const selection = state.roster.get(id) ?? (id === state.selfId ? state : null);
  return classForSelection(selection, state.tactical === true || !state.latest);
}

function classForSelection(selection, tactical = true) {
  return shipClassFor(selection?.shipClass, state.mode, tactical,
    selection?.lightSpecialization ?? 'acrobata', selection?.heavySpecialization ?? 'guardiana', selection?.laserSpecialization,
    selection?.supportSpecialization, selection?.cannonSpecialization, selection?.fighterSpecialization);
}

function loadLightSpecialization() {
  try { return sanitizeLightSpecialization(localStorage.getItem('orbit-hill-light-specialization')); } catch { return 'acrobata'; }
}

function loadHeavySpecialization() {
  try { return sanitizeHeavySpecialization(localStorage.getItem('orbit-hill-heavy-specialization')); } catch { return 'guardiana'; }
}
function loadLaserSpecialization() {
  try { return sanitizeLaserSpecialization(localStorage.getItem('orbit-hill-laser-specialization')); } catch { return 'precision'; }
}

function loadSupportSpecialization() {
  try { return sanitizeSupportSpecialization(localStorage.getItem('orbit-hill-support-specialization')); } catch { return 'sanadora'; }
}

function loadCannonSpecialization() {
  try { return sanitizeCannonSpecialization(localStorage.getItem('orbit-hill-cannon-specialization')); } catch { return 'perforante'; }
}

function loadFighterSpecialization() {
  try { return sanitizeFighterSpecialization(localStorage.getItem('orbit-hill-fighter-specialization')); } catch { return 'equilibrada'; }
}

function shipClassChoice() {
  return {
    shipClass: state.shipClass,
    lightSpecialization: state.lightSpecialization,
    heavySpecialization: state.heavySpecialization,
    laserSpecialization: state.laserSpecialization,
    supportSpecialization: state.supportSpecialization,
    cannonSpecialization: state.cannonSpecialization,
    fighterSpecialization: state.fighterSpecialization,
  };
}

const SPECIALIZATION_FIELD = Object.freeze({
  caza: 'fighterSpecialization',
  pesada: 'heavySpecialization',
  ligera: 'lightSpecialization',
  francotiradora: 'laserSpecialization',
  soporte: 'supportSpecialization',
  canon: 'cannonSpecialization',
});

function classSelection(shipClass, specialization) {
  return { shipClass, [SPECIALIZATION_FIELD[shipClass]]: specialization };
}

function chooseShipClass(shipClass, specialization) {
  if (!state.code || (state.screen !== 'lobby' && !respawnClassOpen())) return;
  net.send({ t: 'class', ...classSelection(shipClass, specialization) });
}

function persistConfirmedClass(player) {
  const shipClass = sanitizeShipClass(player.shipClass);
  const light = sanitizeLightSpecialization(player.lightSpecialization);
  const heavy = sanitizeHeavySpecialization(player.heavySpecialization);
  const laser = sanitizeLaserSpecialization(player.laserSpecialization);
  const support = sanitizeSupportSpecialization(player.supportSpecialization);
  const cannon = sanitizeCannonSpecialization(player.cannonSpecialization);
  const fighter = sanitizeFighterSpecialization(player.fighterSpecialization);
  if (shipClass === state.shipClass && light === state.lightSpecialization &&
      heavy === state.heavySpecialization && laser === state.laserSpecialization &&
      support === state.supportSpecialization && cannon === state.cannonSpecialization &&
      fighter === state.fighterSpecialization) return;
  state.shipClass = shipClass;
  state.lightSpecialization = light;
  state.heavySpecialization = heavy;
  state.laserSpecialization = laser;
  state.supportSpecialization = support;
  state.cannonSpecialization = cannon;
  state.fighterSpecialization = fighter;
  try {
    localStorage.setItem('orbit-hill-class', shipClass);
    localStorage.setItem('orbit-hill-light-specialization', light);
    localStorage.setItem('orbit-hill-heavy-specialization', heavy);
    localStorage.setItem('orbit-hill-laser-specialization', laser);
    localStorage.setItem('orbit-hill-support-specialization', support);
    localStorage.setItem('orbit-hill-cannon-specialization', cannon);
    localStorage.setItem('orbit-hill-fighter-specialization', fighter);
  } catch { /* sin almacenamiento */ }
}

/** ¿Está abierto el cambio de clase de la reaparición? (muerto, sin derribo). */
let respawnPicker = false;
let respawnDraft = null;
let respawnSpecialization;
const respawnClassButtons = [...document.querySelectorAll('#respawn-choices [data-class]')];

function respawnClassEligible() {
  if (state.screen !== 'playing' || state.phase !== 'playing' || state.spectator || couch.tv) return false;
  if (!classesActive(state.mode, true) || !state.tactical) return false;
  const me = state.latest?.ps?.find((row) => row[0] === state.selfId);
  const latestTac = parseTactical(state.latest?.tac, { mode: state.latest?.gm ?? state.mode });
  const latestSelf = latestTac.players.get(state.selfId);
  return !!me && !!latestSelf && !latestSelf.downed && (me[8] & FLAG.ALIVE) === 0 && (me[8] & FLAG.ELIMINATED) === 0 && !state.selfDowned;
}

function respawnClassOpen() { return respawnPicker && respawnClassEligible(); }
function cycleRespawnClass(dir) {
  const current = respawnClassButtons.findIndex(({ dataset }) =>
    dataset.class === respawnDraft && dataset.specialization === respawnSpecialization);
  const next = respawnClassButtons[(current + dir + respawnClassButtons.length) % respawnClassButtons.length];
  respawnDraft = next.dataset.class;
  respawnSpecialization = next.dataset.specialization;
}
function openRespawnPicker() {
  const cls = classOfId(state.selfId);
  respawnDraft = cls.id;
  respawnSpecialization = cls.specialization;
  respawnPicker = true;
}
function cancelRespawnPicker() { respawnPicker = false; respawnDraft = null; }
function confirmRespawnPicker() { if (respawnClassOpen()) chooseShipClass(respawnDraft, respawnSpecialization); cancelRespawnPicker(); }
function requestManualRespawn() {
  if (respawnClassEligible() && !respawnPicker && (state.latest?.ps?.find(row => row[0] === state.selfId)?.[11] ?? 1) <= 0) net.send({ t: 'respawn' });
}


/** Panel de clase mientras esperas reaparecer (toca, Q/E o ◀ ▶ del mando). */
function renderRespawnClass() {
  const box = $('respawn-class');
  if (!box) return;
  const open = respawnClassEligible();
  show(box, open);
  if (!open) { cancelRespawnPicker(); return; }
  const me = state.latest?.ps?.find((row) => row[0] === state.selfId);
  $('respawn-class-time').textContent = (me?.[11] ?? 1) > 0 ? `RESPAWN EN ${Math.ceil(me[11])}s` : 'LISTO · A REAPARECER';
  show($('respawn-actions'), !respawnPicker);
  show($('respawn-choices'), respawnPicker);
  show($('respawn-confirm-actions'), respawnPicker);
  $('respawn-go').disabled = (me?.[11] ?? 1) > 0;
  const blurb = $('respawn-class-blurb');
  if (!respawnPicker) { blurb.textContent = 'X: cambiar clase'; return; }
  for (const btn of respawnClassButtons) {
    const active = btn.dataset.class === respawnDraft && btn.dataset.specialization === respawnSpecialization;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  const cls = classForSelection(classSelection(respawnDraft, respawnSpecialization));
  const description = cls.id === 'ligera' ? cls.specializationLabel : cls.blurb;
  blurb.textContent = `${description} · A confirmar / B cancelar`;
}

/** Selector de clase en la sala (solo en los modos que usan clases). */
function renderClassPicker() {
  const row = $('class-row');
  if (!row) return;
  const on = classesActive(state.mode, true) && !couch.tv && !state.spectator;
  show(row, on);
  if (!on) return;
  const cls = classForSelection(state);
  for (const btn of row.querySelectorAll('[data-class]')) {
    const active = btn.dataset.class === cls.id && btn.dataset.specialization === cls.specialization;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  const blurb = $('class-blurb');
  if (blurb) blurb.textContent = cls.blurb;
}

function playerName(id) {
  return state.roster.get(id)?.name ?? 'Piloto';
}

// ───────────────────────── LAB CIUDADELA v0.2: preferencias de partida
// El modelo es cosmético y viaja en cada input (la autoridad la tiene el
// servidor). El mapa solo lo elige quien crea la sala; el servidor decide.
function loadModelChoice() {
  try {
    return sanitizeModelChoice(localStorage.getItem('orbit-hill-model'));
  } catch {
    return sanitizeModelChoice(null);
  }
}

function saveModelChoice(id) {
  try {
    localStorage.setItem('orbit-hill-model', state.model);
  } catch {
    /* modo privado */
  }
}

function loadBattlefieldChoice() {
  try {
    return sanitizeBattlefieldChoice(localStorage.getItem('orbit-hill-battlefield'));
  } catch {
    return sanitizeBattlefieldChoice(null);
  }
}

function saveBattlefieldChoice(id) {
  try {
    localStorage.setItem('orbit-hill-battlefield', state.battlefieldChoice);
  } catch {
    /* modo privado */
  }
}

// ─────────────────────────────────── mundo y sala (fuente de verdad: servidor)
/** El mapa autoritativo durante la partida llega en `tac.map` (snapshot). */
function applySnapshotBattlefield(id) {
  if (id === undefined || id === null) return;
  const next = sanitizeBattlefieldChoice(id, state.battlefield);
  if (next === state.battlefield) return;
  state.battlefield = next;
  resetMatchState();
}

/**
 * Adopta settings/world/hill de welcome, roster, snap o settings.
 * Si cambia el tamaño del mundo o los ajustes se limpia el estado de partida:
 * nunca se interpola ni se predice entre mundos distintos.
 */
function applyServerConfig(msg, { announce = false } = {}) {
  const previous = { world: state.world, settings: state.settings };
  const cfg = viewConfig(msg, { world: state.world, settings: state.settings, hill: state.hill }, {
    world: { w: WORLD.w, h: WORLD.h },
    settings: { arena: state.settings.arena, hillSeconds: state.settings.hillSeconds, stocks: state.settings.stocks },
    hill: { x: HILL.x, y: HILL.y, radius: HILL.radius },
  });
  // Si el mensaje cambia de arena sin mandar mundo, se deduce el tamaño nuevo
  // para no quedarse dibujando la arena anterior.
  if (!msg?.world && cfg.settings.arena !== previous.settings.arena) {
    const dims = arenaDims(cfg.settings.arena);
    if (dims) cfg.world = dims;
  }

  const worldChanged = !sameWorld(previous.world, cfg.world);
  const settingsChanged = cfg.settings.arena !== previous.settings.arena ||
    cfg.settings.hillSeconds !== previous.settings.hillSeconds ||
    cfg.settings.stocks !== previous.settings.stocks;
  // El MAPA es un dato de sala aparte (nunca dentro de `settings`): el contrato
  // de settings conserva arena + colina y el servidor manda el campo aparte.
  // Si el mensaje no trae mapa se conserva el vigente (respaldo = Ciudadela).
  const field = sanitizeBattlefieldChoice(msg?.battlefield, state.battlefield);
  const battlefieldChanged = field !== state.battlefield;
  state.battlefield = field;
  state.world = cfg.world;
  state.settings = cfg.settings;
  state.hill = cfg.hill;
  renderer.setWorld(worldChanged ? cfg.world : null, cfg.hill);

  if (worldChanged || settingsChanged || battlefieldChanged) {
    resetMatchState();
    if (battlefieldChanged && announce) toast(`Mapa: ${battlefieldMeta(state.battlefield).label}`, 2400);
    else if (announce || settingsChanged) {
      toast(`Sala: ${arenaText(cfg.settings.arena)} · ${hillSecondsText(cfg.settings.hillSeconds)}`, 2400);
    }
  }
  renderWorldSettings();
}

/** Limpia interpolación, predicción, cámara y partículas (cambio de mundo o de sala). */
function resetMatchState() {
  state.snapA = null;
  state.snapB = null;
  snapBuf.clear();
  state.pred = null;
  state.predThrusting = false;
  state.predBoostTimer = 0;
  state.predFireCd = 0;
  state.view = null;
  particles.clear();
  muzzleFlashes.clear();
  particles.setWorld(state.world);
  badges.clear();
  renderer.resetCamera();
  renderer.resize();
  // LAB TÁCTICO: al cambiar de mundo o de sala se apaga hasta que el servidor
  // confirme `tac.on` en el siguiente snapshot (nunca se asume habilitado).
  state.tactical = false;
  state.tac = emptyTactical();
  state.selfDowned = false;
  state.selfTac = null;
  state.dashCd = 0;
  state.dashCooldown = TACTICAL.dash.cooldown;
  state.aiming = false;
  state.aimCharge = 0;
  state.mouseAim = false;
  edges.clear();
  dashActions.clear();
  arenaEdges.clear();
  inputSender.reset();
  state.lastSentSig = '';
  state.lastActionSig = '';
  renderTacticalUi();
  tacHintSig = '';
  renderTacticalHint();
}

function hillTargetNow() {
  return hillTarget(state.hill);
}

// ───────────────────────────────────────────────────────────── modos (UI)
// El servidor puede tener un catálogo más antiguo durante una actualización
// en caliente. Mantén siempre visibles los modos que conoce este cliente,
// incluyendo Asteroids clásico y Stocks.
const modeList = () => {
  const serverModes = state.modes.length ? state.modes : [];
  const byMode = new Map(serverModes.map((entry) => [entry.mode, entry]));
  return listModes().map((entry) => byMode.get(entry.mode) ?? entry);
};

function modeChipText(mode) {
  const base = (MODE_LABEL[mode] ?? mode).toUpperCase();
  return state.chaosMix && CHAOS_MIX_MODES.includes(mode) ? `${base} + CAOS` : base;
}

/** Botones de modo reutilizados por el menú y el lobby. */
function renderModeButtons(container, current, onPick, disabled = false) {
  container.innerHTML = '';
  container.classList.add('grouped');
  const byMode = new Map(modeList().map((m) => [m.mode, m]));
  const placed = new Set();
  // Caos primero, Social después y Rank al final; un modo nuevo que aún no
  // tenga categoría cae en Social para que nunca desaparezca del menú.
  const groups = MODE_GROUPS.map((g) => ({ ...g, modes: [...g.modes] }));
  for (const m of byMode.keys()) if (!groups.some((g) => g.modes.includes(m))) groups[1].modes.push(m);
  for (const group of groups) {
    const section = document.createElement('div');
    section.className = `mode-group mode-group-${group.id}`;
    section.innerHTML = `<div class="mode-group-head"><b>${escapeHtml(group.label)}</b><small>${escapeHtml(group.blurb)}</small></div>`;
    const grid = document.createElement('div');
    grid.className = 'mode-group-grid';
    for (const id of group.modes) {
      const m = byMode.get(id);
      if (!m || placed.has(id)) continue;
      placed.add(id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mode-btn${m.mode === current ? ' selected' : ''}`;
      btn.dataset.mode = m.mode;
      btn.disabled = disabled;
      // Recomendación para quien llega por primera vez: reglas simples.
      const tag = m.mode === 'ffa' ? '<em class="mode-tag">★ Para empezar</em>' : '';
      btn.innerHTML = `<b>${escapeHtml(m.label)}${tag}</b><small>${escapeHtml(m.objective)}</small>`;
      btn.addEventListener('click', () => onPick(m.mode));
      grid.appendChild(btn);
    }
    section.appendChild(grid);
    container.appendChild(section);
  }
}

/** En el menú el modo solo se elige al crear la sala. */
function renderMenuModeUI() {
  renderModeButtons(el.modeButtons, state.createMode, (mode) => {
    state.createMode = mode;
    sfx.ui();
    renderMenuModeUI();
  });
  const info = modeInfo(state.createMode);
  // Opciones del inicio: solo las que usa el modo elegido.
  $('hill-seconds-create')?.closest('.field')?.classList.toggle('hidden', state.createMode !== 'koth');
  $('stocks-create')?.closest('.field')?.classList.toggle('hidden', state.createMode !== 'stocks');
  el.modeNote.textContent = info.teamBased
    ? 'Modo por equipos: elige bando abajo (máx. 4 humanos por equipo).'
    : info.mode === 'arcade'
      ? 'Cooperativo 1-8 jugadores, sin bots enemigos: entrarás como aliado.'
      : 'Cada piloto juega por su cuenta: no hay equipos aliados.';
  show(el.teamPicker, info.teamBased);
  show(el.teamNote, !info.teamBased);
}

/** En el lobby solo el anfitrión puede cambiar el modo (el servidor lo valida). */
/**
 * Reglas del modo en la sala, en lenguaje de jugador y sin teclas: cada
 * dispositivo tiene su propia guía (ayuda, pista en partida, botones táctiles).
 */
function lobbyRulesText(mode, settings = {}) {
  const stocks = settings.stocks ?? STOCKS_DEFAULT;
  switch (mode) {
    case 'arcade':
      return 'Cooperativo: 3 sectores de 5 oleadas, un jefe al final de cada sector y una mejora a elegir cada pocas oleadas. Comparten 12 reapariciones (+2 por jefe vencido). De 1 a 8 pilotos.';
    case 'asteroids':
      return 'Solo rifle de francotirador, a ciegas: no hay mira; cada tiro sale al instante hacia donde apunta tu nave, llega lejísimos y elimina de un impacto. Apunta con la nave (la mira guía te ayuda) y esquiva con un giro (barrel roll). Las rocas paran los tiros. 3 vidas.';
    case 'asteroids3':
      return 'Cada impacto te quita un punto y te lanza volando, más lejos con cada punto perdido. Al perder 3 puntos pierdes una vida; sin vidas quedas fuera. Puedes esquivar con un giro (barrel roll).';
    case 'stocks':
      return `Cada quien por su cuenta con ${stocks} vidas. Al perderlas todas no reapareces; gana el último en pie. Puedes esquivar con un giro (barrel roll) que desvía balas.`;
    case 'chaos':
      return 'Para divertirse, sin balance: armas especiales y cápsulas por toda la arena, un Pico de Energía cada minuto y premios por rachas. Gana quien llegue a 30 bajas.';
    case 'ffa':
      return 'Sin equipos: 15 bajas o 6 minutos. Los lugares libres (hasta 8) se llenan con bots.';
    case 'tdm':
      return 'Por equipos: 25 bajas o 6 minutos. Esquiva, humo, rescate de compañeros derribados y armas que se recogen en el mapa. Los lugares libres se llenan con bots.';
    default:
      return 'Por equipos: suma puntos quedándote en la colina sin rivales dentro; gana el primero en llegar a 100 (o el que más tenga a los 6 minutos). Esquiva, humo, rescate y armas del mapa.';
  }
}

function renderLobbyModeUI(host, phase) {
  const info = modeInfo(state.mode);
  el.lobbyMode.textContent = MODE_LABEL[state.mode] ?? state.mode;
  el.lobbyObjective.textContent = MODE_OBJECTIVE[state.mode] ?? '';
  el.lobbyRules.textContent = lobbyRulesText(state.mode, state.settings);
  const editable = host && (phase === 'lobby' || phase === 'ended');
  renderModeButtons(el.lobbyModes, state.mode, (mode) => {
    if (!editable) return;
    if (mode === state.mode) return;
    net.send({ t: 'mode', mode });
    sfx.ui();
  }, !editable);
}

function renderHelpMode() {
  const info = modeInfo(state.mode);
  const rows = modeList()
    .map((m) => `<li${m.mode === info.mode ? ' class="goal"' : ''}><b>${escapeHtml(m.label)}</b>: ${escapeHtml(m.objective)}</li>`)
    .join('');
  el.helpMode.innerHTML =
    `<h3>Modos y powerups</h3><ul class="keys">${rows}</ul>` +
    '<p class="dim">Powerups: reparación (+40 vida), escudo (6 s), disparo rápido (8 s) y triple disparo (8 s). ' +
    'Caen de algunas rocas destruidas por disparos, caducan a los 18 s y se recogen acercándose.</p>';
}

// ───────────────────────────────────────────────────────────── menú / sala
function applyRoster(msg) {
  state.lastRoster = msg;
  state.roster = new Map(msg.players.map((p) => [p.id, p]));
  const self = state.roster.get(state.selfId);
  if (self) persistConfirmedClass(self);
  state.host = msg.host;
  state.phase = msg.phase;
  if (net.debugEnabled) debugMatchContext();
  if (msg.mode) state.mode = msg.mode;
  if (Array.isArray(msg.modes) && msg.modes.length) state.modes = msg.modes;
  if (msg.code) state.code = msg.code;
  el.lobbyCode.textContent = state.code ?? '----';
  el.roomMini.textContent = state.code ? `· ${state.code}` : '';
  // welcome/roster siempre traen settings/world/hill: se aplican tal cual.
  applyServerConfig(msg);

  const isHost = state.host === state.selfId;
  const startBtn = $('start-btn');
  startBtn.disabled = !isHost;
  $('lobby-hint').textContent = isHost
    ? 'Eres el anfitrión: cambia el modo y pulsa Iniciar cuando quieras.'
    : 'Esperando a que el anfitrión elija el modo e inicie la partida…';

  renderLobbyModeUI(isHost, msg.phase);
  state.arcadeEndless = msg.arcadeEndless === true;
  state.chaosMix = msg.chaosMix === true;
  // Formato 1v1…4v4 y bots (no aplica en arcade cooperativo).
  const sizeRow = $('roster-size-row');
  if (sizeRow) {
    const ffa = state.mode === 'ffa' || state.mode === 'stocks';
    const applies = state.mode !== 'arcade' && Number.isInteger(msg.teamSize);
    show(sizeRow, applies);
    if (applies) {
      const sel = $('team-size-select');
      for (const opt of sel.options) opt.textContent = ffa ? `${opt.value * 2} pilotos` : `${opt.value} vs ${opt.value}`;
      sel.value = String(msg.teamSize);
      sel.disabled = !isHost;
      $('bots-toggle').checked = msg.botsOn !== false;
      $('bots-toggle').disabled = !isHost;
      show($('bot-skill-row'), msg.botsOn !== false && !!msg.botSkill);
      if (msg.botSkill) $('bot-skill-select').value = msg.botSkill;
      $('bot-skill-select').disabled = !isHost;
      $('roster-size-note').textContent = msg.botsOn === false
        ? 'Solo personas: los huecos quedan vacíos.'
        : ffa ? `Los bots completan hasta ${msg.teamSize * 2} naves.` : `Los bots completan hasta ${msg.teamSize} por equipo.`;
    }
  }
  show($('rematch-force-btn'), isHost);
  show($('rematch-btn'), !state.spectator);
  $('rematch-force-btn').classList.toggle('ghost', !state.spectator);
  $('rematch-force-btn').textContent = state.spectator ? 'Revancha' : 'Revancha ya (anfitrión)';
  if (couch.tv) {
    show($('tv-play-box'), state.phase === 'lobby' || state.phase === 'ended');
    $('tv-play-btn').textContent = state.spectator ? '⌨️ Jugar también en esta pantalla' : '👁 Dejar de jugar (solo mirar)';
    show($('tv-play-name'), state.spectator);
  }
  const mixRow = $('chaos-mix-row');
  if (mixRow) {
    show(mixRow, CHAOS_MIX_MODES.includes(state.mode));
    $('chaos-mix-toggle').checked = state.chaosMix;
    $('chaos-mix-toggle').disabled = !isHost;
  }
  const endlessRow = $('endless-row');
  if (endlessRow) {
    show(endlessRow, state.mode === 'arcade');
    const box = $('endless-toggle');
    box.checked = state.arcadeEndless;
    box.disabled = !isHost;
  }
  renderLobbyTeams(msg);
  renderClassPicker();
  renderRosterPanel();
  renderScoreboard();
  renderHelpMode();
}

function renderLobbyTeams(msg) {
  const teamBased = msg.teamBased !== false;
  show(el.lobbyTeamsGrid, teamBased);
  show(el.lobbyFlat, !teamBased);
  show($('switch-cyan'), teamBased);
  show($('switch-coral'), teamBased);

  if (!teamBased) {
    el.lobbyFlat.innerHTML = msg.players
      .map((p) => flatRow(p, msg))
      .join('') || '<div class="dim">Sala vacía</div>';
    return;
  }
  for (const team of ['cyan', 'coral']) {
    const list = $(`lobby-${team}-list`);
    const count = $(`lobby-${team}-count`);
    const players = msg.players.filter((p) => p.team === team);
    count.textContent = `${players.filter((p) => !p.bot).length} humanos · ${players.length}/4`;
    list.innerHTML = '';
    for (let i = 0; i < (msg.maxPerTeam || 4); i++) {
      const p = players[i];
      const div = document.createElement('div');
      div.className = 'slot' + (p ? '' : ' empty');
      if (p) {
        const tags = [];
        if (p.id === msg.host) tags.push('<span class="tag-pill host">ANFITRIÓN</span>');
        if (p.id === state.selfId) tags.push('<span class="tag-pill me">TÚ</span>');
        if (p.bot) tags.push('<span class="tag-pill bot">BOT</span>');
        if (classesActive(state.mode, true)) {
          const cls = classForSelection(p);
          const label = cls.id === 'ligera' ? cls.label : cls.specializationLabel ?? cls.label;
          tags.push(`<span class="tag-pill cls cls-${cls.id}">${label.toUpperCase()}</span>`);
        }
        div.innerHTML = `<span class="nm">${escapeHtml(p.name)}</span><span class="tags">${tags.join('')}</span>`;
      } else {
        div.innerHTML = '<span class="nm">puesto libre</span>';
      }
      list.appendChild(div);
    }
  }
}

function flatRow(p, msg) {
  const color = p.color ?? TEAM_COLORS[p.team] ?? '#9fc4ff';
  const tags = [];
  if (p.id === msg.host) tags.push('<span class="tag-pill host">ANFITRIÓN</span>');
  if (p.id === state.selfId) tags.push('<span class="tag-pill me">TÚ</span>');
  if (p.bot) tags.push('<span class="tag-pill bot">BOT</span>');
  return `<div class="slot flat-slot">
    <span class="dot" style="background:${color}"></span>
    <span class="nm">${escapeHtml(p.name)}</span><span class="tags">${tags.join('')}</span></div>`;
}

function renderRosterPanel() {
  const snap = state.latest;
  const rows = [];
  if (snap) {
    for (const p of snap.ps) {
      const meta = state.roster.get(p[0]);
      if (!meta) continue;
      rows.push({
        ...meta,
        alive: (p[8] & 1) === 1,
        eliminated: (p[8] & FLAG.ELIMINATED) !== 0,
        kills: p[12],
        deaths: p[13],
        hp: p[7],
      });
    }
  } else {
    for (const meta of state.roster.values()) rows.push({ ...meta, alive: true, kills: 0, deaths: 0, hp: 100 });
  }
  rows.sort((a, b) => a.team.localeCompare(b.team) || b.kills - a.kills);
  el.rosterList.innerHTML = rows
    .map((r) => {
      const color = r.color ?? TEAM_COLORS[r.team] ?? '#9fc4ff';
      const state2 = r.eliminated ? 'out' : r.alive ? '' : 'dead';
      return `<div class="roster-row ${r.team} ${state2} ${r.id === state.selfId ? 'me' : ''}">
        <span class="nm"><span class="dot" style="background:${color}"></span>${escapeHtml(r.name)}${r.bot ? ' <span class="bot-tag">BOT</span>' : ''}</span>
        <span class="kd">${r.kills}/${r.deaths}</span>
      </div>`;
    })
    .join('');

  // Tabla de todos contra todos: ranking por bajas en vivo.
  const ffa = state.mode === 'ffa';
  show(el.ffaBoard, ffa);
  if (ffa) {
    el.ffaBoard.innerHTML =
      '<h4>CLASIFICACIÓN</h4>' +
      rows
        .slice()
        .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
        .map((r, i) => {
          const color = r.color ?? '#9fc4ff';
          return `<div class="ffa-row${r.id === state.selfId ? ' me' : ''}">
            <span class="pos">${i + 1}</span><span class="dot" style="background:${color}"></span>
            <span class="nm">${escapeHtml(r.name)}</span><span class="kd">${r.kills}</span></div>`;
        })
        .join('');
  }
}

function renderScoreboard() {
  const snap = state.latest;
  const players = [...state.roster.values()];
  const mode = state.mode;
  const teamBased = mode === 'koth' || mode === 'tdm';
  const cols = scoreColumns(mode, snap);
  // Rótulos coherentes con el modo (equipos, líder/segundo o puntos y oleada).
  el.sbCyanLabel.textContent = cols[0].label;
  el.sbCoralLabel.textContent = cols[1].label;
  $('sb-cyan').textContent = cols[0].value;
  $('sb-coral').textContent = cols[1].value;
  el.sbMode.textContent = configHeader(snap);
  show(el.sbTeams, teamBased);
  show(el.sbFlat, !teamBased);

  for (const team of ['cyan', 'coral']) {
    const host = $(`sb-${team}-list`);
    host.innerHTML = players
      .filter((p) => p.team === team)
      .map((p) => {
        const ps = snap?.ps.find((x) => x[0] === p.id);
        const kd = ps ? `${ps[12]} / ${ps[13]}` : '0 / 0';
        return `<div class="sb-row ${p.id === state.selfId ? 'me' : ''}">
          <span>${escapeHtml(p.name)}${p.bot ? ' · bot' : ''}</span><span class="kd">${kd}</span></div>`;
      })
      .join('') || '<div class="dim">Sin jugadores</div>';
  }

  // Modos sin equipos: lista plana ordenada por bajas.
  const flat = players
    .map((p) => {
      const ps = snap?.ps.find((x) => x[0] === p.id);
      return { ...p, kills: ps?.[12] ?? 0, deaths: ps?.[13] ?? 0 };
    })
    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
    .map((p, i) => {
      const color = p.color ?? '#9fc4ff';
      return `<div class="sb-row ${p.id === state.selfId ? 'me' : ''}">
        <span><span class="pos">${i + 1}</span><span class="dot" style="background:${color}"></span>${escapeHtml(p.name)}${p.bot ? ' · bot' : ''}</span>
        <span class="kd">${p.kills} / ${p.deaths}</span></div>`;
    })
    .join('') || '<div class="dim">Sin jugadores</div>';
  el.sbFlat.innerHTML = flat;

  $('end-cyan').textContent = cols[0].value;
  $('end-coral').textContent = cols[1].value;
  $('end-cyan-list').innerHTML = $('sb-cyan-list').innerHTML;
  $('end-coral-list').innerHTML = $('sb-coral-list').innerHTML;
  el.endFlat.innerHTML = flat;
  show(el.endTeams, teamBased);
  show(el.endFlat, !teamBased);
}

/** Cabecera con el objetivo y el marcador según el modo. */
function configHeader(snap) {
  const mode = state.mode;
  if (mode === 'stocks') return `Stocks · ${snap?.settings?.stocks ?? STOCKS_DEFAULT} vidas por piloto · último equipo en pie`;
  if (mode === 'asteroids') return 'Francotiradores · rifle de duelo · disparo inmediato · 3 vidas';
  if (mode === 'asteroids3') return 'Knockout · 3 vidas de 3 puntos · cada golpe te lanza más lejos';
  if (mode === 'stocks') return `Stocks · ${Math.floor(snap?.sc?.[0] ?? 0)} de ${Math.floor(snap?.sc?.[1] ?? 0)} pilotos en pie`;
  if (mode === 'arcade') {
    const wave = snap?.wv ?? 0;
    const lives = snap?.lv ?? ARCADE.sharedLives;
    return `Cooperativo · oleada ${Math.max(1, wave)}/${ARCADE.wavesToWin} · ${Math.floor(snap?.sc?.[0] ?? 0)} puntos compartidos · ${lives} reapariciones`;
  }
  if (mode === 'tdm') return `Bajas por equipo: Cyan ${Math.floor(snap?.sc?.[0] ?? 0)} / Coral ${Math.floor(snap?.sc?.[1] ?? 0)} · meta 25`;
  if (mode === 'ffa') return 'Clasificación individual por bajas · meta 15';
  if (mode === 'chaos') return 'Caos orbital · líder por bajas · meta 30';
  return `Colina: Cyan ${Math.floor(snap?.sc?.[0] ?? 0)} / Coral ${Math.floor(snap?.sc?.[1] ?? 0)} · meta ${SCORE_TO_WIN}`;
}

/**
 * Rótulos y objetivos del marcador según el modo. Es la única fuente de verdad
 * para las dos columnas del HUD y de la tabla: así arcade muestra puntos
 * compartidos y oleada, ffa líder/segundo y nunca aparece "rival" donde no toca.
 */
function scoreColumns(mode, snap) {
  const sc = snap?.sc ?? [0, 0];
  const target = mode === 'tdm' ? 25 : mode === 'ffa' ? 15 : mode === 'chaos' ? 30 : SCORE_TO_WIN;
  const frac = (v, cap) => clamp(v / cap, 0, 1);

  if (mode === 'tdm') {
    return [
      { label: 'CYAN · BAJAS', value: String(Math.floor(sc[0])), frac: frac(sc[0], target) },
      { label: 'CORAL · BAJAS', value: String(Math.floor(sc[1])), frac: frac(sc[1], target) },
    ];
  }
  if (mode === 'stocks') {
    return [
      { label: 'EN PIE', value: String(Math.floor(sc[0])), frac: sc[1] > 0 ? clamp(sc[0] / sc[1], 0, 1) : 0 },
      { label: 'PILOTOS', value: String(Math.floor(sc[1])), frac: 1 },
    ];
  }
  if (mode === 'asteroids' || mode === 'asteroids3') {
    return [
      { label: 'CYAN · BAJAS', value: String(Math.floor(sc[0])), frac: 0 },
      { label: 'CORAL · BAJAS', value: String(Math.floor(sc[1])), frac: 0 },
    ];
  }
  if (mode === 'ffa') {
    return [
      { label: 'LÍDER', value: String(Math.floor(sc[0])), frac: frac(sc[0], target) },
      { label: 'SEGUNDO', value: String(Math.floor(sc[1])), frac: frac(sc[1], target) },
    ];
  }
  if (mode === 'chaos') {
    return [
      { label: 'LÍDER', value: String(Math.floor(sc[0])), frac: frac(sc[0], target) },
      { label: 'SEGUNDO', value: String(Math.floor(sc[1])), frac: frac(sc[1], target) },
    ];
  }
  if (mode === 'arcade') {
    // Puntos compartidos: la barra marca el despeje de la oleada en curso y la
    // segunda columna el avance total de oleadas (no hay rival).
    const info = waveInfo(Math.max(1, snap?.wv ?? 1));
    const combo = snap?.ar?.cb ?? 1;
    return [
      { label: combo > 1 ? `PUNTOS · ×${combo}` : 'PUNTOS', value: String(Math.floor(sc[0])), frac: frac(combo - 1, ARCADE2.comboMax - 1) },
      info.endless
        ? { label: 'INFINITO', value: `${info.wave}`, frac: 1 }
        : { label: `SECTOR ${info.sector}`, value: info.boss ? 'JEFE' : `${info.index}/5`, frac: frac(info.wave - 1, ARCADE2.totalWaves) },
    ];
  }
  return [
    { label: 'CYAN', value: String(Math.floor(sc[0])), frac: frac(sc[0], target) },
    { label: 'CORAL', value: String(Math.floor(sc[1])), frac: frac(sc[1], target) },
  ];
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function addChatLine(msg) {
  const line = document.createElement('div');
  line.className = `chat-line ${msg.team ?? 'cyan'}`;
  line.innerHTML = `<span class="who">${escapeHtml(msg.from)}:</span> ${escapeHtml(msg.text)}`;
  el.chatLog.appendChild(line);
  while (el.chatLog.children.length > 8) el.chatLog.removeChild(el.chatLog.firstChild);
}

function addKillFeed(text, team) {
  const div = document.createElement('div');
  div.className = `feed-item ${team ?? 'cyan'}`;
  div.textContent = text;
  el.killFeed.appendChild(div);
  while (el.killFeed.children.length > 5) el.killFeed.removeChild(el.killFeed.firstChild);
  setTimeout(() => div.remove(), 4200);
}

// ───────────────────────────────────────────────────────── red: mensajes
let pendingAction = null;
let soloStartPending = false;

function whenConnected(fn) {
  if (net.connected) {
    fn();
    return;
  }
  pendingAction = fn;
  net.connect();
}

net.on('open', () => {
  show(el.banner, false);
  if (state.reconnectCode) {
    const code = state.reconnectCode;
    state.reconnectCode = null;
    net.send({ t: 'join', code, name: state.name, team: state.preferredTeam, model: state.model, ...shipClassChoice(), spectate: couch.tv || undefined, dev: inputDevice() });
    return;
  }
  if (pendingAction) {
    const action = pendingAction;
    pendingAction = null;
    action();
  }
});

net.on('closed', ({ manual }) => {
  touch.clear(); touch.setEnabled(false);
  if (manual) return;
  show(el.banner, true);
  state.reconnectCode = state.code;
  clearTimeout(state.reconnectAt);
  state.reconnectAt = setTimeout(() => net.connect(), 2500);
});

net.on('error', (msg) => {
  soloStartPending = false;
  if (state.screen === 'menu' && couch.joinCode) showError($('couch-error'), msg.message ?? 'Error');
  if (state.screen === 'menu') showError(el.menuError, msg.message ?? 'Error');
  else if (state.screen === 'lobby') showError(el.lobbyError, msg.message ?? 'Error');
  else toast(msg.message ?? 'Error');
  if (msg.code === 'sala_no_existe' || msg.code === 'sala_llena' || msg.code === 'equipo_lleno') {
    state.reconnectCode = null;
    state.code = null;
  }
});

net.on('welcome', (msg) => {
  state.selfId = msg.id;
  // El servidor la da por activada; solo hace falta avisar si se apagó.
  if (!assistPref.get()) net.send({ t: 'prefs', assist: false });
  state.spectator = msg.spectator === true;
  if (state.spectator) setCameraMode('overview', { announce: false, persist: false });
  document.documentElement.classList.toggle('tv-playing', couch.tv && !state.spectator);
  state.team = msg.team;
  state.code = msg.code;
  state.host = msg.host;
  if (msg.mode) state.mode = msg.mode;
  if (Array.isArray(msg.modes) && msg.modes.length) state.modes = msg.modes;
  applyServerConfig(msg);
  clearError(el.menuError);
  sfx.unlock();
  setScreen('lobby');
  if (soloStartPending && msg.host === msg.id && !state.spectator) {
    soloStartPending = false;
    net.send({ t: 'start' });
  }
  const where = state.spectator ? 'pantalla TV' : msg.teamBased ? `equipo ${TEAM_LABEL[msg.team] ?? msg.team}` : TEAM_LABEL[msg.team] ?? msg.team;
  toast(`Sala ${msg.code} · ${MODE_LABEL[state.mode] ?? state.mode} · ${where} · ${state.mode === 'asteroids' ? 'Nebulosa' : battlefieldMeta(state.battlefield).label}`);
});

net.on('settings', (msg) => {
  // El servidor solo manda `settings` cuando algo cambió: se aplica y se avisa.
  applyServerConfig(msg, { announce: true });
  clearTimeout(settingsPending);
  sfx.ui();
});

net.on('roster', (msg) => {
  // ¿Hay una pantalla TV en la sala? Habilita (o quita) "celular como mando".
  const tvRoom = (msg.spectators ?? 0) > 0;
  if (tvRoom !== state.tvRoom) { state.tvRoom = tvRoom; updateTouchLayout(); }
  applyRoster(msg);
  if (state.screen === 'menu') setScreen('lobby');
  if (msg.phase === 'lobby' && (state.screen === 'playing' || state.screen === 'ended')) setScreen('lobby');
});

net.on('chat', addChatLine);
net.on('votes', (msg) => {
  $('rematch-info').textContent = `Votos de revancha: ${msg.votes}/${msg.total}`;
});

net.on('snap', (snap) => {
  if (net.debugEnabled) debugSnapshots++;
  state.snapA = state.snapB;
  state.snapB = { data: snap, at: performance.now() };
  snapBuf.push(snap, state.snapB.at);
  state.latest = snap;
  if (snap.gm) state.mode = snap.gm;
  // La fase se adopta antes de tocar mundo/ajustes: la UI de ajustes depende
  // de si estamos en partida o entre partidas.
  const phaseChanged = !!snap.ph && snap.ph !== state.phase;
  if (snap.ph) state.phase = snap.ph;
  if (net.debugEnabled && phaseChanged) debugMatchContext();
  updateIntro(snap, phaseChanged);
  // El mapa de la partida es autoridad del servidor: si cambia, se limpia todo.
  applySnapshotBattlefield(snap.tac?.map);
  // world/settings/hill iguales en todo snapshot: si cambian, se limpia el estado.
  applyServerConfig(snap);
  updateBuffs(snap);
  if (state.mode === 'chaos') sfx.setChaosIntensity(Math.min(1, (snap.sc?.[0] ?? 0) / 30));
  if (!el.scoreboard.classList.contains('hidden')) renderScoreboard();
  if (phaseChanged ||
      ((snap.ph === 'playing' || snap.ph === 'countdown') && state.screen !== 'playing') ||
      (snap.ph === 'ended' && state.screen !== 'ended')) {
    if (snap.ph === 'playing' || snap.ph === 'countdown') {
      if (state.screen !== 'playing') setScreen('playing');
    } else if (snap.ph === 'ended') {
      state.winner = snap.win;
      // Baja final a cámara lenta en los modos individuales: 1,6 s de
      // celebración antes de la pantalla de resultados.
      const dramatic = (snap.gm === 'chaos' || snap.gm === 'ffa') && snap.wi && state.screen === 'playing';
      if (dramatic && !state.endPending) {
        state.endPending = true;
        state.slowmo = 1.6;
        chaosBanner('¡BAJA FINAL!', `Gana ${playerName(snap.wi)}`, 'bounty');
        window.setTimeout(() => {
          state.endPending = false;
          if (state.phase === 'ended' && state.screen !== 'ended') showEndScreen(state.latest ?? snap);
        }, 1600);
      } else if (!state.endPending) {
        showEndScreen(snap);
      }
    } else if (snap.ph === 'lobby') {
      setScreen('lobby');
      particles.clear();
    }
  }
  handleEvents(snap);
});

/** Orden de la fila `bf` del snapshot (los de Caos total van al final). */
const BUFF_KEYS = ['shield', 'rapid', 'spread', 'laser', 'heavy', 'homing', 'mine', 'barrage', 'overdrive', 'magnet', 'leech', 'jam', 'nova', 'ricochet', 'vortex', 'chain', 'blades', 'ram', 'gravity', 'inverted', ...MAYHEM_BUFFS];

function updateBuffs(snap) {
  const row = (snap.bf ?? []).find((b) => b[0] === state.selfId);
  state.buffs = Object.fromEntries(BUFF_KEYS.map((k, i) => [k, row?.[i + 1] ?? 0]));
  buffSounds(snap);
  updateChaosHud(snap);
  updateArcadeHud(snap);
}

/** Sonidos de fin (y casi fin) de los efectos propios. */
function buffSounds(snap) {
  const prev = state.prevBuffs;
  const alive = snap.ph === 'playing' && snap.ps?.find((p) => p[0] === state.selfId)?.[8] & FLAG.ALIVE;
  if (alive) {
    let warned = false;
    for (const [k, v] of Object.entries(state.buffs)) {
      const before = prev[k] ?? 0;
      if (k === 'inverted' || k === 'jam') continue;
      if (before > 0.15 && v <= 0) sfx.powerDown(k);
      else if (!warned && v > 0 && v <= 2 && before > 2) { sfx.powerWarn(); warned = true; }
    }
  }
  state.prevBuffs = { ...state.buffs };
}

function showEndScreen(snap) {
  const winner = snap.win;
  const mine = state.team;
  const mode = snap.gm ?? state.mode;
  const title = $('end-title');
  const arcade = mode === 'arcade';
  const ffa = mode === 'ffa' || mode === 'chaos' || mode === 'stocks';
  const mineWon = ffa ? snap.wi === state.selfId : winner === mine;

  if (arcade) {
    const win = winner === 'victory';
    title.textContent = win ? '¡Oleadas superadas!' : 'Derrota cooperativa';
    title.style.color = win ? '#6ef7a8' : '#ff6b5e';
    win ? sfx.win() : sfx.lose();
  } else if (winner === 'draw') {
    title.textContent = 'Empate';
    title.style.color = '#ffd166';
  } else if (ffa && snap.wi) {
    title.textContent = mineWon ? '¡Ganas la partida!' : `Gana ${playerName(snap.wi)}`;
    title.style.color = mineWon ? '#6ef7a8' : '#ffd166';
    mineWon ? sfx.win() : sfx.lose();
  } else if (mineWon) {
    title.textContent = '¡Victoria de tu equipo!';
    title.style.color = TEAM_COLORS[mine] ?? '#d8ecff';
    sfx.win();
  } else if (!winner) {
    title.textContent = 'Fin de la partida';
    title.style.color = '#d8ecff';
  } else {
    title.textContent = `Ganó el equipo ${TEAM_LABEL[winner] ?? winner}`;
    title.style.color = TEAM_COLORS[winner] ?? '#d8ecff';
    sfx.lose();
  }

  const target = mode === 'tdm' ? 25 : mode === 'ffa' ? 15 : mode === 'chaos' ? 30 : SCORE_TO_WIN;
  $('end-sub').textContent = endSubtitle(snap, mode, target);
  el.endMode.textContent = `${MODE_LABEL[mode] ?? mode} · ${MODE_OBJECTIVE[mode] ?? ''}`;
  renderAwards(snap.aw ?? state.latest?.aw ?? null);
  renderScoreboard();
  setScreen('ended');
}

// ── Presentación de equipos (estilo CoD/Gears) durante la cuenta atrás ──
const DEVICE_ICON = { pad: '🎮', touch: '📱', kb: '⌨️', bot: '🤖' };
const DEVICE_LABEL = { pad: 'mando', touch: 'celular', kb: 'teclado', bot: 'bot' };
const shipGlyph = (color) => `<svg viewBox="0 0 40 40" class="intro-ship" aria-hidden="true"><path d="M20 3 L35 35 L20 27 L5 35 Z" fill="${color}22" stroke="${color}" stroke-width="2.6" stroke-linejoin="round"/></svg>`;
function introCard(p, i, side) {
  const color = p.color ?? TEAM_COLORS[p.team] ?? '#9fc4ff';
  const dev = p.dev ?? (p.bot ? 'bot' : 'kb');
  const slot = Number.isInteger(p.slot) ? `${p.slot}P` : '';
  return `<div class="intro-card ${side} ${p.id === state.selfId ? 'me' : ''}" style="--c:${escapeHtml(color)};animation-delay:${0.15 + i * 0.12}s">
    ${shipGlyph(escapeHtml(color))}
    <span class="intro-name">${escapeHtml(p.name)}${p.id === state.selfId ? ' <span class="you">TÚ</span>' : ''}</span>
    <span class="intro-meta">${slot ? `<b>${slot}</b> · ` : ''}${DEVICE_ICON[dev] ?? ''} ${DEVICE_LABEL[dev] ?? ''}</span>
  </div>`;
}
let introRound = null;
const INTRO_PEEK_SECONDS = 3;
function updateIntro(snap, phaseChanged) {
  const box = $('intro');
  if (!box) return;
  const counting = snap.ph === 'countdown';
  if (!counting) {
    if (!box.classList.contains('hidden') && !box.classList.contains('leaving')) {
      box.classList.add('leaving');
      window.setTimeout(() => { box.classList.add('hidden'); box.classList.remove('leaving'); }, 450);
    }
    return;
  }
  $('intro-count').textContent = String(Math.max(1, Math.ceil(snap.cd ?? 1)));
  // Los últimos segundos la presentación se aparta: se ve el mapa, dónde
  // apareciste y dónde están los rivales; solo queda el número.
  box.classList.toggle('peek', (snap.cd ?? 0) <= INTRO_PEEK_SECONDS);
  const round = `${state.code}:${snap.rn ?? 0}`;
  if (!phaseChanged && introRound === round) return;
  introRound = round;
  const players = [...state.roster.values()].filter((p) => p.team);
  const mode = snap.gm ?? state.mode;
  const teamBased = !['ffa', 'chaos', 'stocks', 'arcade'].includes(mode) && players.some((p) => p.team === 'cyan' || p.team === 'coral');
  $('intro-mode').textContent = `${MODE_LABEL[mode] ?? mode}${state.chaosMix && CHAOS_MIX_MODES.includes(mode) ? ' + CAOS' : ''}`;
  $('intro-sub').textContent = MODE_OBJECTIVE[mode] ?? '';
  const order = (a, b) => (a.bot - b.bot) || ((a.slot ?? 99) - (b.slot ?? 99));
  if (teamBased) {
    const col = (team, side) => `<div class="intro-team ${side}" style="--c:${TEAM_COLORS[team]}">
      <h3>${TEAM_LABEL[team] ?? team}</h3>
      ${players.filter((p) => p.team === team).sort(order).map((p, i) => introCard(p, i, side)).join('')}
    </div>`;
    $('intro-body').className = 'intro-body teams';
    $('intro-body').innerHTML = `${col('cyan', 'left')}<div class="intro-vs">VS</div>${col('coral', 'right')}`;
  } else {
    $('intro-body').className = 'intro-body ffa';
    $('intro-body').innerHTML = players.sort(order).map((p, i) => introCard(p, i, 'up')).join('');
  }
  box.classList.remove('hidden', 'leaving');
}

const AWARD_ICON = { sniper: '🎯', multi: '💥', streak: '🔥', rescue: '🛟', hill: '👑', damage: '⚔️', deaths: '🧲' };
function awardValue(a) {
  switch (a.k) {
    case 'sniper': return `baja a ${a.v} de distancia`;
    case 'multi': return `${a.v} bajas en segundos`;
    case 'streak': return `${a.v} bajas sin caer`;
    case 'rescue': return `${a.v} ${a.v === 1 ? 'rescate' : 'rescates'}`;
    case 'hill': return `${a.v} s en la colina`;
    case 'damage': return `${a.v} de daño`;
    case 'deaths': return `${a.v} muertes (¡gracias por participar!)`;
    default: return String(a.v ?? '');
  }
}
/** MVP, jugada de la partida y premios en la pantalla final. */
function renderAwards(aw) {
  const box = $('end-awards');
  if (!box) return;
  const has = !!aw && (aw.mvp || aw.list?.length);
  show(box, has);
  if (!has) return;
  const tag = (a) => `<b style="color:${escapeHtml(a.c ?? '#d8ecff')}">${escapeHtml(a.n ?? '???')}</b>${a.bot ? ' <span class="dim">🤖</span>' : ''}${a.id === state.selfId ? ' <span class="you">TÚ</span>' : ''}`;
  const m = aw.mvp;
  $('mvp-card').innerHTML = m ? `
    <span class="mvp-label">⭐ MVP</span>
    <span class="mvp-name" style="color:${escapeHtml(m.c ?? '#fff')};text-shadow:0 0 18px ${escapeHtml(m.c ?? '#fff')}">${escapeHtml(m.n)}${m.bot ? ' 🤖' : ''}</span>
    <span class="mvp-stats">${m.kills} bajas · ${m.deaths} muertes · ${m.damage} daño${m.rescues ? ` · ${m.rescues} rescates` : ''}${m.hill ? ` · ${m.hill} s colina` : ''}</span>
    <span class="mvp-score">${m.score} pts</span>` : '<span class="dim">Sin MVP esta vez</span>';
  const play = aw.play;
  show($('award-play'), !!play);
  if (play) $('award-play').innerHTML = `<span class="award-kicker">Jugada de la partida</span>${AWARD_ICON[play.k] ?? '✨'} ${escapeHtml(play.label)} · ${tag(play)} <span class="dim">(${escapeHtml(awardValue(play))})</span>`;
  $('award-list').innerHTML = (aw.list ?? []).map((a) => `
    <li><span class="award-icon">${AWARD_ICON[a.k] ?? '🏅'}</span><span class="award-title">${escapeHtml(a.label)}</span><span class="award-who">${tag(a)}</span><small class="dim">${escapeHtml(awardValue(a))}</small></li>`).join('');
}

function endSubtitle(snap, mode, target) {
  if (mode === 'arcade') {
    if (snap.wr === 'reserva') return `Se agotaron las reapariciones en la oleada ${snap.wv ?? '?'} (sector ${waveInfo(snap.wv ?? 1).sector}).`;
    if (snap.wr === 'infinito') return `Jefe final vencido y resististeis en infinito hasta la oleada ${snap.wv}. ${Math.floor(snap.sc?.[0] ?? 0)} puntos.`;
    return `¡Los tres jefes derrotados! ${Math.floor(snap.sc?.[0] ?? 0)} puntos.`;
  }
  if (snap.wr === 'lives') return mode === 'stocks' ? 'Último piloto en pie.' : 'El equipo rival se quedó sin pilotos.';
  if (snap.wr === 'time' && mode === 'stocks') return 'Tiempo: gana quien conserva más vidas.';
  if (snap.wr === 'meta') return `Se alcanzó el objetivo de ${target}.`;
  if (snap.wr === 'tiempo') return 'Se agotó el tiempo de partida.';
  return '';
}

// ───────────────────────────────────────────────────── eventos -> efectos

/** Disparo propio confirmado por el servidor: suena solo si no se predijo. */
function reconcileOwnShot(ev) {
  const now = performance.now();
  state.shotLedger = state.shotLedger.filter((t) => now - t < 700);
  if (state.shotLedger.length) { state.shotLedger.shift(); return; }
  sfx.shoot(ev.w ?? 'auto', { n: ev.n ?? 1, rapid: state.buffs.rapid > 0 });
}

let lastConfirmedHitAt = -Infinity;
let incomingDamage = null;
let lastConfirmedBlockAt = -Infinity;
let lastConfirmedDownAt = -Infinity;
function handleEvents(snap) {
  const evs = snap.ev ?? [];
  // Oyente del sonido posicional: tu nave (o donde caíste / la cámara).
  if (!state.pred) {
    const me = snap.ps?.find((p) => p[0] === state.selfId);
    if (me) sfx.setListener(me[2], me[3], state.world);
  }
  for (const ev of evs) {
    switch (ev.k) {
      case 'start':
        lastConfirmedHitAt = lastConfirmedBlockAt = lastConfirmedDownAt = -Infinity;
        incomingDamage = null;
        particles.clear();
        muzzleFlashes.clear();
        break;
      case 'go':
        sfx.tick();
        sfx.startMusic(state.mode);
        toast({ koth: '¡A la colina!', tdm: '¡A por 25 bajas!', ffa: '¡A por 15 bajas!', arcade: '¡Sector 1: despejad la zona!' }[state.mode] ?? '¡En marcha!');
        break;
      case 'shoot':
        if (renderer.graphicsStyle === 'neon' && ev.id != null) muzzleFlashes.set(ev.id, MUZZLE_FLASH_SECONDS);
        if (ev.id === state.selfId) {
          // Tu disparo ya sonó al pulsar (predicción). Solo suena aquí si la
          // predicción no lo vio venir: nunca doble, nunca mudo.
          reconcileOwnShot(ev);
          break;
        }
        sfx.enemyShoot(ev.w ?? 'auto', ev, ev.n ?? 1);
        if (ev.team !== state.team) {
          particles.burst(ev.x, ev.y, 3, { color: ev.team === 'cyan' ? TEAM_COLORS.cyan : TEAM_COLORS.coral, speed: 70, life: 0.18, size: 2 });
        }
        break;
      case 'hitrock':
        particles.burst(ev.x, ev.y, 5, { color: '#ffd166', speed: 140, life: 0.3, size: 2 });
        break;
      case 'hit':
        sfx.hit(ev, ev.id === state.selfId);
        if (ev.id === state.selfId && Number.isFinite(ev.bearing)) incomingDamage = { angle: ev.bearing * Math.PI / 180, until: performance.now() + 650 };
        // Server-confirmed outgoing damage; group pellet feedback in a short window.
        if (state.selfId != null && ev.by === state.selfId && ev.id !== state.selfId && ev.d > 0 && !state.spectator && !couch.tv) {
          const now = performance.now();
          if (now - lastConfirmedHitAt >= 100) {
            lastConfirmedHitAt = now;
            particles.ring(ev.x, ev.y, { radius: 24, color: '#ffffff', life: 0.18, size: 3 });
            const impact = ({ plasma: { from: 420, to: 170, dur: 0.07 }, laser: { from: 1800, to: 950, dur: 0.065 }, sniper: { from: 2100, to: 600, dur: 0.045 }, heavy: { from: 260, to: 95, dur: 0.11 }, buster: { from: 300, to: 100, dur: 0.12 }, homing: { from: 340, to: 90, dur: 0.10 }, ricochet: { from: 1450, to: 2300, dur: 0.055 } })[ev.w] ?? { from: 1150, to: 750, dur: 0.055 };
            sfx.tone({ type: 'triangle', ...impact, gain: 0.045 });
          }
        }
        // Only damage to the local pilot shakes the camera; remote hits retain world-space feedback.
        if (ev.id === state.selfId && !state.spectator && !couch.tv) shake.add(2.5);
        particles.burst(ev.x, ev.y, 7, { color: TEAM_COLORS[ev.team] ?? '#fff', speed: 200, life: 0.35, size: 2.4 });
        break;
      case 'shield':
        sfx.shield(ev);
        if (state.selfId != null && ev.by === state.selfId && ev.id !== state.selfId && !state.spectator && !couch.tv && performance.now() - lastConfirmedBlockAt >= 100) {
          lastConfirmedBlockAt = performance.now();
          sfx.tone({ type: 'triangle', from: 1700, to: 1100, dur: 0.08, gain: 0.045 });
        }
        particles.ring(ev.x, ev.y, { radius: 30, color: '#7dd3fc', life: 0.45, size: 3 });
        break;
      case 'boom': {
        const scale = ev.s ?? 0;
        sfx.rock(scale, ev);
        shake.add(3 + scale * 2);
        particles.burst(ev.x, ev.y, 12 + scale * 6, { color: '#9fc4ff', speed: 170 + scale * 40, life: 0.55, size: 2.6 });
        particles.burst(ev.x, ev.y, 5, { color: '#ffd166', speed: 90, life: 0.8, size: 3 });
        particles.ring(ev.x, ev.y, { radius: 40 + scale * 26, color: '#bcd9ff', life: 0.5, size: 2 });
        break;
      }
      case 'death': {
        sfx.death(ev, ev.id === state.selfId);
        if (ev.id === state.selfId) shake.add(11);
        particles.burst(ev.x, ev.y, 40, { color: TEAM_COLORS[ev.team] ?? '#fff', speed: 330, life: 0.9, size: 3 });
        particles.burst(ev.x, ev.y, 14, { color: '#ffffff', speed: 150, life: 1.1, size: 4 });
        particles.ring(ev.x, ev.y, { radius: 120, color: '#ffffff', life: 0.6, size: 3 });
        const victim = playerName(ev.id);
        const killer = ev.by ? playerName(ev.by) : null;
        const kTeam = ev.by ? state.roster.get(ev.by)?.team : null;
        addKillFeed(killer ? `${killer} eliminó a ${victim}` : `${victim} chocó contra un asteroide`, kTeam ?? ev.team);
        if (ev.by && (state.mode === 'chaos' || state.mode === 'ffa' || state.mode === 'tdm')) {
          const mine = ev.by === state.selfId;
          fxState.floaters.push({ x: ev.x, y: ev.y, text: '+1', color: mine ? '#ffffff' : state.roster.get(ev.by)?.color ?? '#ffd166', big: mine, t: 0, life: 1.1 });
        }
        break;
      }
      case 'respawn':
        if (ev.id === state.selfId) sfx.respawn();
        particles.ring(ev.x, ev.y, { radius: 44, color: TEAM_COLORS[ev.team] ?? '#fff', life: 0.6, size: 2 });
        break;
      case 'pickup': {
        const info = powerupInfo(ev.pu);
        particles.ring(ev.x, ev.y, { radius: 30, color: info.color, life: 0.5, size: 2.4 });
        particles.burst(ev.x, ev.y, 8, { color: info.color, speed: 150, life: 0.5, size: 2.4 });
        sfx.pickup(ev.pu, { gold: !!ev.gold, at: ev, remote: ev.id !== state.selfId });
        if (ev.gold) particles.ring(ev.x, ev.y, { radius: 56, color: '#ffd84a', life: 0.6, size: 3 });
        if (ev.id === state.selfId) toast(ev.gold ? `★ ${info.label} DORADA · doble duración` : `${info.label} · ${info.short}`, 1600);
        break;
      }
      case 'hazard': {
        const info = powerupInfo(ev.pu);
        sfx.pickup(ev.pu, { at: ev, remote: ev.id !== state.selfId });
        particles.ring(ev.x, ev.y, { radius: 52, color: info.color, life: 0.45, size: 3 });
        particles.burst(ev.x, ev.y, 16, { color: info.color, speed: 230, life: 0.55, size: 3 });
        if (ev.id === state.selfId) toast(`${info.label} · ¡cuidado!`, 1800);
        break;
      }
      case 'ricochet':
        particles.burst(ev.x, ev.y, 4, { color: '#9dff6a', speed: 160, life: 0.22, size: 2 });
        break;
      case 'vortex':
        sfx.vortexOpen(ev);
        particles.ring(ev.x, ev.y, { radius: 80, color: '#a070ff', life: 0.5, size: 2.4 });
        break;
      case 'vortex_end':
        sfx.blast(ev, 1);
        shake.add(5);
        particles.ring(ev.x, ev.y, { radius: ev.r ?? 125, color: '#d6c2ff', life: 0.5, size: 3 });
        particles.burst(ev.x, ev.y, 28, { color: '#a070ff', speed: 300, life: 0.6, size: 3 });
        break;
      case 'chain':
        fxState.lightning.push({ pts: ev.pts, t: 0.28 });
        sfx.zap(ev.pts?.[0] ? { x: ev.pts[0][0], y: ev.pts[0][1] } : null);
        break;
      case 'gravity':
        sfx.gravityBurst(ev);
        particles.ring(ev.x, ev.y, { radius: ev.r ?? 150, color: '#7dffcf', life: 0.5, size: 3 });
        break;
      case 'inverted':
        if (ev.id === state.selfId) { sfx.inverted(); toast('⇄ ¡Controles invertidos!', 1600); flash('#7dffcf', 0.25); }
        break;
      case 'decoy':
        particles.ring(ev.x, ev.y, { radius: 40, color: '#8ad8ff', life: 0.4, size: 2 });
        break;
      case 'decoy_pop':
        sfx.pop(ev);
        particles.burst(ev.x, ev.y, 12, { color: '#8ad8ff', speed: 180, life: 0.35, size: 2 });
        break;
      case 'ram':
        shake.add(ev.id === state.selfId ? 4 : 2);
        particles.burst(ev.x, ev.y, ev.big ? 18 : 10, { color: ev.big ? '#fff38a' : '#ffb347', speed: 240, life: 0.35, size: 2.6 });
        sfx.ram(ev);
        break;
      case 'bump':
        sfx.bounce(ev);
        particles.ring(ev.x, ev.y, { radius: 26, color: '#ff4fd8', life: 0.3, size: 2 });
        if (ev.id === state.selfId) shake.add(2);
        break;
      case 'potato':
        if (ev.id === state.selfId) { sfx.potatoTick(); toast('● ¡Bomba caliente! Pásala tocando a un rival', 2200); flash('#ff5a36', 0.3); }
        break;
      case 'potato_pass':
        if (ev.id === state.selfId || ev.from === state.selfId) sfx.potatoTick();
        if (ev.id === state.selfId) { toast(`● ${playerName(ev.from)} te pasó la bomba`, 1800); flash('#ff5a36', 0.3); }
        else if (ev.from === state.selfId) toast('¡Bomba pasada!', 1200);
        break;
      case 'potato_boom':
        sfx.blast(ev, 1.3);
        shake.add(8);
        particles.ring(ev.x, ev.y, { radius: ev.r ?? 120, color: '#ff5a36', life: 0.5, size: 3 });
        particles.burst(ev.x, ev.y, 30, { color: '#ffb347', speed: 320, life: 0.6, size: 3 });
        if (nearMe(ev.x, ev.y, 600)) flash('#ff5a36', 0.35);
        break;
      case 'blast': {
        // Explosiones de área: nova, lanzador, nuclear, racimo, orbital…
        // (antes había un segundo `case 'blast'` inalcanzable: sin sonido.)
        const radius = Math.max(40, Number(ev.r) || 135);
        const big = radius / 135;
        const color = ev.w === 'nuke' ? '#d4ff3a' : ev.w === 'strike' ? '#ff3d6e' : ev.w === 'nova' ? '#ff75f4' : '#ff9f43';
        if (ev.w === 'nuke') sfx.nuke(ev);
        else sfx.blast(ev, Math.min(2, 0.6 + big * 0.5));
        particles.burst(ev.x, ev.y, Math.min(70, 14 + Math.round(big * 12)), { color, speed: 200 + big * 80, life: 0.5 + big * 0.1, size: 3 });
        particles.ring(ev.x, ev.y, { radius, color: ev.w === 'nuke' ? '#ffffff' : '#ffd166', life: 0.5, size: 2.6 + big });
        if (ev.w === 'nuke') particles.ring(ev.x, ev.y, { radius: radius * 0.6, color, life: 0.8, size: 5 });
        if (nearMe(ev.x, ev.y, radius + 300)) {
          shake.add(Math.min(16, 2 + big * 4));
          if (ev.w === 'nuke') flash('#f4ffd0', 0.6);
          else if (ev.w === 'nova') flash('#ff75f4', 0.4);
        } else if (ev.team === state.team || ev.id === state.selfId) shake.add(2.5);
        break;
      }
      case 'rail': {
        const color = state.roster.get(ev.id)?.color ?? '#9ff0ff';
        // Láser de la Francotiradora: más grueso cuanto más cargado.
        const w = ev.lz != null ? 2.5 + ev.lz * 5 : ev.sn ? 5 : ev.w ?? 16;
        fxState.rails.push({ ax: ev.ax, ay: ev.ay, bx: ev.bx, by: ev.by, w, color, t: ev.lz != null ? 0.3 : 0.4 });
        if (nearMe(ev.ax, ev.ay, 500)) shake.add(ev.id === state.selfId ? 3 : 1.5);
        break;
      }
      case 'ascend':
        sfx.ascend(ev.id === state.selfId ? null : ev);
        particles.ring(ev.x, ev.y, { radius: 160, color: '#ffd700', life: 0.8, size: 4 });
        particles.burst(ev.x, ev.y, 40, { color: '#fff3a0', speed: 300, life: 0.9, size: 3 });
        if (ev.id === state.selfId) { flash('#ffd700', 0.5); shake.add(8); chaosBanner('¡ASCENSIÓN DORADA!', 'Invencible · ráfaga dorada · aura de energía', 'bounty'); }
        else chaosBanner(`¡${playerName(ev.id).toUpperCase()} ASCIENDE!`, 'Huye o aguanta 12 s', 'bounty');
        break;
      case 'aura':
        sfx.aura(ev);
        particles.ring(ev.x, ev.y, { radius: ev.r ?? 220, color: '#ffd700', life: 0.35, size: 3 });
        break;
      case 'swap':
        sfx.swap();
        particles.ring(ev.ax, ev.ay, { radius: 40, color: '#ff9bd2', life: 0.5, size: 3 });
        particles.ring(ev.bx, ev.by, { radius: 40, color: '#ff9bd2', life: 0.5, size: 3 });
        if (ev.id === state.selfId || ev.other === state.selfId) { flash('#ff9bd2', 0.3); toast(`⇆ ¡Intercambio con ${playerName(ev.id === state.selfId ? ev.other : ev.id)}!`, 1800); }
        break;
      case 'tshot':
        sfx.turretShot(ev);
        break;
      case 'mayhem': {
        const [title, sub] = MAYHEM_EVENTS.labels[ev.t] ?? ['¡CAOS!', ''];
        if (ev.warn) { sfx.siren(); toast(`⚠ ${title.replace(/[¡!]/g, '')} en ${Math.ceil(ev.s ?? 2)} s`, 1800); }
        else { sfx.surge(); chaosBanner(title, sub, ev.t === 'bombard' ? 'bounty' : 'surge'); }
        break;
      }
      case 'final_minute':
        sfx.surge();
        sfx.setFinal(true);
        chaosBanner('¡ÚLTIMO MINUTO!', 'El doble de cápsulas', 'streak');
        break;
      case 'walls_warn':
        toast('⚠ Los muros cambian en 3 s', 1800);
        break;
      case 'walls_shift':
        sfx.wallsShift();
        shake.add(3);
        break;
      case 'zone':
        if (ev.stage === 'shrink') toast('⚠ La zona segura se encoge', 1800);
        else if (ev.stage === 'full') toast('Zona segura restablecida', 1400);
        break;
      case 'surge':
        sfx.surge();
        chaosBanner('¡PICO DE ENERGÍA!', 'Todas las cápsulas son doradas', 'surge');
        break;
      case 'surge_end':
        toast('Fin del Pico de Energía', 1400);
        break;
      case 'multi': {
        const label = ev.n >= 4 ? '¡MASACRE!' : ev.n === 3 ? '¡TRIPLE!' : '¡DOBLE!';
        if (ev.id === state.selfId) { sfx.streak(ev.n); chaosBanner(label, `${ev.n} bajas seguidas`, 'multi'); }
        else if (couch.tv) { sfx.streak(ev.n); chaosBanner(label, `${playerName(ev.id)} · ${ev.n} bajas seguidas`, 'multi'); }
        else addKillFeed(`${playerName(ev.id)} · ${label.replace(/[¡!]/g, '')}`, state.roster.get(ev.id)?.team);
        break;
      }
      case 'longshot':
        if (ev.id === state.selfId || couch.tv) chaosBanner('¡TIRO LARGUÍSIMO!', `${playerName(ev.id)} · ${ev.d} de distancia`, 'streak');
        else addKillFeed(`${playerName(ev.id)} · tiro de ${ev.d}`, state.roster.get(ev.id)?.team);
        break;
      case 'streak':
        if (ev.id === state.selfId) { sfx.streak(3); chaosBanner('¡EN RACHA!', `${ev.n} bajas sin caer`, 'streak'); }
        else if (couch.tv) chaosBanner('¡EN RACHA!', `${playerName(ev.id)} · ${ev.n} bajas sin caer`, 'streak');
        else addKillFeed(`${playerName(ev.id)} está en racha (${ev.n})`, state.roster.get(ev.id)?.team);
        break;
      case 'bounty':
        sfx.streak(5);
        if (ev.id === state.selfId) chaosBanner('¡ERES LA RECOMPENSA!', 'Todos van a por ti · sobrevive', 'bounty');
        else chaosBanner(`RECOMPENSA: ${playerName(ev.id)}`, 'Derríbalo y suma una baja extra', 'bounty');
        break;
      case 'bounty_claimed':
        if (ev.id === state.selfId) {
          sfx.win();
          chaosBanner('¡RECOMPENSA COBRADA!', 'Baja extra para ti', 'bounty');
          const v = state.latest?.ps?.find((x) => x[0] === ev.victim);
          if (v) fxState.floaters.push({ x: v[2], y: v[3] - 24, text: '+1 RECOMPENSA', color: '#ffd84a', big: true, t: 0, life: 1.4 });
        }
        else addKillFeed(`${playerName(ev.id)} cobró la recompensa de ${playerName(ev.victim)}`, state.roster.get(ev.id)?.team);
        break;
      case 'blink':
        sfx.blink(ev.id === state.selfId ? null : ev);
        particles.ring(ev.x, ev.y, { radius: 48, color: '#72f6ff', life: 0.45, size: 2.5 });
        // Saltador del arcade: también se marca dónde aparece.
        if (ev.tx != null) particles.ring(ev.tx, ev.ty, { radius: 40, color: '#b48cff', life: 0.45, size: 2.5 });
        break;
      case 'wave': {
        const info = waveInfo(ev.n);
        if (ev.boss) {
          sfx.bossAlarm();
          chaosBanner(`¡${(BOSSES[ev.boss]?.label ?? 'Jefe').toUpperCase()}!`, info.endless ? `Infinito · oleada ${ev.n}` : `Jefe del sector ${info.sector}`, 'bounty');
        } else if (info.index === 1 && ev.n > 1) {
          chaosBanner(info.endless ? `OLEADA ${ev.n}` : `SECTOR ${info.sector}`, info.endless ? 'Modo infinito' : 'Nuevos enemigos a la vista', 'surge');
        } else if (ev.n > 1) toast(`Oleada ${info.index}/5 · sector ${info.sector}`, 1800);
        break;
      }
      case 'espawn':
        sfx.enemySpawn(ev);
        particles.ring(ev.x, ev.y, { radius: 26, color: '#ff6b5e', life: 0.4, size: 2 });
        break;
      case 'ehit':
        sfx.enemyHit(ev);
        particles.burst(ev.x, ev.y, 3, { color: '#ffd166', speed: 120, life: 0.2, size: 2 });
        break;
      case 'eshield':
        sfx.enemyBlocked(ev);
        particles.ring(ev.x, ev.y, { radius: 14, color: '#7fd8ff', life: 0.25, size: 1.6 });
        break;
      case 'eimmune':
        sfx.enemyBlocked(ev);
        particles.burst(ev.x, ev.y, 3, { color: '#c9b49a', speed: 90, life: 0.2, size: 2 });
        break;
      case 'eshot':
        sfx.enemyFire(ev, ev.t === 1);
        break;
      case 'edeath':
        sfx.enemyDeath(ev, ev.t === 'minelayer' || ev.t === 'carrier' || ev.t === 'gunship');
        particles.burst(ev.x, ev.y, 14, { color: '#ff9f43', speed: 210, life: 0.45, size: 2.4 });
        if (ev.by) fxState.floaters.push({ x: ev.x, y: ev.y, text: `+${(state.latest?.ar?.cb ?? 1) > 1 ? `×${state.latest.ar.cb}` : ''}`, color: '#ffd166', big: false, t: 0, life: 0.7 });
        break;
      case 'eboom':
      case 'emine':
        sfx.blast(ev, ev.part ? 1.2 : 0.8);
        shake.add(ev.part ? 6 : 3);
        particles.ring(ev.x, ev.y, { radius: ev.r ?? 80, color: '#ff6b5e', life: 0.45, size: 3 });
        particles.burst(ev.x, ev.y, 18, { color: '#ffb347', speed: 260, life: 0.5, size: 2.6 });
        break;
      case 'combo':
        if (ev.n >= 3) toast(`¡COMBO ×${ev.n}!`, 1200);
        sfx.combo(ev.n);
        break;
      case 'boss':
        shake.add(6);
        break;
      case 'boss_charge':
        sfx.bossCharge(ev);
        shake.add(4);
        break;
      case 'boss_laser':
        sfx.bossLaser();
        toast('⚠ ¡La Nodriza carga su láser!', 1800);
        break;
      case 'twin_down':
        chaosBanner('¡NÚCLEO CAÍDO!', `Remata el otro en ${ev.s} s`, 'streak');
        break;
      case 'twin_revive':
        toast('El núcleo ha revivido', 1600);
        break;
      case 'boss_down':
        sfx.bossDown(ev);
        shake.add(12);
        flash('#ffd84a', 0.45);
        state.slowmo = 1.2;
        particles.ring(ev.x, ev.y, { radius: 220, color: '#ffd84a', life: 0.9, size: 4 });
        particles.burst(ev.x, ev.y, 60, { color: '#ffd84a', speed: 380, life: 1.1, size: 3.4 });
        chaosBanner('¡JEFE DERROTADO!', `+${ARCADE2.bossLifeBonus} reapariciones · cápsulas doradas`, 'bounty');
        break;
      case 'arcade_cleared':
        chaosBanner('¡SECTORES LIBERADOS!', state.arcadeEndless ? 'Ahora, modo infinito' : 'Victoria', 'bounty');
        break;
      case 'upgrade_offer':
        sfx.upgradeOffer();
        break;
      case 'upgrade':
        if (ev.id === state.selfId) { sfx.upgradeChosen(); toast(`${UPGRADES[ev.u]?.icon ?? ''} ${UPGRADES[ev.u]?.label ?? ev.u} · nivel ${ev.lv}`, 1600); }
        break;
      case 'revive_all':
        flash('#6ef7a8', 0.3);
        toast(`✚ ${playerName(ev.id)} rescató al equipo`, 1800);
        break;
      case 'team_shield':
        toast(`⬡ Escudo de equipo (${playerName(ev.id)})`, 1600);
        break;
      case 'lives':
        if (ev.up) toast(`♥ +1 reaparición (${ev.n})`, 1600);
        else if (ev.n <= 3) toast(`Reapariciones restantes: ${ev.n}`, 2000);
        break;
      case 'eliminated':
        if (ev.id === state.selfId) { sfx.lose(); toast(ev.mode && ev.mode !== 'arcade' ? 'Sin vidas: quedas fuera. Mira cómo termina.' : 'Sin reapariciones: quedas fuera', 2600); }
        else if (ev.mode === 'stocks') toast(`${playerName(ev.id)} queda fuera`, 1600);
        break;
      case 'mode':
        toast(`Modo: ${MODE_LABEL[ev.mode] ?? ev.mode}`, 2000);
        break;
      case 'hill_move':
        // La colina salta: se mueve el marcador local y se limpia el aviso.
        state.hill = { ...state.hill, x: ev.x, y: ev.y, nextX: null, nextY: null, remaining: ev.remaining ?? state.hill.remaining };
        sfx.hillMove();
        toast('¡La colina se ha movido!', 1900);
        particles.ring(ev.x, ev.y, { radius: 90, color: '#ffd166', life: 0.7, size: 3 });
        particles.burst(ev.x, ev.y, 18, { color: '#3ff2ff', speed: 220, life: 0.6, size: 2.6 });
        break;
      case 'capture':
        sfx.capture();
        if (state.announcedCapture !== ev.team) {
          state.announcedCapture = ev.team;
          toast(ev.team === state.team ? '¡Dominando la colina!' : `La colina es del equipo ${TEAM_LABEL[ev.team] ?? ev.team}`, 1800);
        }
        break;
      case 'win':
        if (ev.team === 'draw') toast('Empate final');
        break;
      // ── LAB TÁCTICO: eventos opcionales (sin shake extra de cámara) ──
      case 'downed':
        sfx.hit(ev, ev.id === state.selfId);
        if (state.selfId != null && ev.by === state.selfId && ev.id !== state.selfId && !state.spectator && !couch.tv && performance.now() - lastConfirmedDownAt >= 100) {
          lastConfirmedDownAt = performance.now();
          particles.ring(ev.x, ev.y, { radius: 32, color: '#fb7185', life: 0.35, size: 3 });
          sfx.tone({ type: 'triangle', from: 650, to: 1300, dur: 0.13, gain: 0.06 });
        }
        particles.ring(ev.x, ev.y, { radius: 46, color: TEAM_COLORS[ev.team] ?? '#ffffff', life: 0.6, size: 2 });
        particles.burst(ev.x, ev.y, 10, { color: '#ffd166', speed: 120, life: 0.5, size: 2.2 });
        if (ev.id === state.selfId) toast(`¡Derribado! ${downedStatusText({ downedRemaining: TACTICAL.downed.seconds })}`, 2600);
        else if (ev.team === state.team) addKillFeed(`${playerName(ev.id)} derribado`, ev.team);
        break;
      case 'revived':
        if (ev.id === state.selfId || ev.by === state.selfId) sfx.pickup('revive');
        particles.ring(ev.x, ev.y, { radius: 54, color: '#6ef7a8', life: 0.6, size: 2.4 });
        if (ev.id === state.selfId) toast('¡Te han rescatado!', 1800);
        else if (ev.by === state.selfId) toast(`Rescataste a ${playerName(ev.id)}`, 1800);
        break;
      case 'cover_break':
        sfx.rock(1, ev);
        particles.burst(ev.x, ev.y, 14, { color: '#9fc4ff', speed: 170, life: 0.5, size: 2.6 });
        particles.ring(ev.x, ev.y, { radius: 40, color: '#bcd9ff', life: 0.4, size: 2 });
        break;
      case 'dash':
        sfx.dash(ev.id === state.selfId ? null : ev);
        if (ev.id !== state.selfId) {
          particles.burst(ev.x, ev.y, 5, { color: TEAM_COLORS[ev.team] ?? '#ffffff', speed: 120, life: 0.3, size: 2 });
        }
        break;
      case 'armory':
        if (ev.id === state.selfId) toast(`Arma de prueba: ${(ev.weapon ?? '').toUpperCase()}`, 1400);
        break;
      case 'barrel':
        particles.ring(ev.x, ev.y, { radius: 30, color: TEAM_COLORS[ev.team] ?? '#ffffff', life: 0.28, size: 2.4 });
        particles.burst(ev.x, ev.y, 8, { color: '#ffd166', speed: 150, life: 0.28, size: 2 });
        break;
      // ── LAB CIUDADELA v0.2: explosiones, humo, armas de mapa y rebotes ──
      case 'smoke': {
        sfx.smoke(ev);
        const radius = Math.max(20, Number(ev.r ?? ev.w ?? 145));
        particles.burst(ev.x, ev.y, 10, { color: '#c9d6e6', speed: 90, life: 0.8, size: 4 });
        particles.ring(ev.x, ev.y, { radius: radius * 0.6, color: '#9fb3c8', life: 0.6, size: 3 });
        if (ev.id === state.selfId) toast('Humo desplegado · 6 s', 1600);
        break;
      }
      case 'wallstick':
        // Esquiva contra la pared: chispas en el punto de contacto y la
        // esquiva vuelve a estar lista (el dial se llena de golpe).
        sfx.bounce(ev);
        particles.burst(ev.x, ev.y, 9, { color: '#7ef7c8', speed: 140, life: 0.3, size: 2.2 });
        particles.ring(ev.x, ev.y, { radius: 22, color: TEAM_COLORS[ev.team] ?? '#7ef7c8', life: 0.25, size: 2 });
        break;
      case 'pulse': {
        const color = TEAM_COLORS[ev.team] ?? '#9fffd0';
        particles.ring(ev.x, ev.y, { radius: ev.r ?? 260, color, life: 0.45, size: 3 });
        particles.ring(ev.x, ev.y, { radius: (ev.r ?? 260) * 0.6, color: '#b8ffd8', life: 0.35, size: 2 });
        particles.burst(ev.x, ev.y, 16, { color: '#b8ffd8', speed: 220, life: 0.5, size: 2.2 });
        sfx.bounce(ev);
        if (nearMe(ev.x, ev.y, 600)) shake.add(1.2);
        break;
      }
      case 'plasma':
        sfx.bounce(ev);
        particles.ring(ev.x, ev.y, { radius: 30, color: '#9be7ff', life: 0.35, size: 2.4 });
        break;
      case 'plasmablock':
        particles.burst(ev.x, ev.y, 8, { color: '#9be7ff', speed: 160, life: 0.25, size: 2 });
        break;
      case 'bounce':
        sfx.bounce(ev);
        particles.burst(ev.x, ev.y, 5, { color: '#bcd9ff', speed: 110, life: 0.25, size: 2 });
        break;
      case 'weapon_pickup': {
        const info = weaponInfo(ev.w ?? ev.weapon ?? 'sniper');
        particles.ring(ev.x, ev.y, { radius: 34, color: '#7fe9ff', life: 0.5, size: 2.4 });
        particles.burst(ev.x, ev.y, 8, { color: '#7fe9ff', speed: 140, life: 0.45, size: 2.4 });
        if (ev.id === state.selfId) sfx.pickup('mine');
        if (ev.id === state.selfId) toast(`${info.short} recogido · ${info.label}`, 2000);
        break;
      }
      default:
        break;
    }
    if (ev.k !== 'capture') state.announcedCapture = null;
  }
}

// ───────────────────────────────────────────────────────────── input
const keys = new Set();
// El teclado vive en un Set de códigos: la resolución de intenciones
// (teclado/ratón/mando/táctil) está en `resolveFlightIntent` (módulo puro).

function isTypingTarget(target) {
  // SELECT incluido: con el selector enfocado, flechas/espacio eligen opciones
  // y NO pilotan la nave (además flightBlocked() deja el vuelo en neutral).
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
    (typeof HTMLSelectElement !== 'undefined' && target instanceof HTMLSelectElement) ||
    target?.isContentEditable === true;
}

window.addEventListener('keydown', (e) => {
  const typing = isTypingTarget(e.target);
  const playing = state.screen === 'playing';
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) && !typing) e.preventDefault();

  if (e.code === 'Tab') {
    // El scoreboard solo se abre jugando y sin un formulario enfocado; en menús
    // y formularios, Tab navega con normalidad.
    if (typing || !playing || !el.help.classList.contains('hidden')) return;
    e.preventDefault();
    keys.add('Tab');
    show(el.scoreboard, true);
    return;
  }
  if (e.key === 'm' || e.key === 'M') {
    if (!typing) toggleMute();
    return;
  }
  if (e.key === 'h' || e.key === 'H') {
    if (!typing) show(el.help, el.help.classList.contains('hidden'));
    return;
  }
  if (e.key === 'c' || e.key === 'C') {
    // Cámara: arena completa ⇄ seguimiento con zoom (en vivo, sin salir).
    if (!typing) {
      setCameraMode(cameraPrefs.mode === 'follow' ? 'overview' : 'follow');
      clearFlightInput();
    }
    return;
  }
  if (e.key === 'Escape') {
    if (!el.help.classList.contains('hidden')) show(el.help, false);
    if (typing) e.target.blur();
    return;
  }
  if (typing) {
    if (e.key === 'Enter' && e.target === el.chatInput) {
      const text = el.chatInput.value.trim();
      if (text) net.send({ t: 'chat', text });
      el.chatInput.value = '';
      el.chatInput.blur();
    }
    return;
  }
  if (respawnClassEligible() && ['KeyX', 'Enter', 'Escape'].includes(e.code)) {
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'KeyX' && !respawnPicker) openRespawnPicker();
    else if (e.code === 'Escape') cancelRespawnPicker();
    else if (e.code === 'Enter') { if (respawnPicker) confirmRespawnPicker(); else requestManualRespawn(); }
    return;
  }
  if (e.key === 't' || e.key === 'T' || e.key === 'Enter') {
    el.chatInput.focus();
    return;
  }
  if (e.key === 'r' || e.key === 'R') {
    if (state.mode === 'chaos' && state.screen === 'playing') {
      net.send({ t: 'chaos_armory' });
      toast('Siguiente arma de prueba', 1200);
    }
    return;
  }
  // Armas: 1/2 base (munición ilimitada) y 3/4 especiales recogidas en el mapa.
  // Sin munición NO se pide el arma (nada de intenciones basura).
  if ((e.code === 'KeyQ' || e.code === 'KeyE') && respawnClassOpen()) {
    cycleRespawnClass(e.code === 'KeyE' ? 1 : -1);
    e.preventDefault();
    return;
  }
  if (e.code === 'Digit1' || e.code === 'Numpad1') {
    if (state.tactical) selectWeapon('auto');
    return;
  }
  if (e.code === 'Digit2' || e.code === 'Numpad2') {
    if (state.tactical) selectWeapon('plasma');
    return;
  }
  if (e.code === 'Digit3' || e.code === 'Numpad3') {
    if (state.tactical) selectWeapon('sniper');
    return;
  }
  if (e.code === 'Digit4' || e.code === 'Numpad4') {
    if (state.tactical) selectWeapon('boomer');
    return;
  }
  // Flancos de teclado: humo (G) y rebote en pared (Alt). El auto-repeat del
  // sistema se ignora, así que mantener la tecla NO repite la acción.
  const flank = keyFlankAction(e.code, { repeat: e.repeat });
  if (flank !== null || FLANK_KEYS[e.code]) {
    if (flank === 'smoke' && state.tactical) requestSmoke();
    if (flank === 'bounce' && state.tactical) requestBounce();
    return;
  }
  if (e.key === 'Shift') {
    sfx.unlock();
  }
  keys.add(e.code);
  sfx.unlock();
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Tab') {
    keys.delete('Tab');
    show(el.scoreboard, false);
    return;
  }
  keys.delete(e.code);
});

// ───────────────────────────────────────────────── ratón (PC): apuntar/disparar
// El apuntado del ratón se mide contra el mundo real del servidor: la posición
// de pantalla se convierte con la cámara activa y luego se calcula el ángulo
// por el camino corto del toro (nunca "por la derecha" cruzando el borde).
function mouseAngleNow() {
  const me = state.view?.players?.find((p) => p.id === state.selfId) ?? state.pred;
  if (!me) return state.aimAngle;
  const toWorld = renderer.toWorld?.bind(renderer);
  if (typeof toWorld !== 'function') return state.aimAngle;
  const point = toWorld(mouse.x, mouse.y);
  return aimAngleFromPoint(me, point, state.world);
}

if (el.screen) {
  el.screen.addEventListener('mousemove', (event) => {
    mouse.x = event.clientX;
    mouse.y = event.clientY;
    mouse.inside = true;
    if (mouse.aiming) state.aimAngle = mouseAngleNow();
  });
  el.screen.addEventListener('mouseleave', () => {
    mouse.inside = false;
    mouse.aiming = false;
    mouse.fire = false;
  });
  el.screen.addEventListener('mousedown', (event) => {
    if (flightBlocked()) return;
    if (event.button === 2) {
      mouse.aiming = true;
      state.aimAngle = mouseAngleNow();
    }
    if (event.button === 0) mouse.fire = true;
  });
  // El menú contextual se cancela SOLO sobre el campo de juego.
  el.screen.addEventListener('contextmenu', (event) => event.preventDefault());
}
window.addEventListener('mouseup', (event) => {
  if (event.button === 2) mouse.aiming = false;
  if (event.button === 0) mouse.fire = false;
});

/** Suelta cualquier acción de vuelo sin perder arma ni casco elegidos. */
function releaseFlight() {
  keys.clear(); touch.clear();
  padInput = { rot: 0 };
  padTactical = { dash: 0, interact: false };
  mouse.aiming = false;
  mouse.fire = false;
  edges.clear();
  dashActions.clear();
  arenaEdges.clear();
  state.aiming = false;
  state.mouseAim = false;
  inputSender.reset();
  state.lastSentSig = '';
  state.lastActionSig = '';
  // Los flancos retenidos se CANCELAN al soltar el vuelo (blur, menú, chat,
  // ayuda): abrir un menú no debe lanzar el humo o el rebote que quedó
  // pendiente. El mensaje de suelta va NEUTRO para que el servidor suelte
  // cualquier intención anterior (incluida la de apuntar).
  actions.clear();
  dashActions.clear();
  if (state.screen === 'playing' || state.screen === 'ended') {
    const wire = {
      rot: 0, thrust: false, brake: false, fire: false, boost: false,
      weapon: state.tactical ? state.weapon : 'auto',
      dash: 0, dashId: 0, interact: false,
      aim: false, aimAngle: state.aimAngle, moveX: 0, moveY: 0,
      smoke: false, bounce: false,
      model: state.model,
    };
    net.send(inputWireIntent(wire, ++state.seq));
  }
}
window.addEventListener('blur', releaseFlight);
document.addEventListener('visibilitychange', releaseFlight);
window.addEventListener('orientationchange', releaseFlight);

window.addEventListener('wheel', (event) => {
  if (flightBlocked() || !state.tactical) return;
  // La rueda cicla armas DISPONIBLES (nunca una especial sin munición).
  cycleWeaponAmmo(event.deltaY > 0 ? 1 : -1);
});

/** Vector de desplazamiento lateral (apuntando) desde WASD/cursores o stick. */
/**
 * AUTO (disparo automático del táctil) con límites sensatos; DISPARO pulsado
 * a mano siempre dispara:
 *  - no gasta armas de munición limitada (sniper y lanzagranadas del mapa):
 *    antes las vaciaba solas en segundos;
 *  - no dispara muerto ni mientras dura tu protección de aparición: en Caos
 *    disparar la cancela, y con AUTO se perdía en el instante de reaparecer.
 */
function autofireFilter(fingers) {
  if (!fingers.fire || touch.fireHeld || !touch.autofire) return fingers;
  const limitedAmmo = state.tactical && (state.weapon === 'sniper' || state.weapon === 'boomer');
  const me = state.latest?.ps?.find((row) => row[0] === state.selfId);
  // Muerto tampoco: si no, el servidor recibe "disparar" en el primer
  // instante de la reaparición, antes de que el celular sepa que está protegido.
  const waiting = !me || (me[8] & FLAG.ALIVE) === 0 || (me[8] & FLAG.PROTECTED) !== 0;
  if (limitedAmmo || waiting) return { ...fingers, fire: false };
  // AUTO suelta la bola cuando el servidor confirma carga completa. Mantiene
  // el disparo suelto hasta ver la carga vacía, incluso si se pierde un frame.
  const chaosMixed = state.chaosMix && CHAOS_MIX_MODES.includes(state.mode);
  if (state.weapon === 'auto' && !chaosMixed && classOfId(state.selfId).buster &&
      state.selfTac?.charge === 1) return { ...fingers, fire: false };
  return fingers;
}

/** Modos con barrel roll (esquiva) aunque no sean tácticos. */
function rollMode(mode = state.mode) {
  return mode === 'asteroids' || mode === 'asteroids3' || mode === 'stocks';
}

function keyDash() {
  return (keys.has('KeyE') ? 1 : 0) + (keys.has('KeyQ') ? -1 : 0);
}

/**
 * Muestreo ÚNICO por frame: se consume el estado de teclado/ratón/mando y los
 * flancos pendientes una sola vez, y el resultado se reusa en la vista, la
 * predicción y el envío. Así ningún flanco se consume dos veces ni se pierde.
 */
function currentInput() {
  if (flightBlocked()) {
    state.aiming = false;
    return sanitizeInputIntent({ weapon: state.tactical ? state.weapon : 'auto', model: state.model });
  }
  const fingers = autofireFilter(touch.read());
  const tacFingers = touch.readTactical();
  const downed = state.tactical && state.selfDowned;
  // Pantalla TV: cada mando YA es su propio piloto (couch.js). Si además se
  // leyera aquí, el primer mando movería también la nave de la TV (cuando la
  // TV juega con teclado): una palanca para dos naves.
  const pad = couch.tv ? null : state.pad;
  if (pad?.assteroids?.flight === 'omni-aim' && !Number.isFinite(pad.assteroids.aimAngle) && !mouse.aiming) {
    const heading = state.pred?.angle ?? state.view?.players?.find(p => p.id === state.selfId)?.angle;
    if (Number.isFinite(heading)) state.aimAngle = heading;
  }
  // La mira del ratón se recalcula en CADA muestreo (una vez por frame): si la
  // nave o la cámara se mueven con el cursor quieto, el ángulo contra el mundo
  // cambia igualmente. Antes solo se actualizaba con mousemove/mousedown.
  if (mouse.inside && mouse.aiming && !downed) {
    const nextAngle = mouseAngleNow();
    if (Number.isFinite(nextAngle)) state.aimAngle = nextAngle;
  }
  const smokeSrc = !downed && (pad?.v2?.smoke === true || state.requestSmoke === true || (state.tactical && tacFingers.smoke === true));
  const bounceSrc = !downed && (pad?.v2?.bounce === true || state.requestBounce === true);
  state.requestSmoke = false;
  state.requestBounce = false;
  const smoke = edges.edge('smoke', smokeSrc);
  const bounce = edges.edge('bounce', bounceSrc);
  const resolved = resolveFlightIntent({
    keys,
    pad,
    mouse: { inside: mouse.inside, aiming: mouse.aiming && !downed, fire: mouse.fire, angle: state.aimAngle },
    touch: { ...fingers, interact: state.tactical && tacFingers.interact === true },
    tacticalProfile: state.tactical,
    // Apuntado (mira que avanza): solo modos tácticos. Francotiradores es a
    // ciegas: se vuela y se dispara como en Todos contra todos.
    aimProfile: state.tactical,
    aiming: state.aiming,
    lastAimAngle: state.aimAngle,
    shipAngle: state.pred?.angle ?? state.view?.players?.find(p => p.id === state.selfId)?.angle ?? state.aimAngle,
    model: state.model,
    weapon: state.weapon,
    smoke,
    bounce,
    dashKeys: downed ? 0 : (keyDash() || (state.tactical || rollMode() ? tacFingers.dash : 0)),
    dashProfile: state.tactical || rollMode(),
    downed,
  });
  state.aiming = resolved.aiming;
  state.mouseAim = resolved.aimSource === 'mouse';
  if (resolved.aiming || resolved.intent.flight === 'omni-aim') state.aimAngle = resolved.aimAngle;
  // Flancos retenidos: si el frame no puede enviar (ritmo/presupuesto), el
  // flanco sigue pendiente hasta viajar en un mensaje real.
  if (resolved.intent.smoke) actions.request('smoke');
  if (resolved.intent.bounce) actions.request('bounce');
  const intent = { ...resolved.intent };
  intent.smoke = actions.value('smoke');
  intent.bounce = actions.value('bounce');
  if (downed) dashActions.clear();
  return sanitizeInputIntent(dashActions.sample(intent, pad?.assteroids?.dashReleased === true));
}

/**
 * Envío del input: los flancos de acción salen de inmediato y el apuntado
 * continuo se limita al ritmo del contrato (30 Hz), sin superar nunca el
 * presupuesto de 60 mensajes/s. La mira local no espera a nadie.
 */
function sendInput(now, input) {
  const wire = { ...input, weapon: state.tactical ? state.weapon : 'auto', model: state.model };
  state.intent = wire;
  const digest = intentDigest(wire);
  const actionDigest = intentDigest(wire, ACTION_FIELDS) + `|dashId:${wire.dashId ?? ''}`;
  const instant = actionDigest !== state.lastActionSig;
  const changed = digest !== state.lastSentSig;
  if (!inputSender.due(now, { instant, changed })) return;
  // El socket cerrado NO cuenta como envío: ni se marcan las huellas como
  // enviadas ni se sueltan los flancos retenidos (se reintentan al reconectar).
  if (!net.send(inputWireIntent(wire, ++state.seq))) return;
  state.lastSentSig = digest;
  state.lastActionSig = actionDigest;
  // El flanco solo se suelta cuando REALMENTE ha viajado en este mensaje.
  actions.commitWire(wire);
  dashActions.commitWire(wire);
}

/**
 * Control más cercano a `from` en la dirección pedida, por posición en
 * pantalla: se exige avanzar en ese eje y se penaliza el desvío lateral.
 */
function spatialNext(from, items, dir) {
  const r = from.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  let best = null;
  let bestScore = Infinity;
  for (const el of items) {
    if (el === from) continue;
    const q = el.getBoundingClientRect();
    const qx = q.left + q.width / 2;
    const qy = q.top + q.height / 2;
    const dx = qx - cx;
    const dy = qy - cy;
    let main;
    let side;
    if (dir === 'up') { main = -dy; side = Math.abs(dx); if (q.bottom > r.top + 2) continue; }
    else if (dir === 'down') { main = dy; side = Math.abs(dx); if (q.top < r.bottom - 2) continue; }
    else if (dir === 'left') { main = -dx; side = Math.abs(dy); if (q.right > r.left + 2 || Math.abs(dy) > Math.max(r.height, q.height)) continue; }
    else { main = dx; side = Math.abs(dy); if (q.left < r.right - 2 || Math.abs(dy) > Math.max(r.height, q.height)) continue; }
    if (main <= 0) continue;
    const score = main + side * 2.5;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}

function updateController(now, { suppressConfirm = false, menuOnly = false } = {}) {
  const pad = controller.poll(now);
  state.pad = pad;
  state.padActive = !!(pad.connected && pad.supported);
  const status = !window.isSecureContext || !navigator.getGamepads
    ? 'Mandos: abre localhost o HTTPS para habilitarlos.'
    : !pad.connected ? 'Mando: conecta por USB/Bluetooth y pulsa un botón.'
    : !pad.supported ? 'Mando sin mapa estándar: prueba otro navegador o usa teclado.'
    : `${pad.family} conectado · ${gamepadProfile(controllerProfileChoice).label}`;
  if (status !== padStatus) {
    padStatus = status;
    for (const node of document.querySelectorAll('.controller-status')) node.textContent = status;
    $('controller-live').textContent = pad.connected && pad.supported ? `${pad.family} · ${gamepadProfile(controllerProfileChoice).label}` : 'Teclado';
    if (el.padHint) {
      el.padHint.textContent = pad.connected && pad.supported
        ? `${pad.family} · ${gamepadProfile(controllerProfileChoice).label}`
        : 'Conecta tu mando y elige el perfil de movimiento que prefieras.';
    }
  }
  padInput = { rot: 0 };
  padTactical = { dash: 0, interact: false };
  if (!document.hasFocus() || document.hidden || !pad.supported) {
    controller.suppressGameplay();
    show(el.scoreboard, state.screen === 'playing' && el.help.classList.contains('hidden') && (touchTable || keys.has('Tab')));
    return;
  }
  const typing = isTypingTarget(document.activeElement);
  const helpOpen = !el.help.classList.contains('hidden');
  if (pad.pressed.menu) {
    if (state.screen === 'lobby' && !helpOpen && !$('start-btn').disabled) $('start-btn').click();
    else if (state.screen === 'ended' && !$('rematch-force-btn').classList.contains('hidden')) $('rematch-force-btn').click();
    else if (state.screen === 'playing' || helpOpen) show(el.help, !helpOpen);
  }
  if (pad.pressed.back && helpOpen) {
    if (!$('quit-confirm').classList.contains('hidden')) show($('quit-confirm'), false);
    else show(el.help, false);
  } else if (pad.pressed.back && state.screen === 'menu' && el.menu.dataset.setupStep !== 'home') {
    $('setup-back').click();
  }
  const overlay = !el.help.classList.contains('hidden') ? el.help :
    state.screen === 'menu' ? el.menu : state.screen === 'lobby' ? el.lobby :
    state.screen === 'ended' ? el.endgame : null;
  show(el.scoreboard, !overlay && (touchTable || pad.buttons.scoreboard || keys.has('Tab')));
  if (overlay) {
    controller.suppressGameplay();
    // En menús ✕/A confirma y NUNCA dispara ni rebota.
    // Se navega por botones, listas (formato, mapa…) y casillas (bots, + Caos).
    // Lo que está dentro de un <details> cerrado no se puede enfocar: se salta
    // (su <summary> sí, para abrirlo con ✕/A).
    const buttons = [...overlay.querySelectorAll('button, select, input[type="checkbox"], input[type="range"], summary')]
      .filter(b => !b.disabled && b.getClientRects().length && (b.tagName === 'SUMMARY' || !b.closest('details:not([open])')));
    // ←→ sobre un deslizador (volumen) lo ajustan en vez de moverse.
    const slider = document.activeElement?.type === 'range' && buttons.includes(document.activeElement) ? document.activeElement : null;
    if (slider && (pad.nav === 'left' || pad.nav === 'right')) {
      const step = Math.max(1, Math.round((Number(slider.max) - Number(slider.min)) / 20));
      slider.value = String(Number(slider.value) + (pad.nav === 'right' ? step : -step));
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
    } else if ((pad.nav || pad.move) && buttons.length) {
      const index = buttons.indexOf(document.activeElement);
      // Navegación espacial: ↑↓←→ van al control más cercano en esa dirección
      // (filas de opciones, columnas…); si no hay nada, avanza en orden.
      const next = index < 0 ? buttons[0]
        : pad.nav ? (spatialNext(buttons[index], buttons, pad.nav) || buttons[index])
        : buttons[(index + pad.move + buttons.length) % buttons.length];
      next.focus();
      next.scrollIntoView?.({ block: 'nearest' });
    }
    if (pad.pressed.confirm && !suppressConfirm && document.activeElement?.type !== 'range') {
      sfx.unlock();
      const focused = buttons.includes(document.activeElement) ? document.activeElement :
        overlay.querySelector('button.primary:not(:disabled)');
      if (focused?.tagName === 'SELECT') {
        // ✕/A en una lista pasa a la siguiente opción.
        focused.selectedIndex = (focused.selectedIndex + 1) % focused.options.length;
        focused.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        focused?.click();
      }
    }
    return;
  }
  // Pantalla TV en partida: el mando solo abre/navega menús, nunca vuela aquí.
  if (menuOnly) return;
  // Muerto esperando reaparecer: ◀ ▶ de la cruceta cambian de clase.
  const navLR = pad.nav === 'left' ? -1 : pad.nav === 'right' ? 1 : 0;
  if (respawnClassEligible()) {
    if (!respawnPicker && pad.pressed.classMenu) { openRespawnPicker(); }
    else if (respawnPicker && pad.pressed.back) { cancelRespawnPicker(); }
    else if (respawnPicker && pad.pressed.confirm) { confirmRespawnPicker(); }
    else if (!respawnPicker && pad.pressed.confirm) { requestManualRespawn(); }
    else if (respawnPicker && navLR !== 0 && navLR !== state.padClassNav) cycleRespawnClass(navLR);
    state.padClassNav = navLR;
    controller.suppressGameplay();
    return;
  }
  state.padClassNav = navLR;
  if (typing) controller.suppressGameplay();
  if (!typing && state.screen === 'playing') {
    // Override de la v0.2: en modo táctico LT apunta (no frena) y ✕/A rebota
    // (no dispara). R1/RB dispara siempre y RT dispara mientras se apunta.
    if (state.tactical && !state.selfDowned) {
      padInput = {
        ...pad.input,
        brake: false,
        fire: !!pad.v2?.fire || (!!pad.v2?.aim && !!pad.v2?.thrust),
      };
    } else {
      padInput = pad.input;
    }
    padTactical = {
      dash: pad.tactical?.dash ?? 0,
      interact: !!pad.tactical?.interact,
    };
    // □/X cicla SOLO armas disponibles (las especiales exigen munición).
    if (state.tactical && pad.pressed.weapon) cycleWeaponAmmo(1);
    if (state.tactical && pad.assteroids) {
      if (pad.pressed.selectAuto) selectWeapon('auto');
      if (pad.pressed.selectSniper || pad.pressed.sniper) selectWeapon('sniper');
      if (pad.pressed.selectBoomer) selectWeapon('boomer');
    }
    if (state.tactical && pad.pressed.smoke && !state.selfDowned) requestSmoke();
    if (state.tactical && pad.pressed.bounce && !state.selfDowned) requestBounce();
    if (padInput.fire || padInput.thrust || padInput.boost) sfx.unlock();
  }
}

function toggleMute() {
  const muted = sfx.toggle();
  el.muteBtn.textContent = muted ? '🔇' : '🔊';
  toast(muted ? 'Sonido silenciado' : 'Sonido activado', 1200);
  if (!muted) sfx.ui();
}

const SOUND_PACK_SLOTS = [
  ['shoot', 'Disparo'], ['shoot-nova', 'Disparo Nova'], ['explosion', 'Explosión'], ['pickup', 'Recoger cápsula'],
  ['blink', 'Motor de Salto'], ['engine', 'Motor'], ['boost', 'Boost'], ['hit', 'Impacto en el casco'],
  ['shield', 'Escudo'], ['death', 'Nave destruida'], ['win', 'Victoria'], ['lose', 'Derrota'],
  ['menu', 'Clic de menú'], ['music', 'Música de fondo'],
];

function renderSoundPack() {
  const saved = new Map(sfx.soundPackList().map((item) => [item.key, item.name]));
  el.soundPackList.innerHTML = '';
  for (const [key, label] of SOUND_PACK_SLOTS) {
    const row = document.createElement('div');
    row.className = 'sound-pack-row';
    const name = document.createElement('div');
    name.innerHTML = `<b>${escapeHtml(label)}</b><small>${escapeHtml(saved.get(key) ?? 'Sintetizado (por defecto)')}</small>`;
    const choose = document.createElement('label');
    choose.className = 'ghost';
    choose.textContent = 'ELEGIR';
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'audio/wav,audio/mpeg,audio/ogg,audio/*';
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        await sfx.setCustomSound(key, file);
        sfx.unlock();
        renderSoundPack();
        toast(`${label}: sonido actualizado`, 1400);
      } catch (error) { toast(error?.message ?? 'No se pudo cargar ese audio', 2200); }
    });
    choose.append(input);
    const actions = document.createElement('button');
    actions.type = 'button';
    actions.className = 'ghost';
    actions.textContent = saved.has(key) ? 'PROBAR' : 'POR DEFECTO';
    actions.disabled = !saved.has(key);
    actions.addEventListener('click', () => { sfx.unlock(); sfx.previewCustomSound(key); });
    row.append(name, choose, actions);
    if (saved.has(key)) {
      const clear = document.createElement('button');
      clear.type = 'button'; clear.className = 'ghost'; clear.textContent = '×'; clear.title = 'Volver al sonido sintetizado'; clear.setAttribute('aria-label', `Quitar sonido propio de ${label}`);
      clear.addEventListener('click', async () => { await sfx.removeCustomSound(key); renderSoundPack(); });
      row.append(clear);
    }
    el.soundPackList.append(row);
  }
}

async function openSoundPack() {
  sfx.unlock();
  await sfx.loadSoundPack();
  renderSoundPack();
  show(el.soundPack, true);
}

// ───────────────────────────────────────────────── LAB CIUDADELA (armas y flancos)
/** Selección ABSOLUTA de arma (1/2/3/4, □/X cicla, rueda del ratón). */
function selectWeapon(next, { announce = true } = {}) {
  const wanted = sanitizeInputIntent({ weapon: next }).weapon;
  // Las especiales solo se equipan con munición de pad recogida (autoridad del
  // servidor: si el servidor no la reconoce, la vista vuelve a `auto`).
  if (state.tactical && !weaponAvailable(state.selfTac, wanted) && wanted !== state.weapon) {
    toast(`${weaponInfo(wanted).short} sin munición · se recoge en el mapa`, 2200);
    return;
  }
  if (wanted === state.weapon) return;
  state.weapon = wanted;
  state.weaponAt = performance.now();
  if (announce) {
    const info = weaponInfo(wanted);
    toast(`${info.short} · ${info.label}`, 1600);
  }
  sfx.ui();
  renderWeaponUi();
}

/** Cicla armas DISPONIBLES (nunca deja el arma en una especial vacía). */
function cycleWeaponAmmo(direction = 1) {
  const next = cycleAvailableWeapon(state.weapon, state.selfTac);
  if (next === state.weapon) {
    if (!weaponAvailable(state.selfTac, 'auto')) return;
    toast('Sin cambios: no hay más armas con munición', 1600);
    return;
  }
  selectWeapon(next, { announce: true });
  void direction;
}

/** Humo: solo se pide por flanco y con cargas (la nube la decide el servidor). */
function requestSmoke() {
  if (state.selfDowned) return;
  if (state.tactical && classOfId(state.selfId).ability !== 'smoke') {
    // Pesada (escudo) / Soporte (pulso): el mismo botón usa su habilidad.
    if ((state.selfTac?.abilityCd ?? 0) <= 0) state.requestSmoke = true;
    return;
  }
  const charges = state.selfTac?.smokeAmmo ?? 0;
  if (!state.tactical || charges <= 0) {
    toast('Sin cargas de humo', 1600);
    return;
  }
  state.requestSmoke = true;
}

/** Rebote en pared: flanco, con cooldown autoritativo del servidor. */
function requestBounce() {
  if (state.selfDowned) return;
  if (!state.tactical) return;
  if ((state.selfTac?.bounceCd ?? 0) > 0) return;
  state.requestBounce = true;
}

/** Refleja arma equipada y munición (autoritativa) en el HUD compacto. */
function renderWeaponUi() {
  const player = state.selfTac;
  const rows = weaponHudRows(player);
  for (const btn of el.weaponSeg.querySelectorAll('button[data-weapon]')) {
    const row = rows.find((r) => r.id === btn.dataset.weapon);
    if (!row) continue;
    const on = btn.dataset.weapon === state.weapon;
    const empty = !row.available;
    btn.classList.toggle('selected', on);
    btn.classList.toggle('empty', empty);
    btn.disabled = empty;
    btn.setAttribute('aria-pressed', String(on));
    const ammo = btn.querySelector('.w-ammo');
    if (ammo) {
      ammo.textContent = row.special ? String(row.ammo) : '∞';
      ammo.classList.toggle('low', row.special && row.ammo <= 1);
    }
    if (row.special) btn.title = `${row.label} · ${row.ammo}/${row.ammoMax} · tecla ${row.key}`;
  }
}

function buildWeaponUi() {
  // Botones de arma: funcionan con ratón en escritorio y son accesibles.
  el.weaponSeg.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-weapon]');
    if (!btn || btn.disabled) return;
    selectWeapon(btn.dataset.weapon);
    clearFlightInput();
  });
  el.chaosArmoryBtn.addEventListener('click', () => {
    if (state.mode !== 'chaos' || state.phase !== 'playing') return;
    net.send({ t: 'chaos_armory' });
    toast('Siguiente arma de prueba', 1200);
  });
  el.chaosArmoryTop.addEventListener('click', () => {
    if (state.mode !== 'chaos' || state.phase !== 'playing') return;
    net.send({ t: 'chaos_armory' });
    toast('Siguiente arma de prueba', 1200);
  });
  renderWeaponUi();
}

/** Muestra u oculta el HUD táctico según `tac.on` confirmado por el servidor. */
function renderTacticalUi() {
  const on = state.tactical;
  document.documentElement.classList.toggle('tac-mode', on);
  show(el.weaponStrip, on);
  show(el.weaponVital, on);
  // Táctil: en Francotiradores, Knockout y Stocks solo existe la esquiva
  // (barrel roll); humo y rescate son de los modos tácticos.
  const rollOnly = rollMode() && state.phase !== 'lobby';
  show($('touch-tac'), on || rollOnly);
  show($('touch-smoke'), on);
  show($('touch-rescue'), on);
  show(el.chaosArmoryBtn, on && state.mode === 'chaos' && state.phase === 'playing');
  show(el.chaosArmoryTop, on && state.mode === 'chaos' && state.phase === 'playing');
  show(el.dashVital, on);
  show(el.smokeVital, on);
  show(el.bounceVital, on);
  show(el.aimVital, on);
  if (!on) {
    show(el.tacStatus, false);
    show(el.padPrompt, false);
    el.dashBar.style.width = '0%';
    el.dashNum.textContent = '—';
    el.smokeNum.textContent = '0/2';
    el.bounceBar.style.width = '0%';
    el.bounceNum.textContent = '—';
    el.aimNum.textContent = '—';
    renderTouchShot();
  }
  renderWeaponUi();
}

function renderTouchShot(text = 'DISPARO', label = 'Disparar') {
  if (el.touchFire.textContent !== text) el.touchFire.textContent = text;
  if (el.touchFire.getAttribute('aria-label') !== label) el.touchFire.setAttribute('aria-label', label);
}

/** Estado del HUD táctico a partir de la vista (arma, esquiva, derribo/rescate). */
function renderTacticalStatus(view) {
  if (!state.tactical) return;
  const me = view?.players.find((p) => p.id === state.selfId);
  if (!me) return;
  const info = tacticalOf(state.tac, state.selfId);
  const cls = classOfId(state.selfId);

  // Cooldown de esquiva AUTORITATIVO (el del servidor, no invención local).
  // Con 0 (sala de prueba) la barra queda al 100 % y se anuncia SIN ESPERA.
  const dash = dashState(info, state.dashCooldown * classOfId(state.selfId).dashCd);
  el.dashBar.style.width = `${clamp(dash.fraction * 100, 0, 100)}%`;
  el.dashNum.textContent = dash.text;
  if (info.dashCharges && !dash.zero) {
    const fractions = info.dashCharges.map(v => clamp(1 - v / dash.cooldown, 0, 1));
    const ready = info.dashCharges.filter(v => v <= 0).length;
    el.dashBar.style.width = '100%';
    el.dashBar.style.background = `linear-gradient(to right, #7ef7c8 0% ${fractions[0]*48}%, #334155 ${fractions[0]*48}% 48%, transparent 48% 52%, #7ef7c8 52% ${52+fractions[1]*48}%, #334155 ${52+fractions[1]*48}% 100%)`;
    el.dashNum.textContent = `${ready}/2`;
  } else { el.dashBar.style.background = ''; }

  // Munición de humo y cooldown de rebote en pared (ambos del servidor).
  const ability = cls.ability;
  const cd = info?.abilityCd ?? 0;
  const cooling = ability !== 'smoke' && cd > 0;
  const cooldownText = cooling ? `${Math.max(0.1, cd).toFixed(1)}s` : '';
  const smoke = ability === 'smoke' ? smokeRail(info, cls.smokeCapacity) : null;
  // Pesada y Soporte muestran su recarga en el mismo espacio del humo.
  el.smokeNum.textContent = smoke?.text ?? (cooldownText || 'LISTO');
  el.smokeNum.classList.toggle('low', smoke ? smoke.ammo <= 0 : cooling);
  const abilityLabel = ABILITY_LABEL[ability] ?? 'HUMO';
  const smokeLabel = el.smokeVital?.querySelector('.vital-label');
  if (smokeLabel && smokeLabel.textContent !== abilityLabel) smokeLabel.textContent = abilityLabel;
  const touchSmokeLabel = $('touch-smoke-label');
  if (touchSmokeLabel.textContent !== abilityLabel) {
    touchSmokeLabel.textContent = abilityLabel;
    $('touch-smoke').setAttribute('aria-label', ability === 'smoke' ? 'Lanzar humo' : `Activar ${abilityLabel.toLowerCase()}`);
  }
  const touchAbilityDetail = $('touch-ability-detail');
  const abilityDetail = smoke?.text ?? cooldownText;
  if (touchAbilityDetail.textContent !== abilityDetail) touchAbilityDetail.textContent = abilityDetail;
  const bounce = bounceState(info);
  el.bounceBar.style.width = `${(bounce.fraction * 100).toFixed(0)}%`;
  el.bounceNum.textContent = bounce.text;

  // El servidor publica tanto la puntería como la carga de las armas de clase.
  const aim = aimState(info);
  const baseEquipped = info.weapon === 'auto' && !(state.chaosMix && CHAOS_MIX_MODES.includes(state.mode));
  if (cls.buster && baseEquipped) {
    const c = me.alive ? info.charge : 0;
    const level = busterSnapshotLevel(c, cls.buster);
    const text = level === 2 ? 'BOLA MÁX' : level === 1 ? 'BOLA 1' : c > 0 ? 'CARGANDO' : 'CAÑÓN';
    el.aimNum.textContent = text;
    el.aimVital.classList.toggle('steady', level === 2);
    renderTouchShot(text, 'Cargar y disparar bola de energía');
  } else if (cls.laser && baseEquipped) {
    const laserCharge = me.alive && me.charging ? `${Math.round(info.charge * 100)}%` : '';
    el.aimNum.textContent = laserCharge ? `CARGA ${laserCharge}` : 'LÁSER';
    el.aimVital.classList.toggle('steady', info.charge >= 1);
    renderTouchShot(laserCharge ? `LÁSER ${laserCharge}` : 'LÁSER', 'Cargar y disparar láser');
  } else {
    renderTouchShot();
    el.aimNum.textContent = aim.on ? (aim.steady ? 'FIJA' : `${Math.round(aim.charge * 100)}%`) : '—';
    el.aimVital.classList.toggle('steady', aim.steady);
  }

  // Aviso de arma recogible cercana (solo vivo y sin apuntar a la ayuda).
  const pad = nearestPad(view?.weaponPads, me, state.world, torusDistance);
  if (pad) {
    el.padPrompt.textContent = padPromptText(pad);
    el.padPrompt.dataset.type = pad.type;
    show(el.padPrompt, true);
  } else {
    show(el.padPrompt, false);
  }

  if (me.downed) {
    el.tacStatus.className = 'tac-status downed';
    el.tacStatus.textContent = downedStatusText(me);
    show(el.tacStatus, true);
    return;
  }
  const target = nearestReviveTarget(view.players, me, state.world, torusDistance);
  if (target) {
    el.tacStatus.className = 'tac-status revive';
    el.tacStatus.textContent = `${reviveStatusText(target)} · ${playerName(target.id)}`;
    show(el.tacStatus, true);
    return;
  }
  show(el.tacStatus, false);
}

let tacHintSig = '';
/** Pista discreta de controles tácticos durante la partida (teclado o mando). */
function renderTacticalHint() {
  const text = state.screen === 'playing'
    ? flightHint({ padActive: state.padActive, tactical: state.tactical, downed: state.selfDowned, profile: controllerProfileChoice })
    : '';
  // Se ve al empezar (o al cambiar de mando a teclado) y se desvanece a los
  // 20 s: es un recordatorio, no un letrero fijo encima del combate.
  if (text !== tacHintSig) {
    tacHintSig = text;
    tacHintAt = performance.now();
    el.tacHint.textContent = text;
    show(el.tacHint, !!text);
  }
  el.tacHint.classList.toggle('faded', !!text && performance.now() - tacHintAt > 20000);
}
let tacHintAt = 0;

// ─────────────────────────────────────────────────────── vista interpolada
// La interpolación y la predicción toroidal viven en motion.js y SIEMPRE usan
// el mundo del servidor (state.world): envolver con las constantes clásicas
// teletransportaba la nave al cruzar los bordes de arenas grandes.

function buildView(now, input = state.frameInput) {
  const buffered = snapBuf.sample(now);
  // Sin `tk` (servidor viejo) se usa el método anterior por hora de llegada.
  const b = buffered?.b ?? state.snapB;
  if (!b) return null;
  const a = buffered?.a ?? state.snapA ?? b;
  const t = buffered ? buffered.t : interpolationFactor(a.at, b.at, now, INTERP_DELAY, 1.35);

  const dataA = a.data;
  const dataB = b.data;
  const world = state.world;

  // LAB TÁCTICO: parser tolerante (si el servidor no manda `tac`, va apagado).
  const tactical = parseTactical(dataB.tac, { mode: dataB.gm ?? state.mode });
  const meTac = tactical.players.get(state.selfId) ?? null;
  state.tactical = tactical.on;
  state.tac = tactical;
  state.selfTac = tacticalOf(tactical, state.selfId);
  state.dashCd = meTac?.dashCd ?? 0;
  state.dashCooldown = tactical.dashCooldown;
  state.aimCharge = state.selfTac.aimCharge01;
  state.selfDowned = tactical.on && !!meTac?.downed;
  // Fuera del perfil táctico (ffa/arcade) el arma vuelve al cañón de siempre:
  // las especiales solo existen donde el servidor las reconoce.
  if (!tactical.on && state.weapon !== 'auto') {
    state.weapon = 'auto';
    renderWeaponUi();
  }
  // El servidor es la autoridad del arma equipada; se adopta su valor salvo que
  // acabemos de cambiarla (evita parpadeo con la latencia de ida y vuelta).
  if (tactical.on && meTac && now - state.weaponAt > 400 && meTac.weapon !== state.weapon) {
    state.weapon = meTac.weapon;
    renderWeaponUi();
  }

  const players = [];
  const mapA = new Map(dataA.ps.map((p) => [p[0], p]));
  const latestPlayers = new Map((state.latest?.ps ?? []).map(row => [row[0], row]));
  const latestAge = state.snapB ? now - state.snapB.at : Infinity;
  for (const pB of dataB.ps) {
    let pA = mapA.get(pB[0]) ?? pB;
    // Reaparición (o muerte) entre los dos snapshots: no se mezcla el lugar y
    // el ángulo donde murió con los de la reaparición; se usa el más nuevo.
    if (((pA[8] ^ pB[8]) & FLAG.ALIVE) !== 0) pA = pB;
    const [x, y] = lerpPos(pA[2], pA[3], pB[2], pB[3], t, world);
    const meta = state.roster.get(pB[0]);
    const tac = tacticalOf(tactical, pB[0]);
    const cls = classOfId(pB[0]);
    players.push({
      id: pB[0],
      team: pB[1],
      x,
      y,
      vx: pB[4],
      vy: pB[5],
      angle: lerpAngle(pA[6], pB[6], t),
      guideAngle: serverGuideAngle(latestPlayers.get(pB[0]), latestAge, FLAG.ALIVE),
      hp: pB[7],
      alive: (pB[8] & FLAG.ALIVE) !== 0,
      protected: pB[10],
      boosting: (pB[8] & FLAG.BOOSTING) !== 0,
      shield: (pB[8] & FLAG.SHIELD) !== 0,
      rapid: (pB[8] & FLAG.RAPID) !== 0,
      spread: (pB[8] & FLAG.SPREAD) !== 0,
      revealed: (pB[8] & FLAG.REVEALED) !== 0,
      plasma: (pB[8] & FLAG.PLASMA) !== 0,
      charging: (pB[8] & FLAG.CHARGING) !== 0,
      charge01: tac.charge,
      muzzleFlash: (muzzleFlashes.get(pB[0]) ?? 0) / MUZZLE_FLASH_SECONDS,
      chargeKind: cls.buster ? 'buster' : 'laser',
      busterStage: cls.buster ? busterSnapshotLevel(tac.charge, cls.buster) : 0,
      laserGuideRange: cls.laser && laserRange(cls.laser, tac.charge),
      classLook: cls.look,
      specialization: cls.specialization,
      boostCd: pB[9],
      kills: pB[12],
      deaths: pB[13],
      bot: (pB[8] & FLAG.BOT) !== 0,
      slot: meta?.slot ?? null,
      color: meta?.color ?? TEAM_COLORS[pB[1]] ?? '#9fc4ff',
      name: meta?.name ?? '',
      thrusting: Math.hypot(pB[4], pB[5]) > 12,
      // Vista táctica por jugador (contrato fijo; neutra si el perfil está off).
      weapon: tac.weapon,
      dashCd: tac.dashCd,
      dashCharges: tac.dashCharges,
      downed: tac.downed,
      downedRemaining: tac.downedRemaining,
      reviveProgress: tac.reviveProgress,
      surrenderProgress: tac.surrenderProgress,
      downedHp: tac.downedHp,
      // v0.2 (aditivo): casco cosmético, puntería y munición de pad.
      // El roster lleva la nave elegida en TODOS los modos (las filas tácticas
      // solo viajan en algunos); sin roster, la del snapshot táctico.
      model: meta?.model ?? tac.model,
      aiming: tac.aiming,
      ammoSniper: tac.ammoSniper,
      ammoBoomer: tac.ammoBoomer,
      smokeAmmo: tac.smokeAmmo,
      bounceCd: tac.bounceCd,
      aimCharge: tac.aimCharge01,
      aimTime: tac.aimTime ?? 0,
    });
  }

  // Insignias de reaparición derivadas del snapshot (no de eventos perdidos).
  // La fase entra aquí para rearmar el flanco en la transición a 'playing'.
  badges.update(players, now, dataB.ph);
  for (const p of players) {
    const progress = badges.progress(p.id, now);
    p.badge = progress == null ? null : { label: badges.label(p.id, state.selfId, p.slot), progress };
  }

  const bulMapA = new Map(dataA.bs.map((x) => [x[0], x]));
  const bullets = dataB.bs.map((bB) => {
    const bA = bulMapA.get(bB[0]) ?? bB;
    const [x, y] = lerpPos(bA[1], bA[2], bB[1], bB[2], t, world);
    // El color de la bala sale del DUEÑO (necesario en ffa: el bit cyan/coral
    // no identifica a cada piloto).
    const ownerMeta = state.roster.get(bB[5]);
    return {
      x,
      y,
      angle: bB[3],
      owner: bB[5],
      team: bB[4] === 0 ? 'cyan' : 'coral',
      color: ownerMeta?.color ?? (bB[4] === 0 ? TEAM_COLORS.cyan : TEAM_COLORS.coral),
      kind: parseBulletKind(bB),
    };
  });

  const pickups = (dataB.pu ?? []).map((pu) => ({
    id: pu[0],
    x: pu[1],
    y: pu[2],
    type: POWERUP_TYPES[pu[3]] ?? 'repair',
    remaining: pu[4],
    golden: pu[5] === 1,
  }));

  // Caos Orbital: rachas, recompensa y agujeros negros.
  const chaos = dataB.cx ?? null;
  const streaks = new Map(chaos?.[3] ?? []);
  for (const p of players) {
    p.streak = streaks.get(p.id) ?? 0;
    p.bounty = chaos?.[2] != null && chaos[2] === p.id;
  }
  const vortices = (dataB.vx ?? []).map((v) => ({ x: v[0], y: v[1], left: v[2], owner: v[3] }));
  const mh = dataB.mh ?? null;
  const mayhem = mh ? {
    strikes: (mh.st ?? []).map((s) => ({ x: s[0], y: s[1], left: s[2], total: s[3] })),
    turrets: (mh.tu ?? []).map((u) => ({ x: u[0], y: u[1], angle: u[2], owner: u[3], left: u[4], color: state.roster.get(u[3])?.color ?? '#ffe066' })),
    pending: mh.ev ? { type: mh.ev[0], left: mh.ev[1] } : null,
  } : null;
  // Buffs visibles de cada nave (estela de color, cuchillas, ariete, inversión).
  const buffRows = new Map((dataB.bf ?? []).map((row) => [row[0], row]));
  const potatoes = new Map(chaos?.[4] ?? []);
  for (const p of players) {
    const row = buffRows.get(p.id);
    p.buffs = row ? Object.fromEntries(BUFF_KEYS.map((k, i) => [k, row[i + 1] ?? 0])) : null;
    p.potato = potatoes.get(p.id) ?? null;
  }
  const decoys = (dataB.dc ?? []).map((d) => {
    const owner = players.find((p) => p.id === d[3]);
    return { x: d[0], y: d[1], angle: d[2], owner: d[3], color: owner?.color ?? '#8ad8ff', model: owner?.model, team: owner?.team };
  });
  // Arcade 2.0: enemigos interpolados por id, disparos, minas y jefe.
  let arcade = null;
  if (dataB.ar) {
    const enA = new Map((dataA.ar?.en ?? []).map((e) => [e[0], e]));
    const enemies = dataB.ar.en.map((eB) => {
      const eA = enA.get(eB[0]) ?? eB;
      const [x, y] = lerpPos(eA[2], eA[3], eB[2], eB[3], t, world);
      return { id: eB[0], type: eB[1], x, y, angle: eB[4], hp: eB[5], shielded: !!(eB[6] & 1), telegraph: !!(eB[6] & 2), confused: !!(eB[6] & 4), down: !!(eB[6] & 8), r: eB[7], dest: Array.isArray(eB[8]) ? { x: eB[8][0], y: eB[8][1] } : null };
    });
    arcade = {
      enemies,
      shots: dataB.ar.es.map((s) => ({ x: s[0], y: s[1], orb: s[2] === 1, lance: s[2] === 2, angle: s[3] ?? 0 })),
      mines: dataB.ar.mn.map((m) => ({ x: m[0], y: m[1], armed: m[2] === 1 })),
      boss: dataB.ar.bo,
    };
    const ups = new Map(dataB.ar.up.map((u) => [u[0], u[2]]));
    for (const p of players) p.upgrades = ups.get(p.id) ?? null;
  }
  const mf = dataB.mf ?? null;
  const mapFx = mf ? {
    well: mf.well ? { x: mf.well[0], y: mf.well[1], radius: mf.well[2], core: mf.well[3] } : null,
    zone: mf.zone ? { x: mf.zone[0], y: mf.zone[1], r: mf.zone[2], stage: mf.zone[3], next: mf.zone[4] } : null,
    shift: mf.shift ?? null,
  } : null;

  // Armas recogibles del mapa (autoridad del servidor) y nubes de humo activas.
  const weaponPads = tactical.weaponPads;
  const smokes = tactical.smokes;

  const asMapA = new Map(dataA.as.map((x) => [x[0], x]));
  const asteroids = [];
  for (const aB of dataB.as) {
    const aA = asMapA.get(aB[0]);
    if (aA) {
      const [x, y] = lerpPos(aA[1], aA[2], aB[1], aB[2], t, world);
      asteroids.push({ id: aB[0], x, y, angle: aA[3] + (aB[3] - aA[3]) * t, size: aB[4], hp: aB[5], superCore: aB[6] === 1 });
    } else {
      asteroids.push({ id: aB[0], x: aB[1], y: aB[2], angle: aB[3], size: aB[4], hp: aB[5], superCore: aB[6] === 1 });
    }
  }

  const view = {
    players,
    bullets,
    asteroids,
    pickups,
    vortices,
    mayhem,
    rails: fxState.rails,
    decoys,
    mapFx,
    arcade,
    lightning: fxState.lightning,
    floaters: fxState.floaters,
    hillStatus: dataB.hs,
    hillCounts: dataB.hc,
    score: dataB.sc,
    timeLeft: dataB.tl,
    countdown: dataB.cd,
    phase: dataB.ph,
    mode: dataB.gm ?? state.mode,
    wave: dataB.wv ?? 0,
    lives: dataB.lv ?? 0,
    winner: dataB.win,
    seed: dataB.sd ?? 1,
    // Mundo, ajustes y colina del servidor: los usan render, torus y minimapa.
    world: state.world,
    settings: state.settings,
    hill: state.hill,
    // LAB CIUDADELA v0.2: mapa de la partida, armas del mapa y humo.
    battlefield: state.battlefield,
    weaponPads,
    smokes,
    // LAB TÁCTICO: perfil activo y coberturas estáticas destruibles.
    tactical: tactical.on,
    covers: tactical.covers,
    // v3 aditivo: cooldown de sala (0 = evasión sin espera). El renderer lo
    // usa para el dial; el HUD, para su barra y su texto.
    dashCooldown: tactical.dashCooldown * classOfId(state.selfId).dashCd,
  };

  // Modo TV: cada mando de esta pantalla también se predice (antes su nave
  // solo se movía cuando el servidor lo confirmaba: retraso fijo de ping +
  // colchón de dibujo, ~150-300 ms en línea).
  if (couch.tv) {
    for (const p of players) {
      const pilot = padPilots.pilotFor(p.id);
      if (pilot) predictPadPilot(pilot, p, state.lastDt ?? 1 / 60);
    }
  }

  // Predicción local de la propia nave (suavizada hacia la verdad del servidor).
  const me = players.find((p) => p.id === state.selfId);
  if (me) {
    predictSelf(me, now, input);
    if (state.pred) {
      me.x = state.pred.x;
      me.y = state.pred.y;
      me.angle = state.pred.angle;
      me.thrusting = state.predThrusting;
    }
  }
  applyNebula(view);
  state.view = view;
  return view;
}

/** Mapa Nebulosa de Francotiradores (mismo cálculo que el servidor). */
function currentSniperMap() {
  if (state.mode !== 'asteroids' || !state.world) return null;
  const key = `${state.world.w}x${state.world.h}`;
  if (state.sniperMapKey !== key) { state.sniperMapKey = key; state.sniperMap = sniperMap(state.world); }
  return state.sniperMap;
}

/**
 * Nebulosa: las naves rivales dentro de una nube no se dibujan (ni en el
 * minimapa) salvo que acaben de disparar o estén pegadas a una nave nuestra.
 * Las nuestras (propia, compañeros, mandos de esta TV) se ven como fantasma.
 */
function applyNebula(view) {
  const map = currentSniperMap();
  view.sniperMap = map;
  if (!map) return;
  const mine = [];
  for (const p of view.players) {
    if (p.alive && (p.id === state.selfId || padPilots.has(p.id))) mine.push(p);
  }
  const friendly = (p) => p.id === state.selfId || padPilots.has(p.id) || (!couch.tv && !state.spectator && p.team === state.team);
  view.players = view.players.filter((p) => {
    if (!p.alive || !inFog(p.x, p.y, map.fog, state.world)) return true;
    if (friendly(p)) { p.ghost = true; return true; }
    if (p.revealed) return true;
    return mine.some((m) => torusDistance(m.x, m.y, p.x, p.y, state.world) <= SNIPER_FOG.near);
  });
}

/** Mejoras de Arcade del propio piloto (del último snapshot). */
function myUpgrades() {
  const row = state.latest?.ar?.up?.find((u) => u[0] === state.selfId);
  return row?.[2] ?? {};
}

/**
 * ¿Saldrá de verdad una bala? El servidor no dispara si ya tienes el tope de
 * balas vivas (o el máximo de vórtices): así no suena un disparo fantasma.
 */
function canPredictShot(weapon, shot) {
  const snap = state.latest;
  if (!snap) return true;
  if (state.mode === 'asteroids') return !(snap.bs ?? []).some((b) => b[5] === state.selfId);
  if (state.mode === 'asteroids3' && (snap.bs ?? []).filter((b) => b[5] === state.selfId).length >= KNOCKOUT.maxLive) return false;
  if (weapon !== 'auto') return true;
  const live = (snap.bs ?? []).reduce((n, b) => n + (b[5] === state.selfId ? 1 : 0), 0);
  if (live >= shot.maxLive) return false;
  if (shot.kind === 'vortex' && (snap.vx?.length ?? 0) >= 6) return false;
  return true;
}

/**
 * Giro sin "regreso": el ángulo del servidor llega con retraso (ping + snapshot
 * + colchón de interpolación) y a tirones en redes móviles. Si se le persigue
 * mientras se gira, la nave gira, retrocede un poco y vuelve a girar. El giro
 * es determinista (misma física compartida), así que mientras se gira y un
 * momento después se confía en la predicción; con la nave quieta se alinea
 * suavemente. Un error enorme (reaparición) se corrige al momento.
 */
/**
 * Ángulo que tendrá el servidor cuando le llegue el input de AHORA, si la nave
 * lleva girando con `rot` constante: el del snapshot más reciente + lo girado
 * desde que se generó (reloj del servidor, sin los tirones de llegada) + el
 * viaje de ida del input (≈ ping). Con eso se puede alinear la nave también
 * MIENTRAS gira, sin tirarla hacia atrás.
 */
function leadServerAngle(id, rot, pingMs) {
  const snap = snapBuf.latest;
  const raw = snap?.data?.ps?.find((row) => row[0] === id && (row[8] & FLAG.ALIVE) !== 0);
  if (!raw || snapBuf.offset == null) return null;
  // reloj del servidor (`offset` = llegada más rápida) + bajada mínima + subida
  // media ≈ ping medio − lo que llegan tarde los snapshots (jitter).
  const transit = Math.max(0, (Number(pingMs) || 0) - (snapBuf.jitter || 0));
  const elapsed = Math.max(0, performance.now() - snapBuf.offset - snap.st) + transit;
  return raw[6] + rot * SHIP.turnSpeed * classOfId(id).turn * Math.min(0.5, elapsed / 1000);
}

function correctPredictedAngle(pred, serverMe, dt, input, ctx = state, ping = net.pingAvg || net.ping, flownRot = input?.rot, id = state.selfId) {
  const t = performance.now();
  // Giro sostenido (mismo sentido desde hace rato): se compara con el ángulo
  // del servidor ADELANTADO por la latencia y se corrige poco a poco. Antes
  // girando no se corregía nada y un error de la reaparición (en Caos se
  // reaparece en 0.8 s, casi siempre girando) duraba todo el giro.
  const rotNow = Number(flownRot) || 0;
  if (rotNow !== ctx.turnRot) {
    ctx.turnRot = rotNow;
    ctx.turnSince = t;
  }
  const steadyTurn = rotNow !== 0 && !input?.aim && input?.flight !== 'omni-aim'
    && t - (ctx.turnSince ?? t) > 250 + (Number(ping) || 0) + snapBuf.delay;
  if (steadyTurn) {
    const target = leadServerAngle(id, rotNow, ping);
    if (target != null) {
      const e = angleDelta(pred.angle, target);
      const dead = 0.1; // ~6°: por debajo es ruido de red, no se toca
      if (Math.abs(e) > dead) pred.angle += (e - Math.sign(e) * dead) * (1 - Math.exp(-2 * dt));
    }
  }
  // ¿Giro local? Por el mando (rot) o porque la nave predicha se movió este
  // cuadro (sticks que apuntan, apuntado con mira): así ningún perfil queda fuera.
  const localTurn = Math.abs(angleDelta(ctx.prevPredAngle ?? pred.angle, pred.angle));
  if ((Number(input?.rot) || 0) !== 0 || localTurn > 0.002) ctx.lastTurnAt = t;
  // ¿Sigue girando el servidor? (su ángulo llega tarde y a tirones)
  if (ctx.lastServerAngle === undefined || Math.abs(angleDelta(ctx.lastServerAngle, serverMe.angle)) > 0.003) {
    ctx.serverTurnAt = t;
  }
  ctx.lastServerAngle = serverMe.angle;
  const err = angleDelta(pred.angle, serverMe.angle);
  // Red de seguridad: solo un error que NO puede explicar la latencia (lo que
  // la nave gira durante ping + colchón + un snapshot, con margen). Antes era
  // fijo (75°) y con ~200 ms de ping saltaba hacia atrás a mitad de un giro.
  const lagS = ((Number(ping) || 0) + snapBuf.delay + 100) / 1000;
  const maxLagErr = Math.max(1.3, SHIP.turnSpeed * lagS + 0.6);
  if (Math.abs(err) > maxLagErr) {
    pred.angle = serverMe.angle;
  } else {
    // Alineación suave solo con la nave quieta en ambos lados (o tras 1.5 s
    // sin girar, por si el servidor la gira por su cuenta).
    const localIdle = t - (ctx.lastTurnAt ?? -Infinity);
    const serverIdle = t - (ctx.serverTurnAt ?? -Infinity);
    if ((localIdle > 150 && serverIdle > 120) || localIdle > 1500) {
      pred.angle += err * (1 - Math.exp(-4 * dt));
    }
  }
  ctx.prevPredAngle = pred.angle;
}

/**
 * Predicción de un mando de la pantalla TV: la misma física y las mismas
 * correcciones que la nave propia (sin sonido ni efectos de disparo). Su
 * contexto vive en el piloto (`pilot.pc`).
 */
function predictPadPilot(pilot, serverP, dt) {
  const input = pilot.intent;
  if (!input || !serverP.alive || serverP.downed) { pilot.pc = null; return; }
  if (!pilot.pc) {
    const raw = state.latest?.ps?.find((row) => row[0] === serverP.id && (row[8] & FLAG.ALIVE) !== 0);
    const src = raw ? { x: raw[2], y: raw[3], vx: raw[4], vy: raw[5], angle: raw[6] } : { ...serverP };
    const rot = Number(input.rot) || 0;
    if (raw && rot !== 0) {
      const lead = leadServerAngle(serverP.id, rot, pilot.net.pingAvg || pilot.net.ping);
      if (lead != null) src.angle = lead;
    }
    pilot.pc = {
      pred: { x: src.x, y: src.y, vx: src.vx, vy: src.vy, angle: src.angle, boostTimer: 0 },
      prevPredAngle: src.angle, boostTimer: 0, boostCd: serverP.boostCd ?? 0,
    };
  }
  const pc = pilot.pc;
  const pred = pc.pred;
  const padCls = classOfId(serverP.id);
  if (input.boost && !input.aim && pc.boostTimer <= 0 && pc.boostCd <= 0) {
    pc.boostTimer = SHIP.boostDuration;
    pc.boostCd = padCls.boostCooldown ?? SHIP.boostCooldown;
  }
  pred.boostTimer = pc.boostTimer;
  const serverSpeed = Math.hypot(serverP.vx, serverP.vy);
  pred.knockSpeed = Math.max(0, (pred.knockSpeed ?? 0) * Math.exp(-SHIP.damping * dt));
  if (pred.knockSpeed <= SHIP.maxSpeed) pred.knockSpeed = 0;
  if (state.mode === 'asteroids3' && serverSpeed > SHIP.boostMaxSpeed * 1.05 && serverSpeed > pred.knockSpeed) {
    pred.knockSpeed = serverSpeed;
    if (serverSpeed > Math.hypot(pred.vx, pred.vy) + 150) { pred.vx = serverP.vx; pred.vy = serverP.vy; }
  }
  // Mismos efectos que el servidor aplica a esa nave (controles invertidos,
  // sobremarcha y velocidades de Caos), leídos de su fila pública de buffs.
  const bfRow = (state.latest?.bf ?? []).find((b) => b[0] === serverP.id);
  const buffs = Object.fromEntries(BUFF_KEYS.map((k, i) => [k, bfRow?.[i + 1] ?? 0]));
  pred.speedBoost = ((buffs.overdrive ?? 0) > 0 ? POWERUP.overdriveFactor : 1) * mayhemSpeed(buffs);
  pred.classTurn = padCls.turn;
  pred.classSpeed = padCls.speed;
  const flown = (buffs.inverted ?? 0) > 0
    ? { ...input, rot: -(Number(input.rot) || 0), moveX: -(Number(input.moveX) || 0), moveY: -(Number(input.moveY) || 0) }
    : input;
  const thrusting = advancePrediction(pred, flown, dt, state.world);
  resolvePredictionCovers(pred);
  pc.boostTimer = Math.max(0, pc.boostTimer - dt);
  pc.boostCd = Math.max(0, pc.boostCd - dt);
  correctPrediction(pred, serverP, dt, state.world);
  const kv = 1 - Math.exp(-4 * dt);
  pred.vx += (serverP.vx - pred.vx) * kv;
  pred.vy += (serverP.vy - pred.vy) * kv;
  correctPredictedAngle(pred, serverP, dt, input, pc, pilot.net.pingAvg || pilot.net.ping, flown.rot, serverP.id);
  serverP.x = pred.x;
  serverP.y = pred.y;
  serverP.angle = pred.angle;
  serverP.thrusting = thrusting;
}

function predictSelf(serverMe, now, input = state.frameInput) {
  const dt = state.lastDt ?? 1 / 60;
  // Intención PLANA ya muestreada este frame (rot/thrust/brake/boost/aim/
  // aimAngle/moveX/moveY): `stepShip` lee campos directos, no bloques anidados.
  if (!input) input = sanitizeInputIntent({ model: state.model });

  // Derribado: ALIVE está apagado, así que no se predice vuelo ni se dispara.
  if (!serverMe.alive || serverMe.downed) {
    state.pred = null;
    state.chargeHold = 0;
    state.predFireCd = Math.max(0, state.predFireCd - dt);
    return;
  }
  if (!state.pred) {
    // Al (re)aparecer se parte del estado MÁS RECIENTE del servidor: el
    // interpolado va ~100 ms atrás y, justo en la reaparición, podía mezclar
    // el ángulo de la muerte con el de salida (mira desalineada ~60° mientras
    // se siguiera girando, porque girando no se corrige el ángulo).
    const raw = state.latest?.ps?.find((row) => row[0] === state.selfId && (row[8] & FLAG.ALIVE) !== 0);
    const src = raw ? { x: raw[2], y: raw[3], vx: raw[4], vy: raw[5], angle: raw[6] } : serverMe;
    // En línea ese dato ya tiene ping + edad del snapshot: si se sigue girando,
    // la nave real ya va más adelante (antes quedaba ~40° atrás con 100 ms de
    // ping, y girando nunca se corregía).
    const rot = ((state.buffs.inverted ?? 0) > 0 ? -1 : 1) * (Number(input?.rot) || 0);
    if (raw && rot !== 0) {
      // Mismo adelanto que la alineación en giro (reloj del servidor + ping
      // suavizado): antes usaba la hora de LLEGADA del snapshot y un ping
      // suelto, y con red a tirones la mira salía torcida 20-40°.
      const lead = leadServerAngle(state.selfId, rot, net.pingAvg || net.ping);
      if (lead != null) src.angle = lead;
    }
    state.pred = { x: src.x, y: src.y, vx: src.vx, vy: src.vy, angle: src.angle, boostTimer: 0 };
    state.prevPredAngle = src.angle;
    state.predBoostTimer = 0;
    state.predBoostCd = serverMe.boostCd ?? 0;
    state.predFireCd = 0;
  }

  const pred = state.pred;
  const myCls = classOfId(state.selfId);
  pred.boostTimer = state.predBoostTimer;

  if (input.boost && !input.aim && state.predBoostTimer <= 0 && state.predBoostCd <= 0) {
    // El servidor no da boost mientras se apunta (LT/RMB): predecirlo igual
    // que él evita la sacudida de velocidad al apuntar con Shift mantenido.
    state.predBoostTimer = SHIP.boostDuration;
    state.predBoostCd = myCls.boostCooldown ?? SHIP.boostCooldown;
    sfx.boost();
  }
  pred.boostTimer = state.predBoostTimer;
  // Predicción con el mundo del servidor y la MISMA física compartida: si se
  // apunta, el paso lleva aim/moveX/moveY igual que el servidor autoritativo.
  // Granada gravitatoria: el servidor invierte giro y lateral; la predicción
  // hace lo mismo para que la nave no dé tirones.
  const flown = (state.buffs.inverted ?? 0) > 0
    ? { ...input, rot: -(Number(input.rot) || 0), moveX: -(Number(input.moveX) || 0), moveY: -(Number(input.moveY) || 0) }
    : input;
  // Mismos multiplicadores de velocidad que el servidor (sobremarcha, turbo,
  // mini, estrella, ascensión): sin esto la nave daría tirones al acelerar.
  pred.speedBoost = ((state.buffs.overdrive ?? 0) > 0 ? POWERUP.overdriveFactor : 1) * mayhemSpeed(state.buffs);
  // Clase de nave: giro y velocidad igual que el servidor.
  pred.classTurn = myCls.turn;
  const charging = myCls.laser && state.weapon === 'auto' && !(state.chaosMix && CHAOS_MIX_MODES.includes(state.mode)) && input.fire === true;
  pred.classSpeed = myCls.speed * (charging ? myCls.laser.slow : 1);
  // Knockout: si el servidor dice que la nave va LANZADA (por encima del tope),
  // la predicción abre el mismo tope y adopta el golpe de inmediato.
  const serverSpeed = Math.hypot(serverMe.vx, serverMe.vy);
  pred.knockSpeed = Math.max(0, (pred.knockSpeed ?? 0) * Math.exp(-SHIP.damping * dt));
  if (pred.knockSpeed <= SHIP.maxSpeed) pred.knockSpeed = 0;
  if (state.mode === 'asteroids3' && serverSpeed > SHIP.boostMaxSpeed * 1.05 && serverSpeed > pred.knockSpeed) {
    pred.knockSpeed = serverSpeed;
    if (serverSpeed > Math.hypot(pred.vx, pred.vy) + 150) { pred.vx = serverMe.vx; pred.vy = serverMe.vy; }
  }
  state.predThrusting = advancePrediction(pred, flown, dt, state.world);
  if (state.predThrusting) sfx.engine(state.predBoostTimer > 0);
  sfx.setListener(pred.x, pred.y, state.world);
  resolvePredictionCovers(pred);
  state.predBoostTimer = Math.max(0, state.predBoostTimer - dt);
  state.predBoostCd = Math.max(0, state.predBoostCd - dt);

  // Corrección suave por el camino corto del toro (nunca teletransporta salvo
  // error enorme, p. ej. reaparición).
  correctPrediction(pred, serverMe, dt, state.world);
  const kv = 1 - Math.exp(-4 * dt);
  pred.vx += (serverMe.vx - pred.vx) * kv;
  pred.vy += (serverMe.vy - pred.vy) * kv;
  correctPredictedAngle(pred, serverMe, dt, input, state, net.pingAvg || net.ping, flown.rot);

  // Disparo local (solo efecto; el servidor decide el daño). Cada arma usa SU
  // cadencia del contrato: nunca se predice el sniper como automático continuo.
  state.predFireCd = Math.max(0, state.predFireCd - dt);
  // Francotiradores: todos llevan solo el rifle (cadencia propia del modo).
  const duel = state.mode === 'asteroids';
  const weapon = duel ? 'sniper' : state.tactical ? state.weapon : 'auto';
  // Mismo perfil que el servidor (buffs incluidos): el disparo suena cuando
  // y como dispara de verdad — rápido, triple, láser, rebote, etc.
  const shot = autoShotProfile(state.buffs);
  const rateUp = state.mode === 'arcade' ? 1 - 0.15 * (myUpgrades().rate ?? 0) : 1;
  const fireCd = duel ? ARSENAL.sniper.cooldown : state.mode === 'asteroids3' ? Math.max(KNOCKOUT.cooldown, shot.cooldown) : (weapon === 'plasma' ? TACTICAL.shotgun.cooldown * (state.buffs.rapid > 0 ? TACTICAL.shotgun.rapidFactor : 1)
    : weapon === 'auto' ? shot.cooldown
    : Number(weaponInfo(weapon).cadence) || BULLET.cooldown) * rateUp * (weapon === 'auto' ? myCls.fireCd : 1);
  // Clases que cargan: mantener NO es disparar en ráfaga. La Francotiradora
  // solo dispara al soltar (lo hace sonar el servidor); el Cañón suelta una
  // bala pequeña al PULSAR y la bola al soltar (también del servidor).
  const chaosMixed = state.chaosMix && CHAOS_MIX_MODES.includes(state.mode);
  const chargeKind = weapon === 'auto' && !chaosMixed && state.tactical ? (myCls.laser ? 'laser' : myCls.buster ? 'buster' : null) : null;
  const pressed = input.fire === true && !state.prevFireHeld;
  state.prevFireHeld = input.fire === true;
  // Zumbido de carga (solo la propia nave): sube de tono hasta el máximo.
  if (chargeKind && input.fire === true && state.phase === 'playing') {
    state.chargeHold = (state.chargeHold ?? 0) + dt;
    // El láser se dispara solo al máximo y vuelve a cargar tras su recarga.
    const full = chargeKind === 'laser' ? myCls.laser.max : myCls.buster.levels[1];
    if (chargeKind === 'laser' && state.chargeHold >= full) state.chargeHold = -myCls.laser.recover;
    const start = chargeKind === 'laser' ? 0 : myCls.buster.glowAfter;
    if (state.chargeHold > start) {
      const level = Math.min(1, (state.chargeHold - start) / (full - start));
      const step = level >= 1 ? 0.16 : 0.09;
      if ((state.chargeSfxAt ?? 0) + step * 1000 <= performance.now()) {
        state.chargeSfxAt = performance.now();
        sfx.charge(level, chargeKind === 'buster' ? busterLevel(state.chargeHold, myCls.buster) : 0);
      }
    }
  } else {
    state.chargeHold = 0;
  }
  const wantsShot = chargeKind === 'laser' ? false : chargeKind === 'buster' ? pressed : input.fire;
  if (wantsShot && state.predFireCd <= 0 && state.phase === 'playing' && canPredictShot(weapon, shot)) {
    state.predFireCd = fireCd;
    const kind = weapon === 'auto' ? shot.kind : weapon;
    sfx.shoot(kind, { n: weapon === 'auto' ? shot.shots : 1, rapid: shot.rapid });
    state.shotLedger.push(performance.now());
    const [muzzleX, muzzleY] = muzzlePoint(pred, state.world, SHIP.radius + 8);
    if (weapon === 'plasma') {
      particles.burst(muzzleX, muzzleY, TACTICAL.shotgun.pellets + 2,
        { color: '#ffd166', speed: 190, dir: pred.angle, spread: 0.9, life: 0.22, size: 2.2 },
      );
    } else if (weapon === 'sniper') {
      particles.burst(muzzleX, muzzleY, 6,
        { color: '#7fe9ff', speed: 260, dir: pred.angle, spread: 0.25, life: 0.24, size: 2.2 },
      );
    } else if (weapon === 'boomer') {
      particles.burst(muzzleX, muzzleY, 6,
        { color: '#ff9f43', speed: 150, dir: pred.angle, spread: 0.5, life: 0.3, size: 3 },
      );
    } else {
      particles.burst(muzzleX, muzzleY, 4,
        { color: TEAM_COLORS[state.team] ?? '#fff', speed: 120, dir: pred.angle, spread: 0.7, life: 0.2, size: 2 },
      );
    }
    const liveMine = state.view?.bullets.filter((b) => b.team === state.team).length ?? 0;
    if (liveMine >= BULLET.maxLive) shake.add(0.6);
  }
  void now;
}

/**
 * La predicción visual NUNCA atraviesa coberturas: se resuelve el contacto con
 * el mismo `coverContact` compartido que usa el servidor (círculos legacy y
 * rectángulos axis-aligned, en el toro del mundo). Solo se corrige la posición:
 * el daño de un boomer, la munición o el humo son decisiones del servidor.
 */
function resolvePredictionCovers(pred) {
  // Nebulosa: los paneles de cristal frenan la nave (igual que en el servidor).
  const map = currentSniperMap();
  if (map) pushOutOfGlass(pred, map.glass, SHIP.radius, state.world);
  const covers = state.tac?.covers ?? [];
  if (!covers.length) return;
  for (let i = 0; i < 2; i++) {
    let moved = false;
    for (const cover of covers) {
      const contact = coverContact(pred.x, pred.y, SHIP.radius, cover, state.world);
      if (!contact) continue;
      pred.x = wrap(pred.x + contact.nx * (contact.depth + 0.01), state.world.w);
      pred.y = wrap(pred.y + contact.ny * (contact.depth + 0.01), state.world.h);
      moved = true;
    }
    if (!moved) break;
  }
}

// ─────────────────────────────────────────────────────────── HUD + bucle
let hudAcc = 0;
function updateHud(dt, view) {
  hudAcc += dt;
  const snap = state.latest;
  if (!snap) return;
  const tacUiKey = `${state.tactical}|${state.mode}`;
  if (state.tacticalUiOn !== tacUiKey) {
    state.tacticalUiOn = tacUiKey;
    renderTacticalUi();
  }

  if (hudAcc > 0.05) {
    hudAcc = 0;
    const mode = snap.gm ?? state.mode;
    const arcade = mode === 'arcade';
    const koth = mode === 'koth';

    el.modeChip.textContent = modeChipText(mode);
    el.objectiveText.textContent = MODE_OBJECTIVE[mode] ?? '';
    el.mapChip.textContent = mode === 'asteroids' ? 'NEBULOSA' : battlefieldChip(state.battlefield) || battlefieldMeta(state.battlefield).label;
    // Munición y armas: la vista del servidor manda; el DOM solo se toca si
    // cambió algo (el apuntado se refresca a 30 Hz como el input).
    const hudInfo = state.selfTac;
    const ammoSig = [
      hudInfo?.ammoSniper, hudInfo?.ammoBoomer, hudInfo?.smokeAmmo,
      weaponAvailable(hudInfo, 'sniper') ? 1 : 0, weaponAvailable(hudInfo, 'boomer') ? 1 : 0,
      state.weapon, state.tactical ? 1 : 0,
    ].join('|');
    if (ammoSig !== state.ammoSig) {
      state.ammoSig = ammoSig;
      renderWeaponUi();
    }

    // Marcador según modo: colina, bajas por equipo, líder/segundo o puntos y
    // oleada compartidos. Las barras usan el objetivo real de cada columna.
    const cols = scoreColumns(mode, snap);
    el.scoreCyanLabel.textContent = cols[0].label;
    el.scoreCoralLabel.textContent = cols[1].label;
    el.scoreCyan.textContent = cols[0].value;
    el.scoreCoral.textContent = cols[1].value;
    el.barCyan.style.width = `${(cols[0].frac * 100).toFixed(1)}%`;
    el.barCoral.style.width = `${(cols[1].frac * 100).toFixed(1)}%`;

    const total = Math.max(0, snap.tl);
    const m = Math.floor(total / 60);
    const s = Math.floor(total % 60);
    el.timer.textContent = arcade ? '∞' : `${m}:${String(s).padStart(2, '0')}`;

    show(el.hillState, koth);
    show(el.waveInfo, arcade);
    if (arcade) {
      // En cooperativo la reserva común es el dato crítico; los puntos y la
      // oleada ya viven en las dos columnas del marcador.
      el.waveInfo.textContent =
        (snap.lv > 0 ? `REAPARICIONES ${snap.lv}` : 'SIN REAPARICIONES · SOBREVIVID')
        + ((snap.ar?.cb ?? 1) > 1 ? ` · COMBO ×${snap.ar.cb}` : '');
      el.waveInfo.classList.toggle('danger', snap.lv <= 3);
    } else if (koth) {
      const status = snap.hs;
      const counts = snap.hc;
      const target = hillTargetNow();
      const remaining = state.hill.remaining;
      const moving = remaining !== null && remaining !== undefined;
      const urgent = moving && remaining <= 5;
      el.hillState.className = `hill-state ${status}${urgent ? ' warning' : ''}`;
      const base =
        status === 'contested'
          ? 'COLINA DISPUTADA'
          : status === 'idle'
            ? 'COLINA LIBRE'
            : `${TEAM_LABEL[status]?.toUpperCase() ?? status} DOMINA (${counts[0]}/${counts[1]})`;
      el.hillState.textContent = `${base} · ${hillTimerText(state.hill)}${target.next ? ' → NUEVA' : ''}`;
    }
    // tdm y ffa no usan la línea de colina: su progreso va en el marcador
    // (CYAN · BAJAS / CORAL · BAJAS o LÍDER / SEGUNDO) y el objetivo arriba.
    if (koth && snap.hs === 'contested' && Math.random() < 0.25) {
      particles.burst(state.hill.x + (Math.random() - 0.5) * state.hill.r * 1.6, state.hill.y + (Math.random() - 0.5) * state.hill.r * 1.6, 1, {
        color: '#ffd166',
        speed: 60,
        life: 0.5,
        size: 2,
      });
    }

    const me = snap.ps.find((p) => p[0] === state.selfId);
    if (me) {
      const hp = me[7];
      const eliminated = (me[8] & FLAG.ELIMINATED) !== 0;
      const alive = (me[8] & FLAG.ALIVE) !== 0;
      const downed = state.tactical && state.selfDowned;
      const downedHp = state.tac.players.get(state.selfId)?.downedHp ?? hp;
      const cls = classOfId(state.selfId);
      const maxHp = cls.hp;
      const hpPct = (hp / maxHp) * 100;
      el.hpBar.style.width = `${clamp(downed ? (downedHp / TACTICAL.downed.hp) * 100 : hpPct, 0, 100)}%`;
      el.hpBar.className = downed ? 'low' : hpPct > 55 ? '' : 'low';
      // Derribado nunca se muestra como "K.O." ni con respawn prematuro.
      el.hpNum.textContent = downed ? 'DERRIBADO' : alive ? Math.max(0, Math.round(hp)) : eliminated ? 'FUERA' : 'K.O.';
      const cd = me[9];
      const boostCooldown = cls.boostCooldown ?? SHIP.boostCooldown;
      el.boostBar.style.width = `${clamp((1 - cd / boostCooldown) * 100, 0, 100)}%`;
      const boostTime = cd > 0 ? `${Math.max(0.1, cd).toFixed(1)}s` : '';
      el.boostNum.textContent = downed ? '—' : boostTime || 'LISTO';
      const touchBoostTime = $('touch-boost-time');
      const touchBoost = alive ? boostTime : '';
      if (touchBoostTime.textContent !== touchBoost) touchBoostTime.textContent = touchBoost;
      el.selfName.textContent = me[8] & FLAG.BOT ? `${playerName(me[0])} (bot)` : playerName(me[0]);
      const meta = state.roster.get(me[0]);
      const teamBased = mode === 'koth' || mode === 'tdm';
      const slotTag = meta?.slot ? `${meta.slot}P` : null;
      // En arcade somos aliados (sin rival) y en ffa cada piloto va por libre:
      // no tiene sentido rotular "cyan".
      const roleTag = mode === 'arcade' ? 'ALIADO' : (mode === 'ffa' || mode === 'chaos') ? 'PILOTO' : TEAM_LABEL[me[1]] ?? me[1];
      el.selfTeam.textContent = slotTag ? `${roleTag} · ${slotTag}` : roleTag;
      el.selfTeam.className = `tag ${teamBased ? me[1] : 'flat'}`;
      const respawn = alive || downed ? '' : eliminated ? ' · sin reapariciones' : ` · respawn ${Math.ceil(me[11])}s`;
      el.selfStats.textContent = `K ${me[12]} · D ${me[13]}${respawn}`;
      renderRespawnClass();
      el.netStats.textContent = `ping ${net.ping} ms · ${state.fps} fps${quality.level ? ` · FX ${QUALITY_NAMES[quality.level]}` : ''}`;
    }
    renderTacticalStatus(view);
    renderTacticalHint();
    renderBuffBar();
    renderRosterPanel();
  }
  void view;
}

/** Barra de buffs propios con temporizador visible. */
/**
 * Caos Orbital: chip del Pico de Energía (activo o cuenta atrás) en el HUD.
 * Fuera de Caos se oculta.
 */
function updateChaosHud(snap) {
  const chip = $('chaos-surge');
  if (!chip) return;
  const cx = snap.cx;
  // `cx` solo viaja con reglas de Caos activas (modo Caos o «+ Caos»).
  const on = Array.isArray(cx) && snap.ph === 'playing';
  show(chip, on);
  document.documentElement.classList.toggle('chaos-surging', on && cx[0] > 0);
  if (!on) return;
  const extra = [];
  if (cx[5]) extra.push('ÚLTIMO MINUTO');
  const zone = snap.mf?.zone;
  if (zone) extra.push(zone[3] === 'shrink' ? 'ZONA ENCOGIENDO' : zone[3] === 'hold' ? `Zona se abre en ${Math.ceil(zone[4])}s` : `Zona se encoge en ${Math.ceil(Math.max(0, zone[4] - 35))}s`);
  if (snap.mf?.shift != null) extra.push(`Muros cambian en ${Math.ceil(snap.mf.shift)}s`);
  const tail = extra.length ? ` · ${extra.join(' · ')}` : '';
  if (cx[0] > 0) {
    chip.textContent = `⚡ PICO DE ENERGÍA ${Math.ceil(cx[0])}s${tail}`;
    chip.classList.add('live');
  } else {
    chip.textContent = `Pico en ${Math.ceil(cx[1])}s${tail}`;
    chip.classList.remove('live');
  }
}

/** Efectos efímeros dibujados por el renderer (rayos y textos flotantes). */
const fxState = { lightning: [], floaters: [], rails: [] };
function stepFx(dt) {
  for (const [id, remaining] of muzzleFlashes) {
    const next = remaining - dt;
    if (next > 0) muzzleFlashes.set(id, next);
    else muzzleFlashes.delete(id);
  }
  if (fxState.rails.length) {
    for (const r of fxState.rails) r.t -= dt;
    fxState.rails = fxState.rails.filter((r) => r.t > 0);
  }
  if (fxState.lightning.length) {
    for (const l of fxState.lightning) l.t -= dt;
    fxState.lightning = fxState.lightning.filter((l) => l.t > 0);
  }
  if (fxState.floaters.length) {
    for (const f of fxState.floaters) f.t += dt;
    fxState.floaters = fxState.floaters.filter((f) => f.t < f.life);
  }
}

/** ¿Pasa (x,y) cerca de mi nave? (para destellos y sacudidas locales). */
function nearMe(x, y, radius) {
  const me = state.pred ?? state.latest?.ps?.find((p) => p[0] === state.selfId);
  if (!me) return false;
  const mx = Array.isArray(me) ? me[2] : me.x;
  const my = Array.isArray(me) ? me[3] : me.y;
  const w = state.world ?? { w: 1e9, h: 1e9 };
  const dx = Math.abs(mx - x), dy = Math.abs(my - y);
  return Math.hypot(Math.min(dx, w.w - dx), Math.min(dy, w.h - dy)) <= radius;
}

/** Destello de pantalla (respeta movimiento reducido: solo un tinte suave). */
function flash(color = '#ffffff', strength = 0.35) {
  const node = $('screen-flash');
  if (!node) return;
  node.style.setProperty('--flash', color);
  node.style.setProperty('--flash-a', String(strength));
  node.classList.remove('on');
  void node.offsetWidth;
  node.classList.add('on');
}

/** Arcade 2.0: barra del jefe y selector de mejoras. */
let upgradeOfferKey = '';
function updateArcadeHud(snap) {
  const ar = state.mode === 'arcade' && snap.ph === 'playing' ? snap.ar : null;
  const bar = $('boss-bar');
  if (bar) {
    const bo = ar?.bo;
    show(bar, !!bo);
    if (bo) {
      const def = BOSSES[bo[0]];
      $('boss-name').textContent = `${def?.label ?? bo[0]} · FASE ${bo[1]}`;
      const segs = $('boss-segs');
      const fracs = bo[2] ?? [];
      if (segs.childElementCount !== fracs.length) segs.innerHTML = fracs.map(() => '<i><b></b></i>').join('');
      fracs.forEach((f, i) => { segs.children[i].firstElementChild.style.width = `${Math.round(f * 100)}%`; });
      const notes = {
        colossus: 'Destruye los puntos débiles brillantes: el casco de roca es inmune.',
        mothership: bo[3] ? (bo[3][1] > 0 ? '⚠ ¡LÁSER EN CARGA!' : 'Esquiva el láser giratorio') : 'Las torretas reducen a la mitad el daño al casco.',
        twins: bo[4] > 0 ? `¡Remata el otro núcleo en ${bo[4].toFixed(1)} s o revivirá!` : 'Cuidado con el rayo que une los núcleos.',
      };
      $('boss-note').textContent = notes[bo[0]] ?? '';
    }
  }
  const picker = $('upgrade-picker');
  if (!picker) return;
  const mine = ar?.up?.find((u) => u[0] === state.selfId);
  const offer = ar?.ph === 'intermission' ? mine?.[1] : null;
  show(picker, !!offer);
  if (!offer) { upgradeOfferKey = ''; return; }
  $('up-timer').textContent = `Elige con 1 · 2 · 3 (mando: X · Y · B) — ${Math.ceil(ar.it)} s`;
  const key = offer.join(',');
  if (key === upgradeOfferKey) return;
  upgradeOfferKey = key;
  const levels = mine?.[2] ?? {};
  const cards = picker.querySelector('.up-cards');
  cards.innerHTML = '';
  offer.forEach((type, i) => {
    const u = UPGRADES[type];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'up-card';
    btn.innerHTML = `<span class="up-key">${i + 1}</span><b class="up-icon">${escapeHtml(u.icon)}</b><strong>${escapeHtml(u.label)}</strong><small>${escapeHtml(u.desc)}</small><em>Nivel ${(levels[type] ?? 0) + 1}/${u.max}</em>`;
    btn.addEventListener('click', () => pickUpgrade(i));
    cards.append(btn);
  });
}

function pickUpgrade(i) {
  if ($('upgrade-picker')?.classList.contains('hidden')) return;
  net.send({ t: 'upgrade', pick: i });
  sfx.ui();
  show($('upgrade-picker'), false);
}

// Teclas 1-3 en el selector (antes que la selección de armas).
window.addEventListener('keydown', (event) => {
  if ($('upgrade-picker')?.classList.contains('hidden') !== false) return;
  const idx = ['Digit1', 'Digit2', 'Digit3', 'Numpad1', 'Numpad2', 'Numpad3'].indexOf(event.code);
  if (idx < 0) return;
  const i = idx % 3;
  event.preventDefault();
  event.stopImmediatePropagation();
  pickUpgrade(i);
}, true);

// Mando: X, Y y B eligen la carta 1, 2 y 3 (por flanco).
let padPickHeld = [false, false, false];
function pollUpgradePad() {
  const picker = $('upgrade-picker');
  if (!picker || picker.classList.contains('hidden')) { padPickHeld = [false, false, false]; return; }
  const pads = navigator.getGamepads?.() ?? [];
  const now = [false, false, false];
  for (const pad of pads) {
    if (!pad) continue;
    [2, 3, 1].forEach((b, i) => { if (pad.buttons?.[b]?.pressed) now[i] = true; });
  }
  now.forEach((down, i) => { if (down && !padPickHeld[i]) pickUpgrade(i); });
  padPickHeld = now;
}

/** Gran rótulo central (multibajas, rachas, recompensa, Pico). */
let chaosBannerTimer = 0;
function chaosBanner(title, sub = '', kind = 'multi') {
  const node = $('chaos-banner');
  if (!node) return;
  node.querySelector('b').textContent = title;
  node.querySelector('small').textContent = sub;
  node.className = `chaos-banner ${kind}`;
  // Reinicia la animación aunque llegue otro rótulo mientras se ve el anterior.
  void node.offsetWidth;
  node.classList.add('show');
  window.clearTimeout(chaosBannerTimer);
  chaosBannerTimer = window.setTimeout(() => node.classList.remove('show'), 1900);
}

function renderBuffBar() {
  const rows = [];
  for (const type of POWERUP_TYPES) {
    const t = state.buffs[type] ?? 0;
    if (type === 'repair' || t <= 0) continue;
    const info = powerupInfo(type);
    rows.push(`<span class="buff-chip" style="--buff:${info.color}"><b>${info.icon}</b>${escapeHtml(info.short)} ${t.toFixed(1)}s</span>`);
  }
  // Solo se toca el DOM si cambia algo (los segundos van a 0.1 s, no a 60 Hz).
  const html = rows.join('');
  if (html !== state.buffHtml) {
    state.buffHtml = html;
    el.buffBar.innerHTML = html;
  }
}

// ── Calidad gráfica automática ─────────────────────────────────────────
// Si el juego baja de ~48 fps durante 2 s seguidos se quitan efectos caros
// (1: sombras difusas; 2: además mitad de partículas y sin mezcla aditiva).
// Vuelve a subir tras un rato estable a 57+, cada vez con más paciencia para
// no oscilar. localStorage 'orbit-hill-quality' = '0' | '1' | '2' la fija.
const QUALITY_NAMES = ['alta', 'media', 'baja'];
const quality = { forced: readForcedQuality(), level: 0, low: 0, high: 0, upWait: 12 };
const qualitySelect = $('graphics-quality');
const fpsSelect = $('graphics-fps');
const graphicsStyleKey = 'orbit-hill-graphics-style';
const graphicsStyleSelects = document.querySelectorAll('[data-graphics-style]');
// Reinicia los ajustes de tamaño al 100 % con la nueva escala base.
const hullSizeKey = 'orbit-hill-hull-scales-v2';
const hullSizePanels = document.querySelectorAll('[data-hull-size-panel]');
let savedHullScales;
try { savedHullScales = JSON.parse(localStorage.getItem(hullSizeKey)); } catch { /* modo privado */ }
for (const hull of Object.values(NEON_HULLS)) renderer.hullScales[hull.id] = sanitizeHullScale(savedHullScales?.[hull.id]);

const hullSizeSelects = [];
for (const panel of hullSizePanels) {
  for (const hull of Object.values(NEON_HULLS)) {
    const label = document.createElement('label');
    label.className = 'field';
    label.textContent = hull.label;
    const select = document.createElement('select');
    select.dataset.hullSize = hull.id;
    for (const ratio of HULL_SCALE_PRESETS) select.add(new Option(`${ratio * 100} %`, String(ratio)));
    select.value = String(renderer.hullScales[hull.id]);
    select.addEventListener('change', () => {
      const ratio = sanitizeHullScale(select.value);
      renderer.hullScales[hull.id] = ratio;
      for (const peer of hullSizeSelects) {
        if (peer.dataset.hullSize === hull.id) peer.value = String(ratio);
      }
      try { localStorage.setItem(hullSizeKey, JSON.stringify(renderer.hullScales)); } catch { /* modo privado */ }
    });
    hullSizeSelects.push(select);
    label.append(select);
    panel.append(label);
  }
}

function applyGraphicsStyle(value) {
  renderer.graphicsStyle = value === 'remastered' || value === 'neon' ? value : 'classic';
  for (const select of graphicsStyleSelects) select.value = renderer.graphicsStyle;
  const detailed = renderer.graphicsStyle === 'neon';
  for (const panel of hullSizePanels) panel.hidden = !detailed;
  if (detailed) renderer.neonTextures = preloadNeonSprites();
  else muzzleFlashes.clear();
}
try { applyGraphicsStyle(localStorage.getItem(graphicsStyleKey)); } catch { /* modo privado */ }
for (const select of graphicsStyleSelects) {
  select.addEventListener('change', () => {
    applyGraphicsStyle(select.value);
    try { localStorage.setItem(graphicsStyleKey, renderer.graphicsStyle); } catch { /* modo privado */ }
  });
}
let fpsLimit = 0;
try { fpsLimit = [30, 60].includes(Number(localStorage.getItem('orbit-hill-fps'))) ? Number(localStorage.getItem('orbit-hill-fps')) : 0; } catch {}
qualitySelect.value = quality.forced === null ? 'auto' : String(quality.forced);
fpsSelect.value = String(fpsLimit);
qualitySelect.addEventListener('change', () => {
  quality.forced = ['0', '1', '2'].includes(qualitySelect.value) ? Number(qualitySelect.value) : null;
  quality.low = quality.high = 0;
  try { if (quality.forced === null) localStorage.removeItem('orbit-hill-quality'); else localStorage.setItem('orbit-hill-quality', String(quality.forced)); } catch {}
  if (quality.forced !== null) applyQuality(quality.forced);
});
fpsSelect.addEventListener('change', () => {
  fpsLimit = [30, 60].includes(Number(fpsSelect.value)) ? Number(fpsSelect.value) : 0;
  quality.low = quality.high = 0;
  try { localStorage.setItem('orbit-hill-fps', String(fpsLimit)); } catch {}
});
function readForcedQuality() {
  try {
    const v = localStorage.getItem('orbit-hill-quality');
    return v === '0' || v === '1' || v === '2' ? Number(v) : null;
  } catch { return null; }
}
function applyQuality(level) {
  quality.level = level;
  renderer.setQuality(level);
  particles.density = level >= 2 ? 0.5 : 1;
}
function autoQuality(fps) {
  if (quality.forced !== null) {
    if (quality.level !== quality.forced || renderer.quality !== quality.forced) applyQuality(quality.forced);
    return;
  }
  // Pestaña oculta o fuera de partida: los fps no dicen nada del dibujo.
  if (document.visibilityState !== 'visible' || state.screen !== 'playing') {
    quality.low = 0;
    quality.high = 0;
    return;
  }
  const target = fpsLimit || 60;
  if (fps < target * 0.8) { quality.low += 1; quality.high = 0; }
  else if (fps >= target * 0.95) { quality.high += 1; quality.low = 0; }
  else { quality.low = 0; quality.high = 0; }
  if (quality.low >= 2 && quality.level < 2) {
    applyQuality(quality.level + 1);
    quality.low = 0;
    quality.upWait = Math.min(120, quality.upWait * 2);
  } else if (quality.high >= quality.upWait && quality.level > 0) {
    applyQuality(quality.level - 1);
    quality.high = 0;
  }
}

let lastFrame = performance.now();
let lastDraw = -Infinity;
function frame(now) {
  if (net.debugEnabled) debugFrames++;
  const dt = Math.min(0.05, (now - lastFrame) / 1000) || 1 / 60;
  lastFrame = now;
  state.lastDt = dt;
  if (now - state.fpsAt > 1000) {
    state.fps = state.frames;
    state.frames = 0;
    state.fpsAt = now;
    autoQuality(state.fps);
  }

  if (couch.tv) {
    // Pantalla TV: cada mando es un piloto; fuera de partida, el primer mando
    // además navega los menús (crear sala, modo, formato, iniciar, revancha).
    // En partida, Start abre/cierra los ajustes y mientras están abiertos los
    // mandos no vuelan (el primero navega el menú).
    const helpOpen = !el.help.classList.contains('hidden');
    const consumed = padPilots.poll(now, { code: state.code, live: state.screen === 'playing' && !helpOpen });
    updateController(now, { suppressConfirm: consumed, menuOnly: state.screen === 'playing' });
  } else updateController(now);
  updateTouch();
  // MUESTREO ÚNICO por frame: el mismo objeto alimenta la predicción, el
  // apuntado local y el envío (nunca se consume dos veces el mismo flanco).
  const live = state.screen === 'playing' || state.screen === 'ended';
  const input = live ? currentInput() : sanitizeInputIntent({ weapon: state.tactical ? state.weapon : 'auto', model: state.model });
  state.frameInput = input;
  if (live && !state.spectator) sendInput(now, input);

  const view = buildView(now, input) ?? state.view;
  shake.update(dt);
  const slow = (state.slowmo ?? 0) > 0;
  state.slowmo = Math.max(0, (state.slowmo ?? 0) - dt);
  document.documentElement.classList.toggle('slowmo', slow);
  particles.update(slow ? dt * 0.3 : dt);
  stepFx(slow ? dt * 0.3 : dt);
  pollUpgradePad();

  const padView = padModeActive();
  if (padView) {
    // Modo mando: el juego se ve en la pantalla grande; aquí no se dibuja nada.
    updatePadBar(dt, view);
  } else if (fpsLimit && now - lastDraw < 1000 / fpsLimit - 1) {
    // Mantener input, red y simulación de efectos al ritmo normal del navegador.
  } else if (view) {
    const drawDt = Number.isFinite(lastDraw) ? Math.min(0.1, (now - lastDraw) / 1000) : dt;
    lastDraw = now;
    state.frames += 1;
    renderer.draw(view, {
      dt: drawDt,
      particles,
      shake: shake.offset(),
      selfId: state.selfId,
      hitFeedback: state.screen === 'playing' && !state.spectator && !couch.tv ? ([{ at: lastConfirmedHitAt, color: '#ffffff', duration: 180 }, { at: lastConfirmedBlockAt, color: '#7dd3fc', duration: 220 }, { at: lastConfirmedDownAt, color: '#fb7185', duration: 350 }].filter(f => now >= f.at && now - f.at < f.duration).sort((a,b) => b.at - a.at)[0] ?? null) : null,
      // Mira guía: la nave propia y las de los gamepads de esta pantalla (TV).
      isLocal: (id) => id === state.selfId || padPilots.has(id) || (couch.tv && state.roster.get(id)?.bot === false),
      camera: { mode: cameraPrefs.mode, zoom: cameraPrefs.zoom },
      chrome: { touch: touchMode },
    });
    renderer.ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (state.screen === 'playing' && !state.spectator && !couch.tv && incomingDamage && now < incomingDamage.until) {
      const ctx = renderer.ctx;
      const w = renderer.canvas.width, h = renderer.canvas.height;
      const radius = Math.min(w, h) * 0.32;
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.rotate(incomingDamage.angle);
      ctx.globalAlpha = Math.min(1, (incomingDamage.until - now) / 250);
      ctx.strokeStyle = '#fb7185';
      ctx.lineWidth = 4 * renderer.dpr;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, radius, -0.20, 0.20);
      ctx.stroke();
      ctx.restore();
    }
  } else {
    const drawDt = Number.isFinite(lastDraw) ? Math.min(0.1, (now - lastDraw) / 1000) : dt;
    lastDraw = now;
    state.frames += 1;
    renderer.drawIdleHome(drawDt);
  }

  updateHud(dt, view);
  requestAnimationFrame(frame);
}

// ─────────────────────────────────────────────────────────── acciones UI
$('create-btn').addEventListener('click', () => {
  const name = sanitizeName(el.nameInput.value) ?? 'Piloto';
  state.name = name;
  saveName(name);
  sfx.unlock();
  clearError(el.menuError);
  const room = createRoomOptions({ arena: state.arenaChoice, hillSeconds: state.hillSecondsChoice, stocks: el.stocksCreate.value });
  const battlefield = sanitizeBattlefieldChoice(state.battlefieldChoice);
  // El mapa solo lo propone quien crea; el modelo es cosmético propio.
  // Lee el botón seleccionado como fuente final: así una selección recién
  // hecha no puede perderse si el render del menú ocurrió en el mismo frame.
  const selectedMode = el.modeButtons.querySelector('button.selected')?.dataset.mode ?? state.createMode;
  state.createMode = selectedMode;
  soloStartPending = setupPath === 'solo';
  whenConnected(() => net.send({
    t: 'create', name: couch.tv ? 'Pantalla' : name, team: state.preferredTeam, mode: selectedMode, dev: inputDevice(), ...shipClassChoice(),
    battlefield, model: state.model, ...room, ...(couch.tv ? { spectate: true } : {}),
  }));
});

$('join-btn').addEventListener('click', () => {
  const code = sanitizeRoomCode(el.codeInput.value);
  if (!code) {
    showError(el.menuError, 'Escribe un código de sala válido (4 caracteres).');
    return;
  }
  const name = sanitizeName(el.nameInput.value) ?? 'Piloto';
  state.name = name;
  saveName(name);
  sfx.unlock();
  clearError(el.menuError);
  whenConnected(() => net.send({ t: 'join', code, name, team: state.preferredTeam, model: state.model, ...shipClassChoice(), dev: inputDevice() }));
});

for (const btn of document.querySelectorAll('#team-picker .team-btn')) {
  btn.addEventListener('click', () => {
    state.preferredTeam = btn.dataset.team;
    for (const other of document.querySelectorAll('#team-picker .team-btn')) other.classList.toggle('selected', other === btn);
    sfx.ui();
  });
}
document.querySelector('#team-picker .team-btn.cyan')?.classList.add('selected');

$('switch-cyan').addEventListener('click', () => {
  net.send({ t: 'team', team: 'cyan' });
  sfx.ui();
});
$('switch-coral').addEventListener('click', () => {
  net.send({ t: 'team', team: 'coral' });
  sfx.ui();
});

$('start-btn').addEventListener('click', () => {
  net.send({ t: 'start' });
  sfx.ui();
});

$('rematch-force-btn').addEventListener('click', () => {
  net.send({ t: 'rematch', force: true });
  sfx.ui();
});
$('team-size-select').addEventListener('change', (event) => {
  net.send({ t: 'roster_size', teamSize: Number(event.target.value) });
  sfx.ui();
});
$('bots-toggle').addEventListener('change', (event) => {
  net.send({ t: 'roster_size', bots: event.target.checked });
  sfx.ui();
});
$('bot-skill-select').addEventListener('change', (event) => {
  net.send({ t: 'bot_skill', level: event.target.value });
  sfx.ui();
});
// Asistencia de puntería: preferencia de cada jugador (activada por defecto).
const assistPref = {
  get() { try { return localStorage.getItem('orbit-hill-assist') !== '0'; } catch { return true; } },
  set(on) { try { localStorage.setItem('orbit-hill-assist', on ? '1' : '0'); } catch { /* modo privado */ } },
};
$('assist-toggle').checked = assistPref.get();
$('assist-toggle').addEventListener('change', (event) => {
  assistPref.set(event.target.checked);
  net.send({ t: 'prefs', assist: event.target.checked });
  toast(event.target.checked ? 'Asistencia de puntería: ON' : 'Asistencia de puntería: OFF');
});
// Modo TV: la pantalla también puede jugar (teclado y ratón) sin dejar de ser anfitriona.
$('tv-play-name').value = state.name === 'Piloto' ? '' : state.name;
$('tv-play-btn').addEventListener('click', () => {
  const name = $('tv-play-name').value.trim();
  if (name) { state.name = name; try { localStorage.setItem('orbit-hill-name', name); } catch { /* private mode */ } }
  net.send({ t: 'tv_play', on: state.spectator, name: state.name, model: state.model });
  sfx.ui();
});
net.on('tv_role', (msg) => {
  state.spectator = msg.spectator === true;
  state.team = msg.team ?? null;
  document.documentElement.classList.toggle('tv-playing', !state.spectator);
  toast(state.spectator ? 'Esta pantalla solo mira' : `Juegas en esta pantalla: teclado y ratón · ${TEAM_LABEL[msg.team] ?? msg.team}`);
  if (state.lastRoster) applyRoster(state.lastRoster);
  updateTouchLayout();
});
$('rematch-btn').addEventListener('click', () => {
  net.send({ t: 'rematch' });
  sfx.ui();
  $('rematch-info').textContent = 'Voto enviado. La revancha empieza cuando voten todos (o el anfitrión la fuerce).';
});

function leaveRoom() {
  soloStartPending = false;
  show(el.help, false);
  show($('quit-confirm'), false);
  padPilots.closeAll();
  state.spectator = false;
  document.documentElement.classList.remove('tv-playing');
  net.close();
  state.code = null;
  state.team = null;
  state.selfId = null;
  state.host = null;
  state.reconnectCode = null;
  state.tvRoom = false;
  state.roster = new Map();
  state.latest = null;
  resetMatchState();
  setSetupStep('home', false);
  setScreen('menu');
  setTimeout(() => net.connect(), 250);
}
$('leave-btn').addEventListener('click', leaveRoom);
$('leave-btn-2').addEventListener('click', leaveRoom);

el.muteBtn.addEventListener('click', toggleMute);
el.fxVolume.addEventListener('input', () => sfx.setEffectsVolume(Number(el.fxVolume.value) / 100));
el.musicVolume.addEventListener('input', () => sfx.setMusicVolume(Number(el.musicVolume.value) / 100));
el.engineVolume?.addEventListener('input', () => sfx.setEngineLevel(Number(el.engineVolume.value) / 100));
el.soundPackBtn.addEventListener('click', openSoundPack);
$('chaos-mix-toggle')?.addEventListener('change', (event) => {
  net.send({ t: 'chaos_mix', on: event.target.checked });
  sfx.ui();
});
$('endless-toggle')?.addEventListener('change', (event) => {
  net.send({ t: 'arcade_endless', on: event.target.checked });
});
el.soundPackMenuBtn.addEventListener('click', openSoundPack);
el.soundPackClose.addEventListener('click', () => show(el.soundPack, false));
el.soundPack.addEventListener('click', (event) => { if (event.target === el.soundPack) show(el.soundPack, false); });
$('help-btn').addEventListener('click', () => show(el.help, el.help.classList.contains('hidden')));
$('help-close').addEventListener('click', () => show(el.help, false));
$('help-resume').addEventListener('click', () => { show($('quit-confirm'), false); show(el.help, false); });
$('quit-game').addEventListener('click', () => { show($('quit-confirm'), true); $('quit-confirm-no').focus(); });
$('quit-confirm-no').addEventListener('click', () => { show($('quit-confirm'), false); $('quit-game').focus(); });
$('quit-confirm-yes').addEventListener('click', leaveRoom);

// Guided setup reuses the existing room, mode and map controls.
let setupPath = 'friends';
const setupSteps = ['home', 'pilot', 'mode', 'map', 'review'];
function setSetupStep(step, focus = true) {
  el.menu.dataset.setupStep = step;
  const title = document.querySelector('.match-card > .card-title');
  title.textContent = ({ mode: 'Elige un modo', map: 'Elige un mapa', review: 'Preparar sala', join: 'Unirse a una sala' })[step] ?? 'Partida';
  $('menu-advanced').open = step === 'map';
  $('setup-progress').textContent = ({ pilot: `Tu piloto · 1 de ${setupPath === 'solo' ? 3 : 4}`, mode: `Modo · 2 de ${setupPath === 'solo' ? 3 : 4}`, map: `Mapa · 3 de ${setupPath === 'solo' ? 3 : 4}`, review: 'Preparar sala · 4 de 4', join: 'Introduce el código de la sala' })[step] ?? '';
  $('setup-next').textContent = step === 'map' && setupPath === 'solo' ? 'Jugar' : 'Continuar';
  if (focus) {
    const target = step === 'home' ? document.querySelector('[data-setup-path="solo"]')
      : step === 'pilot' ? $('hangar-prev') : step === 'mode' ? el.modeButtons.querySelector('button.selected')
      : step === 'map' ? el.mapCards.querySelector('button.selected') || el.mapCards.querySelector('button')
      : step === 'join' ? $('join-btn') : $('create-btn');
    target?.focus();
  }
}
for (const button of document.querySelectorAll('[data-setup-path]')) {
  button.addEventListener('click', () => {
    setupPath = button.dataset.setupPath;
    if (setupPath === 'solo') el.modeButtons.querySelector('[data-mode="ffa"]')?.click();
    setSetupStep('pilot');
  });
}
el.modeButtons.addEventListener('click', (event) => {
  if (event.target.closest('button[data-mode]')) $('setup-next').focus();
});
el.mapCards.addEventListener('click', (event) => {
  if (event.target.closest('button[data-map]')) $('setup-next').focus();
});
$('setup-next').addEventListener('click', () => {
  const step = el.menu.dataset.setupStep;
  if (step === 'map' && setupPath === 'solo') { $('create-btn').click(); return; }
  setSetupStep(step === 'pilot' && setupPath === 'join' ? 'join' : setupSteps[Math.min(setupSteps.indexOf(step) + 1, setupSteps.length - 1)]);
});
$('setup-back').addEventListener('click', () => {
  const step = el.menu.dataset.setupStep;
  setSetupStep(step === 'join' ? 'pilot' : setupSteps[Math.max(0, setupSteps.indexOf(step) - 1)]);
});
for (const [containerId, input] of [['pilot-keyboard', el.nameInput], ['code-keyboard', el.codeInput]]) {
  for (const character of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') {
    const key = document.createElement('button');
    key.type = 'button'; key.textContent = character; key.setAttribute('aria-label', `Añadir ${character}`);
    key.addEventListener('click', () => { if (input.value.length < input.maxLength) input.value += character; input.dispatchEvent(new Event('input', { bubbles: true })); });
    $(containerId).append(key);
  }
  const erase = document.createElement('button'); erase.type = 'button'; erase.textContent = 'Borrar';
  erase.addEventListener('click', () => { input.value = input.value.slice(0, -1); input.dispatchEvent(new Event('input', { bubbles: true })); });
  $(containerId).append(erase);
}
setSetupStep('home', false);

window.addEventListener('resize', () => { touch.clear(); renderer.resize(); });
new ResizeObserver(() => renderer.resize()).observe(el.screen);
window.visualViewport?.addEventListener('resize', () => {
  document.documentElement.style.setProperty('--view-height', `${window.visualViewport.height}px`);
  touch.clear();
});
window.addEventListener('beforeunload', () => net.close());

// ───────────────────────────────────────────────────────────── arranque
function buildControllerProfiles() {
  controllerProfileChoice = loadGamepadProfile(storage);
  controller.setProfile(controllerProfileChoice);
  const sync = () => {
    for (const button of document.querySelectorAll('[data-gamepad-profile]')) {
      const selected = button.dataset.gamepadProfile === controllerProfileChoice;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    for (const note of document.querySelectorAll('.gamepad-profile-note')) note.textContent = profileControls(controllerProfileChoice);
  };
  for (const group of document.querySelectorAll('.gamepad-profile-options')) {
    for (const profile of GAMEPAD_PROFILES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.gamepadProfile = profile.id;
      button.textContent = profile.label;
      button.addEventListener('click', () => {
        clearFlightInput();
        controllerProfileChoice = saveGamepadProfile(storage, profile.id);
        controller.setProfile(controllerProfileChoice);
        controller.suppressGameplay();
        state.pad = null;
        padStatus = '';
        sync();
      });
      group.append(button);
    }
  }
  sync();
}
buildControllerProfiles();
el.nameInput.value = state.name;
el.muteBtn.textContent = sfx.muted ? '🔇' : '🔊';
el.fxVolume.value = String(Math.round(sfx.fxVolume * 100));
el.musicVolume.value = String(Math.round(sfx.musicVolume * 100));
if (el.engineVolume) el.engineVolume.value = String(Math.round(sfx.engineLevel * 100));
sfx.loadSoundPack().catch(() => {});
buildCameraUi();
buildWorldSettings();
buildCreateOptions();
buildModelPicker();
buildWeaponUi();
particles.setWorld(state.world);
renderer.setWorld(state.world, state.hill);
applyServerConfig({}, {});
// Deslizadores de sonido del menú de ajustes: espejo de los del HUD.
for (const mirror of document.querySelectorAll('input[data-mirror]')) {
  const target = $(mirror.dataset.mirror);
  if (!target) continue;
  mirror.value = target.value;
  mirror.addEventListener('input', () => {
    target.value = mirror.value;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
  });
  target.addEventListener('input', () => { if (document.activeElement !== mirror) mirror.value = target.value; });
}
if (couch.tv) {
  $('create-btn').textContent = 'Crear sala en esta pantalla';
  setCameraMode('overview', { announce: false, persist: false });
}
if (couch.joinCode) {
  document.documentElement.classList.add('via-qr');
  $('couch-join-code').textContent = couch.joinCode;
  el.codeInput.value = couch.joinCode;
  $('couch-name').value = state.name;
  $('couch-join-btn').addEventListener('click', () => {
    el.nameInput.value = $('couch-name').value;
    clearError($('couch-error'));
    $('join-btn').click();
  });
  $('couch-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('couch-join-btn').click(); });
  $('couch-more').addEventListener('click', () => document.documentElement.classList.toggle('couch-more'));
  if (couch.invite) {
    $('couch-join-desc').textContent = 'Te invitaron a esta sala: juegas con tu propia pantalla.';
    $('couch-join-btn').textContent = 'Entrar a la sala';
  }
  // Con un nombre ya guardado se entra directo, sin tocar nada más.
  let savedName = null;
  try { savedName = localStorage.getItem('orbit-hill-name'); } catch { /* modo privado */ }
  if (savedName) $('couch-join-btn').click();
}

// ── Compartir la sala: un enlace que entra directo (hoja de compartir del
// celular, o se copia en la computadora). ──
$('respawn-open').addEventListener('click', () => { if (respawnClassEligible()) openRespawnPicker(); });
$('respawn-go').addEventListener('click', requestManualRespawn);
$('respawn-confirm').addEventListener('click', confirmRespawnPicker);
$('respawn-cancel').addEventListener('click', cancelRespawnPicker);
for (const btn of respawnClassButtons) {
  btn.addEventListener('click', () => {
    if (!respawnClassOpen()) return;
    respawnDraft = btn.dataset.class;
    respawnSpecialization = btn.dataset.specialization;
  });
}
for (const btn of document.querySelectorAll('#class-row [data-class]')) {
  btn.addEventListener('click', () => chooseShipClass(btn.dataset.class, btn.dataset.specialization));
}

$('share-btn').addEventListener('click', async () => {
  if (!state.code) return;
  sfx.ui();
  const { base, note } = await resolveJoinBase();
  if (!base) { $('share-note').textContent = note; return; }
  const url = joinUrl(base, state.code, { invite: true });
  const input = $('share-url');
  input.value = url;
  show(input, true);
  $('share-note').textContent = '';
  try {
    if (navigator.share) {
      await navigator.share({ title: 'Orbit Hill', text: `¡Únete a mi sala ${state.code} de Orbit Hill!`, url });
      return;
    }
  } catch (err) {
    if (err?.name === 'AbortError') return; // el usuario cerró la hoja de compartir
  }
  try {
    await navigator.clipboard.writeText(url);
    $('share-note').textContent = 'Enlace copiado ✓';
  } catch {
    input.focus();
    input.select();
    $('share-note').textContent = 'Cópialo y mándalo';
  }
});
setScreen('menu');
renderMenuModeUI();
net.connect();
requestAnimationFrame(frame);

// El servidor es la autoridad: si la pestaña se oculta, no mandamos basura.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) keys.clear();
});

$('cupo-cyan').textContent = 'se elige al entrar';
$('cupo-coral').textContent = 'se elige al entrar';
