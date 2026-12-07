// Orbit Hill — sonido 100% sintetizado con WebAudio (sin archivos externos).
// Todo es opcional: si el navegador bloquea el audio o el jugador silencia,
// el juego sigue funcionando igual.
//
// v0.7 · motor "pro":
//   · cadena de mezcla: bus FX → compresor → limitador, con envío a una
//     reverberación de sala generada al vuelo (cola corta, espacial);
//   · cada sonido son varias capas (transitorio + cuerpo + sub) con
//     envolventes reales, filtros que barren y pequeñas variaciones de tono
//     para que el mismo disparo no suene a ametralladora de fotocopias;
//   · sonido posicional: paneo estéreo y atenuación por distancia (toroidal)
//     respecto a tu nave, con filtro paso-bajo para lo lejano;
//   · cada cápsula y cada arma tiene su firma sonora coherente con su efecto;
//   · motor continuo (no pitidos repetidos) y control de polifonía.

const MUTE_KEY = 'orbit-hill-mute';
const FX_KEY = 'orbit-hill-fx-volume';
const MUSIC_KEY = 'orbit-hill-music-volume';
const ENGINE_KEY = 'orbit-hill-engine-volume';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const vary = (f, amt = 0.035) => f * (1 + (Math.random() * 2 - 1) * amt);
const semi = (f, n) => f * (2 ** (n / 12));

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.effects = null;
    this.music = null;
    this.muted = false;
    this.fxVolume = this.loadVolume(FX_KEY, 0.72);
    this.musicVolume = this.loadVolume(MUSIC_KEY, 0.30);
    this.engineLevel = this.loadVolume(ENGINE_KEY, 0.6, 1.5);
    this.musicTimer = null;
    this.musicMode = null;
    this.musicStep = 0;
    this.chaosIntensity = 0;
    this.lastEngine = 0;
    this.engineNodes = null;
    this.engineTimer = null;
    this.customSounds = new Map();
    this.customMusic = null;
    this.soundDb = null;
    this.listener = null;      // { x, y, w, h } de tu nave para el sonido posicional
    this.gates = new Map();    // antirrebote por tipo de sonido
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      this.muted = false;
    }
    this.budget = 0;      // limita cuantas voces nuevas creamos por ventana
    this.lastReset = 0;
  }

  /** Debe llamarse tras un gesto del usuario (click / tecla). */
  unlock() {
    try {
      this.ensure();
    } catch {
      /* el audio es opcional */
    }
  }

  ensure() {
    if (!this.ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      const ctx = new Ctor();
      this.ctx = ctx;
      // Limitador final: nada clipa aunque estallen diez cosas a la vez.
      this.limiter = ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -4;
      this.limiter.knee.value = 0;
      this.limiter.ratio.value = 20;
      this.limiter.attack.value = 0.002;
      this.limiter.release.value = 0.12;
      this.master = ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.limiter).connect(ctx.destination);
      // Bus de efectos con compresión suave ("pegamento").
      this.effects = ctx.createGain();
      this.effects.gain.value = this.fxVolume;
      this.fxComp = ctx.createDynamicsCompressor();
      this.fxComp.threshold.value = -20;
      this.fxComp.knee.value = 10;
      this.fxComp.ratio.value = 4;
      this.fxComp.attack.value = 0.004;
      this.fxComp.release.value = 0.2;
      this.fxIn = ctx.createGain();
      this.fxIn.gain.value = 1.6;
      this.fxIn.connect(this.fxComp).connect(this.effects).connect(this.master);
      // Reverberación de sala (impulso sintético estéreo, ~1.3 s).
      this.reverb = ctx.createConvolver();
      this.reverb.buffer = this.makeImpulse(1.3, 2.8);
      this.reverbIn = ctx.createGain();
      this.reverbIn.gain.value = 1;
      const reverbTone = ctx.createBiquadFilter();
      reverbTone.type = 'lowpass';
      reverbTone.frequency.value = 5200;
      this.reverbIn.connect(reverbTone).connect(this.reverb).connect(this.effects);
      // Música: su propio bus, con un filtro que redondea la síntesis.
      this.music = ctx.createGain();
      this.music.gain.value = this.musicVolume;
      this.musicIn = ctx.createBiquadFilter();
      this.musicIn.type = 'lowpass';
      this.musicIn.frequency.value = 4200;
      this.musicIn.connect(this.music).connect(this.master);
      this.noiseBuf = this.makeNoise(2);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  makeNoise(seconds) {
    const ctx = this.ctx;
    const frames = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  makeImpulse(seconds, decay) {
    const ctx = this.ctx;
    const frames = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, frames, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < frames; i++) {
        const t = i / frames;
        // Primeras reflexiones dispersas + cola exponencial.
        const early = i < ctx.sampleRate * 0.05 && Math.random() < 0.02 ? 0.6 : 0;
        data[i] = ((Math.random() * 2 - 1) * (1 - t) ** decay) + early * (Math.random() - 0.5);
      }
    }
    return buffer;
  }

  loadVolume(key, fallback, max = 1) {
    try {
      // getItem devuelve null la primera vez y Number(null) === 0: sin esta
      // guarda el juego arrancaba con FX y música a volumen cero.
      const raw = localStorage.getItem(key);
      if (raw === null || raw.trim() === '') return fallback;
      const value = Number(raw);
      return Number.isFinite(value) ? Math.max(0, Math.min(max, value)) : fallback;
    } catch { return fallback; }
  }

  setEffectsVolume(value) {
    this.fxVolume = Math.max(0, Math.min(1, Number(value) || 0));
    try { localStorage.setItem(FX_KEY, String(this.fxVolume)); } catch { /* private mode */ }
    if (this.effects) this.effects.gain.setTargetAtTime(this.fxVolume, this.ctx.currentTime, 0.02);
  }

  setMusicVolume(value) {
    this.musicVolume = Math.max(0, Math.min(1, Number(value) || 0));
    try { localStorage.setItem(MUSIC_KEY, String(this.musicVolume)); } catch { /* private mode */ }
    if (this.music) this.music.gain.setTargetAtTime(this.musicVolume, this.ctx.currentTime, 0.02);
    this.syncCustomMusicVolume();
  }

  setMuted(value) {
    const wasMuted = this.muted;
    this.muted = !!value;
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      /* modo privado */
    }
    if (this.muted) this.silenceEngine();
    this.syncCustomMusicVolume();
    // Si se silenció antes de empezar, la pista propia nunca llegó a crearse:
    // al reactivar el sonido se arranca la correcta en lugar de la sintetizada.
    if (wasMuted && !this.muted && this.musicMode && !this.customMusic && this.customSounds.has('music')) this.restartMusic();
    return this.muted;
  }

  toggle() {
    return this.setMuted(!this.muted);
  }

  /** Sound packs stay in this browser only; nothing is uploaded to the game server. */
  async openSoundDb() {
    if (this.soundDb) return this.soundDb;
    if (!window.indexedDB) return null;
    this.soundDb = await new Promise((resolve) => {
      const request = indexedDB.open('orbit-hill-sound-pack', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('sounds', { keyPath: 'key' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
    return this.soundDb;
  }

  async loadSoundPack() {
    const db = await this.openSoundDb();
    if (!db) return [];
    const rows = await new Promise((resolve) => {
      const request = db.transaction('sounds').objectStore('sounds').getAll();
      request.onsuccess = () => resolve(request.result ?? []);
      request.onerror = () => resolve([]);
    });
    // Solo se instalan los que faltan: reinstalar revocaría la URL de la
    // música personalizada que puede estar sonando en ese momento.
    for (const row of rows) if (!this.customSounds.has(row.key)) this.installCustomSound(row.key, row.blob, row.name);
    return this.soundPackList();
  }

  installCustomSound(key, blob, name = 'Custom audio') {
    const previous = this.customSounds.get(key);
    if (previous?.url) URL.revokeObjectURL(previous.url);
    this.customSounds.set(key, { blob, name, url: URL.createObjectURL(blob) });
  }

  soundPackList() { return [...this.customSounds.entries()].map(([key, value]) => ({ key, name: value.name })); }

  async setCustomSound(key, file) {
    const audioExt = /\.(wav|mp3|ogg|oga|m4a|aac|flac|webm)$/i.test(file?.name ?? '');
    if (!file || !(file.type.startsWith('audio/') || (!file.type && audioExt))) throw new Error('Elige un archivo de audio (WAV, MP3 u OGG).');
    if (file.size > 8 * 1024 * 1024) throw new Error('El archivo supera los 8 MB.');
    this.installCustomSound(key, file, file.name);
    const db = await this.openSoundDb();
    if (db) db.transaction('sounds', 'readwrite').objectStore('sounds').put({ key, blob: file, name: file.name });
    if (key === 'music') this.restartMusic();
    return { key, name: file.name };
  }

  async removeCustomSound(key) {
    const previous = this.customSounds.get(key);
    if (previous?.url) URL.revokeObjectURL(previous.url);
    this.customSounds.delete(key);
    const db = await this.openSoundDb();
    if (db) db.transaction('sounds', 'readwrite').objectStore('sounds').delete(key);
    // Quitar la música propia vuelve a la banda sintetizada (no al silencio).
    if (key === 'music') this.restartMusic();
  }

  /** Reinicia la música del modo en curso (p. ej. al cambiar la pista propia). */
  restartMusic() {
    const mode = this.musicMode;
    if (!mode) return;
    this.stopMusic();
    this.startMusic(mode);
  }

  previewCustomSound(key) { return this.playCustom(key, 0.85); }

  playCustom(keys, gain = 1, at = null) {
    if (this.muted) return false;
    const key = Array.isArray(keys) ? keys.find((item) => this.customSounds.has(item)) : keys;
    const item = this.customSounds.get(key);
    if (!item) return false;
    // Mismo presupuesto que la síntesis: con 8 naves disparando no se crean
    // decenas de <audio> por segundo. Devuelve true igualmente para no
    // superponer el sonido sintetizado.
    if (key !== 'menu' && !this.spend()) return true;
    const audio = new Audio(item.url);
    audio.volume = Math.max(0, Math.min(1, this.fxVolume * gain * this.spatial(at).gain));
    audio.play().catch(() => {});
    return true;
  }

  playCustomMusic() {
    const item = this.customSounds.get('music');
    if (!item || this.muted) return false;
    this.customMusic = new Audio(item.url);
    this.customMusic.loop = true;
    this.syncCustomMusicVolume();
    this.customMusic.play().catch(() => {});
    return true;
  }

  syncCustomMusicVolume() {
    if (this.customMusic) this.customMusic.volume = this.muted ? 0 : this.musicVolume;
  }

  // ───────────────────────────────────────────────────── núcleo de síntesis

  /** Control de presupuesto: evita saturar cuando hay 8 naves disparando. */
  spend(cost = 1) {
    const now = performance.now();
    if (now - this.lastReset > 200) {
      this.lastReset = now;
      this.budget = 0;
    }
    if (this.budget + cost > 22) return false;
    this.budget += cost;
    return true;
  }

  /** Antirrebote por clave: no repetir el mismo sonido antes de `ms`. */
  gate(key, ms) {
    const now = performance.now();
    if (now - (this.gates.get(key) ?? -1e9) < ms) return false;
    this.gates.set(key, now);
    return true;
  }

  /** Posición de escucha (tu nave o la cámara) y tamaño del mundo toroidal. */
  setListener(x, y, world) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) { this.listener = null; return; }
    this.listener = { x, y, w: world?.w ?? 0, h: world?.h ?? 0 };
  }

  /** Paneo y ganancia de un punto del mundo respecto al oyente. */
  spatial(at) {
    if (!at || !this.listener || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return { pan: 0, gain: 1, dist: 0 };
    const L = this.listener;
    let dx = at.x - L.x;
    let dy = at.y - L.y;
    if (L.w > 0) dx -= Math.round(dx / L.w) * L.w;
    if (L.h > 0) dy -= Math.round(dy / L.h) * L.h;
    const dist = Math.hypot(dx, dy);
    return { pan: clamp(dx / 700, -0.8, 0.8), gain: 1 / (1 + (dist / 820) ** 2), dist };
  }

  /**
   * Crea la "voz" de un sonido: entrada → (paso-bajo por distancia) → paneo →
   * bus FX + envío a reverb. Devuelve null si no debe sonar.
   *   at      posición en el mundo (null = centrado, a tu lado)
   *   gain    volumen de la voz
   *   send    cantidad de reverb (0..1)
   *   cost    peso para el presupuesto de polifonía (prio>0 lo salta)
   *   music   enruta al bus de música
   */
  voice({ at = null, gain = 1, send = 0.12, cost = 1, prio = 0, music = false } = {}) {
    if (this.muted) return null;
    const ctx = this.ensure();
    if (!ctx) return null;
    const sp = this.spatial(at);
    if (sp.gain < 0.04 && !prio) return null;
    if (!prio && !music && !this.spend(cost)) return null;
    const t = ctx.currentTime + 0.005;
    const input = ctx.createGain();
    input.gain.value = gain * sp.gain;
    let node = input;
    if (sp.dist > 380) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = clamp(14000 * sp.gain ** 1.3, 900, 14000);
      node.connect(lp);
      node = lp;
    }
    if (ctx.createStereoPanner && sp.pan) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = sp.pan;
      node.connect(pan);
      node = pan;
    }
    node.connect(music ? this.musicIn : this.fxIn);
    // Lo lejano suena más "a sala": más reverb proporcional.
    const wet = clamp(send + (1 - sp.gain) * 0.25, 0, 0.9);
    if (wet > 0.01) {
      const s = ctx.createGain();
      s.gain.value = wet;
      node.connect(s).connect(this.reverbIn);
    }
    // Se libera la voz cuando acaban sus capas (el GC recoge los nodos).
    return { ctx, out: input, t };
  }

  /** Envolvente: ataque lineal + caída exponencial. */
  env(param, t, attack, peak, dur, hold = 0) {
    param.setValueAtTime(0.0001, t);
    param.linearRampToValueAtTime(peak, t + attack);
    if (hold > 0) param.setValueAtTime(peak, t + attack + hold);
    param.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + hold + 0.005, dur));
  }

  /**
   * Capa de oscilador. Opciones:
   *   type, f (Hz), to (Hz final), dur, gain, delay, attack, hold,
   *   detune (cents), filter {type, f, to, q}, vib {rate, depth}
   */
  osc(v, o) {
    if (!v) return;
    const { ctx } = v;
    const t = v.t + (o.delay ?? 0);
    const dur = o.dur ?? 0.12;
    const osc = ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(Math.max(20, o.f), t);
    if (o.to && o.to !== o.f) {
      if (o.linear) osc.frequency.linearRampToValueAtTime(Math.max(20, o.to), t + (o.glide ?? dur));
      else osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t + (o.glide ?? dur));
    }
    if (o.detune) osc.detune.value = o.detune;
    if (o.vib) {
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = o.vib.rate;
      depth.gain.value = o.vib.depth;
      lfo.connect(depth).connect(osc.frequency);
      lfo.start(t);
      lfo.stop(t + dur + 0.05);
    }
    let node = osc;
    if (o.filter) node = this.filterNode(node, t, dur, o.filter);
    const g = ctx.createGain();
    this.env(g.gain, t, o.attack ?? 0.004, o.gain ?? 0.1, dur, o.hold ?? 0);
    node.connect(g).connect(v.out);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  /** Capa de ruido filtrado (transitorios, explosiones, soplidos). */
  noise(v, o) {
    if (!v) return;
    const { ctx } = v;
    const t = v.t + (o.delay ?? 0);
    const dur = o.dur ?? 0.2;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const offset = Math.random() * Math.max(0, this.noiseBuf.duration - dur - 0.1);
    const node = this.filterNode(src, t, dur, o.filter ?? { type: 'lowpass', f: 2000 });
    const g = ctx.createGain();
    this.env(g.gain, t, o.attack ?? 0.002, o.gain ?? 0.1, dur, o.hold ?? 0);
    node.connect(g).connect(v.out);
    src.start(t, offset, dur + 0.05);
  }

  filterNode(input, t, dur, f) {
    const filter = this.ctx.createBiquadFilter();
    filter.type = f.type ?? 'lowpass';
    filter.frequency.setValueAtTime(f.f, t);
    if (f.to && f.to !== f.f) filter.frequency.exponentialRampToValueAtTime(Math.max(30, f.to), t + (f.glide ?? dur));
    filter.Q.value = f.q ?? 0.8;
    input.connect(filter);
    return filter;
  }

  /** Secuencia de notas (arpegios, jingles). */
  notes(v, freqs, { step = 0.06, dur = 0.16, gain = 0.06, type = 'triangle', delay = 0, filter = null, detune = 0 } = {}) {
    freqs.forEach((f, i) => {
      if (!f) return;
      this.osc(v, { type, f, dur, gain, delay: delay + i * step, filter, attack: 0.005 });
      if (detune) this.osc(v, { type, f, dur, gain: gain * 0.6, delay: delay + i * step, detune, filter, attack: 0.005 });
    });
  }

  /** Clic metálico inarmónico (rebotes, escudos, mecánica). */
  ping(v, f, { dur = 0.18, gain = 0.05, delay = 0 } = {}) {
    for (const [ratio, g] of [[1, 1], [1.507, 0.55], [2.41, 0.35], [3.17, 0.2]]) {
      this.osc(v, { type: 'sine', f: f * ratio, dur: dur * (1.1 - ratio * 0.12), gain: gain * g, delay, attack: 0.001 });
    }
  }

  // Compatibilidad con código antiguo (música y extensiones).
  tone({ type = 'square', from = 440, to = null, dur = 0.12, gain = 0.16, delay = 0, bus = 'effects', budget = true }) {
    const v = this.voice({ gain: 1, send: bus === 'music' ? 0.18 : 0.08, music: bus === 'music', prio: budget ? 0 : 1 });
    this.osc(v, { type, f: from, to, dur, gain, delay, attack: 0.008 });
  }

  // ───────────────────────────────────────────────────────────── música

  /** Minimal synthesized score: no audio files, starts only after user input. */
  startMusic(mode = 'koth') {
    if (this.musicMode === mode && this.musicTimer) return;
    this.stopMusic();
    this.musicMode = mode;
    this.musicStep = 0;
    if (this.playCustomMusic()) return;
    this.musicPulse();
    const tempo = mode === 'chaos' ? (this.final ? 165 : 220) : mode === 'arcade' ? 240 : 310;
    this.musicTimer = window.setInterval(() => this.musicPulse(), tempo);
  }

  /** Último minuto de Caos: la música acelera (también la pista propia). */
  setFinal(on) {
    if (this.final === !!on) return;
    this.final = !!on;
    if (this.customMusic) this.customMusic.playbackRate = this.final ? 1.12 : 1;
    else if (this.musicTimer) this.restartMusic();
  }

  stopMusic() {
    this.final = false;
    if (this.musicTimer) window.clearInterval(this.musicTimer);
    this.musicTimer = null;
    this.musicMode = null;
    if (this.customMusic) { this.customMusic.pause(); this.customMusic.currentTime = 0; this.customMusic = null; }
    this.silenceEngine();
  }

  setChaosIntensity(value) { this.chaosIntensity = Math.max(0, Math.min(1, value || 0)); }

  musicPulse() {
    if (!this.musicMode || this.muted) return;
    const chaos = this.musicMode === 'chaos';
    const arcade = this.musicMode === 'arcade';
    const root = chaos ? 82.41 : arcade ? 87.31 : 73.42;
    const pattern = chaos ? [0, 7, 10, 7, 3, 10, 7, 12] : arcade ? [0, 0, 7, 3, 0, 10, 7, 5] : [0, 5, 7, 5, 0, 3, 7, 5];
    const step = this.musicStep;
    const note = semi(root, pattern[step % pattern.length]);
    const v = this.voice({ music: true, send: 0.22, prio: 1 });
    if (!v) return;
    // Bajo: dos sierras desafinadas con filtro que se abre con la intensidad.
    const open = 700 + this.chaosIntensity * 1400 + (this.final ? 600 : 0);
    this.osc(v, { type: 'sawtooth', f: note, dur: 0.26, gain: 0.06, attack: 0.006, filter: { type: 'lowpass', f: open, to: open * 0.4, q: 4 } });
    this.osc(v, { type: 'sawtooth', f: note, dur: 0.26, gain: 0.05, detune: 9, attack: 0.006, filter: { type: 'lowpass', f: open, to: open * 0.4, q: 4 } });
    this.osc(v, { type: 'sine', f: note / 2, dur: 0.24, gain: 0.08 });
    // Percusión: bombo en tiempos fuertes, hi-hat en los débiles.
    if (step % 4 === 0) {
      this.osc(v, { type: 'sine', f: 120, to: 42, dur: 0.18, gain: 0.16, glide: 0.08, attack: 0.002 });
    }
    if ((chaos || arcade) && step % 2 === 1) this.noise(v, { dur: 0.04, gain: 0.03, filter: { type: 'highpass', f: 7000 } });
    if (step % 8 === 4) this.noise(v, { dur: 0.12, gain: 0.05, filter: { type: 'bandpass', f: 1800, q: 0.9 } });
    const bright = (chaos || arcade) && (step % 2 === 0 || this.chaosIntensity > 0.55);
    if (bright) this.osc(v, { type: 'triangle', f: note * 4, dur: 0.1, gain: 0.02 + this.chaosIntensity * 0.02, delay: 0.03 });
    this.musicStep += 1;
  }

  // ───────────────────────────────────────────────────────────── disparos

  /**
   * Disparo propio o ajeno. `kind` es el proyectil real (auto, heavy, laser,
   * homing, nova, ricochet, chain, vortex, gravity, mine, plasma, sniper,
   * boomer); `n` cuántas balas salieron (triple, andanada); `rapid` aligera
   * el sonido con disparo rápido; `at` posiciona disparos ajenos.
   */
  /**
   * Zumbido de carga (Francotiradora / Cañón): un pulso corto que sube de tono
   * con la carga; al máximo, un "pin" doble que avisa que ya está lista.
   * `stage` (Cañón): 0 sin bola, 1 bola mediana, 2 bola grande.
   */
  charge(level = 0, stage = 0) {
    const v = this.voice({ gain: 0.6, send: 0.05, prio: 0 });
    if (!v) return;
    const f = 260 + level * 900 + stage * 60;
    this.osc(v, { type: 'triangle', f, to: f * 1.04, dur: 0.07, gain: 0.018 + level * 0.016 });
    if (level >= 1) this.osc(v, { type: 'sine', f: f * 2, dur: 0.05, gain: 0.014, delay: 0.05 });
  }

  shoot(kind = 'auto', { n = 1, rapid = false, at = null, remote = false } = {}) {
    const custom = remote ? 0.5 : 1;
    if (this.playCustom([`shoot-${kind}`, 'shoot'], custom, at)) return;
    if (remote && !this.gate(`rshot-${kind}`, 45)) return;
    // Lanzallamas: 20 llamas/s → un "rugido" continuo, no 20 disparos.
    if (kind === 'flame' && !this.gate(remote ? 'rflame' : 'flame', 85)) return;
    const level = remote ? 0.5 : 1;
    const v = this.voice({ at, gain: level, send: 0.06, prio: remote ? 0 : 1 });
    if (!v) return;
    switch (kind) {
      case 'flame':
        this.noise(v, { dur: 0.16, gain: 0.11, attack: 0.02, filter: { type: 'bandpass', f: vary(700, 0.2), q: 0.8 } });
        this.noise(v, { dur: 0.12, gain: 0.05, filter: { type: 'lowpass', f: 300 } });
        for (let i = 0; i < 2; i++) this.noise(v, { dur: 0.012, gain: 0.05, delay: Math.random() * 0.1, filter: { type: 'highpass', f: 3000 } });
        break;
      case 'nuke':
        // Lanzamiento pesado: golpe de sub + siseo de cohete ascendente.
        this.osc(v, { type: 'sine', f: 90, to: 38, dur: 0.35, gain: 0.2 });
        this.noise(v, { dur: 0.6, gain: 0.09, attack: 0.03, filter: { type: 'bandpass', f: 500, to: 2200, q: 1.5 } });
        this.osc(v, { type: 'sawtooth', f: 140, to: 260, dur: 0.5, gain: 0.03, filter: { type: 'lowpass', f: 900 } });
        break;
      case 'cluster':
        this.osc(v, { type: 'sine', f: 180, to: 60, dur: 0.18, gain: 0.15 });
        this.noise(v, { dur: 0.1, gain: 0.08, filter: { type: 'bandpass', f: 900, q: 2 } });
        this.osc(v, { type: 'square', f: 600, to: 300, dur: 0.05, gain: 0.025, delay: 0.03, filter: { type: 'lowpass', f: 2000 } });
        break;
      case 'rail': {
        // Carga instantánea + chasquido supersónico con cola metálica.
        const s = this.voice({ at, gain: level, send: 0.35, prio: remote ? 0 : 1 });
        this.osc(s, { type: 'sawtooth', f: 3800, to: 600, dur: 0.18, gain: 0.06, filter: { type: 'bandpass', f: 4000, to: 1200, q: 4 } });
        this.noise(s, { dur: 0.04, gain: 0.16, filter: { type: 'highpass', f: 2000 } });
        this.osc(s, { type: 'sine', f: 70, to: 35, dur: 0.25, gain: 0.15 });
        this.ping(s, 1100, { dur: 0.35, gain: 0.03, delay: 0.02 });
        break;
      }
      case 'ki':
        this.osc(v, { type: 'sine', f: vary(1400), to: 700, dur: 0.07, gain: 0.05 });
        this.osc(v, { type: 'triangle', f: vary(700), to: 350, dur: 0.08, gain: 0.04 });
        this.noise(v, { dur: 0.04, gain: 0.03, filter: { type: 'bandpass', f: 5000, q: 2 } });
        break;
      case 'heavy':
        this.osc(v, { type: 'sawtooth', f: vary(560), to: 120, dur: 0.11, gain: 0.08, filter: { type: 'lowpass', f: 2600, to: 500, q: 3 } });
        this.osc(v, { type: 'sine', f: vary(130), to: 44, dur: 0.14, gain: 0.16 });
        this.noise(v, { dur: 0.07, gain: 0.09, filter: { type: 'lowpass', f: 2200, to: 300 } });
        break;
      case 'laser':
        this.osc(v, { type: 'sawtooth', f: vary(2800), to: 1250, dur: 0.075, gain: 0.05, filter: { type: 'bandpass', f: 3600, to: 1400, q: 7 } });
        this.osc(v, { type: 'sine', f: vary(5200), to: 2400, dur: 0.05, gain: 0.025 });
        this.osc(v, { type: 'sine', f: 240, to: 160, dur: 0.05, gain: 0.04 });
        break;
      case 'homing':
        this.osc(v, { type: 'triangle', f: vary(380), to: 980, dur: 0.15, gain: 0.07, vib: { rate: 26, depth: 40 } });
        this.osc(v, { type: 'sine', f: 1760, dur: 0.05, gain: 0.03, delay: 0.07 });
        this.noise(v, { dur: 0.12, gain: 0.03, filter: { type: 'bandpass', f: 1200, to: 3000, q: 2 } });
        break;
      case 'nova':
        this.osc(v, { type: 'sine', f: 170, to: 42, dur: 0.4, gain: 0.18 });
        this.osc(v, { type: 'triangle', f: vary(330), to: 990, dur: 0.22, gain: 0.05, filter: { type: 'lowpass', f: 3000 } });
        this.noise(v, { dur: 0.28, gain: 0.05, filter: { type: 'lowpass', f: 1000, to: 150 } });
        break;
      case 'ricochet':
        this.osc(v, { type: 'square', f: vary(1300), to: 520, dur: 0.06, gain: 0.04, filter: { type: 'lowpass', f: 4200 } });
        this.ping(v, vary(1650), { dur: 0.16, gain: 0.035, delay: 0.01 });
        break;
      case 'chain':
        this.osc(v, { type: 'square', f: vary(1500), to: 700, dur: 0.08, gain: 0.035, filter: { type: 'bandpass', f: 2600, q: 3 } });
        for (let i = 0; i < 4; i++) this.noise(v, { dur: 0.018, gain: 0.07, delay: i * 0.017 + Math.random() * 0.01, filter: { type: 'bandpass', f: vary(3800, 0.2), q: 5 } });
        break;
      case 'vortex':
        this.osc(v, { type: 'sine', f: 320, to: 55, dur: 0.45, gain: 0.13 });
        this.noise(v, { dur: 0.42, gain: 0.08, attack: 0.04, filter: { type: 'bandpass', f: 2000, to: 220, q: 3 } });
        break;
      case 'gravity':
        this.osc(v, { type: 'sine', f: 240, to: 70, dur: 0.32, gain: 0.13, vib: { rate: 13, depth: 35 } });
        this.osc(v, { type: 'triangle', f: 120, to: 60, dur: 0.3, gain: 0.05 });
        break;
      case 'mine':
        this.osc(v, { type: 'sine', f: 160, to: 60, dur: 0.1, gain: 0.12 });
        this.noise(v, { dur: 0.025, gain: 0.07, filter: { type: 'bandpass', f: 2600, q: 8 } });
        this.osc(v, { type: 'square', f: 1250, dur: 0.045, gain: 0.025, delay: 0.06, filter: { type: 'lowpass', f: 3000 } });
        break;
      case 'plasma':
        this.noise(v, { dur: 0.2, gain: 0.17, filter: { type: 'lowpass', f: 2800, to: 180 } });
        this.osc(v, { type: 'sine', f: 150, to: 46, dur: 0.2, gain: 0.16 });
        this.osc(v, { type: 'sawtooth', f: vary(320), to: 90, dur: 0.1, gain: 0.04, filter: { type: 'lowpass', f: 1800 } });
        break;
      case 'buster1':
      case 'buster2': {
        // Bola de energía: "¡fum!" grave con brillo; la de nivel 2 más grande.
        const big = kind === 'buster2';
        const s = this.voice({ at, gain: level, send: 0.25, prio: remote ? 0 : 1 });
        this.osc(s, { type: 'square', f: big ? 520 : 760, to: big ? 90 : 160, dur: big ? 0.32 : 0.2, gain: big ? 0.07 : 0.05, filter: { type: 'lowpass', f: 2600, to: 500 } });
        this.osc(s, { type: 'sine', f: big ? 130 : 180, to: 45, dur: big ? 0.35 : 0.22, gain: big ? 0.2 : 0.14 });
        this.noise(s, { dur: big ? 0.22 : 0.12, gain: big ? 0.1 : 0.06, filter: { type: 'bandpass', f: 1400, to: 300, q: 1.2 } });
        if (big) this.ping(s, 1320, { dur: 0.3, gain: 0.025, delay: 0.02 });
        break;
      }
      case 'sniper': {
        const s = this.voice({ at, gain: level, send: 0.4, prio: remote ? 0 : 1 });
        this.noise(s, { dur: 0.035, gain: 0.16, filter: { type: 'highpass', f: 2500 } });
        this.osc(s, { type: 'sawtooth', f: vary(2200), to: 140, dur: 0.14, gain: 0.06, filter: { type: 'lowpass', f: 5000, to: 800 } });
        this.osc(s, { type: 'sine', f: 95, to: 38, dur: 0.22, gain: 0.14 });
        break;
      }
      case 'boomer':
        this.osc(v, { type: 'sine', f: 220, to: 72, dur: 0.18, gain: 0.15 });
        this.noise(v, { dur: 0.12, gain: 0.07, filter: { type: 'bandpass', f: 650, q: 2 } });
        this.osc(v, { type: 'triangle', f: 440, to: 300, dur: 0.06, gain: 0.03, delay: 0.02 });
        break;
      default: {
        // Cañón base: "pew" con transitorio, cuerpo y sub. Rápido = más
        // ligero y agudo; triple/andanada = capas desafinadas (coro).
        const pitch = rapid ? 1.18 : 1;
        const len = rapid ? 0.8 : 1;
        const layers = Math.min(3, Math.max(1, n));
        for (let i = 0; i < layers; i++) {
          const det = layers > 1 ? (i - (layers - 1) / 2) * 22 : 0;
          this.osc(v, { type: 'square', f: vary(1000 * pitch), to: 250 * pitch, dur: 0.075 * len, gain: 0.055 / Math.sqrt(layers), detune: det, delay: i * 0.007,
            filter: { type: 'lowpass', f: 5200, to: 1500, q: 1.5 } });
        }
        this.osc(v, { type: 'sine', f: 200 * pitch, to: 80, dur: 0.06 * len, gain: 0.07 });
        this.noise(v, { dur: 0.018, gain: 0.05, filter: { type: 'highpass', f: 3500 } });
        if (n >= 5) this.noise(v, { dur: 0.08, gain: 0.05, delay: 0.02, filter: { type: 'bandpass', f: 1400, q: 1.2 } });
      }
    }
  }

  /** Disparo de otro jugador (posicional, más bajo). */
  enemyShoot(kind = 'auto', at = null, n = 1) { this.shoot(kind, { at, remote: true, n }); }

  // ───────────────────────────────────────────────────────────── cápsulas

  /**
   * Recoger una cápsula: cada tipo suena a lo que hace. `gold` añade brillo;
   * `at` + `remote` para cápsulas que recoge otro piloto.
   */
  pickup(kind = 'repair', { gold = false, at = null, remote = false } = {}) {
    if (!remote && this.playCustom([`pickup-${kind}`, 'pickup'])) return;
    if (remote && !this.gate('rpickup', 90)) return;
    const v = this.voice({ at, gain: remote ? 0.45 : 1, send: 0.22, prio: remote ? 0 : 1, cost: 2 });
    if (!v) return;
    const C5 = 523.25;
    switch (kind) {
      case 'repair':
        this.notes(v, [C5, semi(C5, 4), semi(C5, 7), semi(C5, 12)], { type: 'sine', step: 0.055, dur: 0.24, gain: 0.07, detune: 7 });
        this.noise(v, { dur: 0.35, gain: 0.015, attack: 0.08, filter: { type: 'highpass', f: 6000 } });
        break;
      case 'shield':
      case 'teamshield':
        this.osc(v, { type: 'sawtooth', f: 165, to: 330, dur: 0.32, gain: 0.05, filter: { type: 'lowpass', f: 300, to: 3200, q: 8 } });
        this.ping(v, 1320, { dur: 0.45, gain: 0.04, delay: 0.14 });
        if (kind === 'teamshield') this.notes(v, [C5, semi(C5, 7), semi(C5, 12)], { type: 'triangle', step: 0, dur: 0.6, gain: 0.035, delay: 0.18 });
        break;
      case 'rapid':
        this.notes(v, [880, 988, 1109, 1245, 1397], { type: 'square', step: 0.034, dur: 0.045, gain: 0.032, filter: { type: 'lowpass', f: 4200 } });
        break;
      case 'spread':
        this.notes(v, [C5, semi(C5, 4), semi(C5, 7)], { type: 'sawtooth', step: 0, dur: 0.16, gain: 0.03, filter: { type: 'lowpass', f: 2600 } });
        this.notes(v, [semi(C5, 12), semi(C5, 16), semi(C5, 19)], { type: 'triangle', step: 0, dur: 0.14, gain: 0.03, delay: 0.08 });
        break;
      case 'laser':
        this.osc(v, { type: 'sawtooth', f: 400, to: 3200, dur: 0.2, gain: 0.05, filter: { type: 'bandpass', f: 800, to: 4000, q: 6 } });
        this.osc(v, { type: 'sine', f: 3200, dur: 0.08, gain: 0.03, delay: 0.19 });
        break;
      case 'heavy':
        this.osc(v, { type: 'sine', f: 95, to: 55, dur: 0.32, gain: 0.16 });
        this.osc(v, { type: 'sawtooth', f: 110, to: 330, dur: 0.26, gain: 0.05, filter: { type: 'lowpass', f: 900, q: 3 } });
        this.noise(v, { dur: 0.06, gain: 0.08, filter: { type: 'bandpass', f: 1800, q: 4 } });
        break;
      case 'homing':
        this.osc(v, { type: 'sine', f: 1400, dur: 0.18, gain: 0.05 });
        this.osc(v, { type: 'sine', f: 1868, dur: 0.22, gain: 0.05, delay: 0.16 });
        break;
      case 'mine':
        this.noise(v, { dur: 0.03, gain: 0.08, filter: { type: 'bandpass', f: 2500, q: 10 } });
        this.noise(v, { dur: 0.03, gain: 0.08, delay: 0.08, filter: { type: 'bandpass', f: 1900, q: 10 } });
        this.osc(v, { type: 'square', f: 600, dur: 0.06, gain: 0.03, delay: 0.14, filter: { type: 'lowpass', f: 2000 } });
        break;
      case 'barrage':
        for (let i = 0; i < 6; i++) this.noise(v, { dur: 0.03, gain: 0.05, delay: i * 0.03, filter: { type: 'bandpass', f: 1200 + i * 220, q: 3 } });
        this.osc(v, { type: 'triangle', f: 300, to: 900, dur: 0.22, gain: 0.05 });
        break;
      case 'nova':
        this.osc(v, { type: 'sine', f: 60, to: 130, dur: 0.55, gain: 0.14, attack: 0.25 });
        this.notes(v, [semi(C5, 12), semi(C5, 16), semi(C5, 19)], { type: 'sine', step: 0.06, dur: 0.3, gain: 0.035, delay: 0.2 });
        break;
      case 'overdrive':
        this.osc(v, { type: 'sawtooth', f: 80, to: 320, dur: 0.42, gain: 0.06, filter: { type: 'lowpass', f: 300, to: 2600, q: 5 } });
        this.osc(v, { type: 'sawtooth', f: 81, to: 324, dur: 0.42, gain: 0.05, detune: 12, filter: { type: 'lowpass', f: 300, to: 2600, q: 5 } });
        break;
      case 'magnet':
        this.osc(v, { type: 'sine', f: 200, to: 440, dur: 0.38, gain: 0.08, vib: { rate: 9, depth: 25 } });
        this.osc(v, { type: 'triangle', f: 400, to: 880, dur: 0.38, gain: 0.03 });
        break;
      case 'leech':
        this.osc(v, { type: 'triangle', f: 880, to: 440, dur: 0.34, gain: 0.05 });
        this.osc(v, { type: 'triangle', f: 831, to: 415, dur: 0.34, gain: 0.04 });
        this.osc(v, { type: 'sine', f: 110, to: 90, dur: 0.34, gain: 0.06 });
        break;
      case 'blink':
        this.osc(v, { type: 'sine', f: 600, to: 2400, dur: 0.18, gain: 0.06 });
        this.osc(v, { type: 'sine', f: 900, to: 3600, dur: 0.16, gain: 0.03, delay: 0.03 });
        break;
      case 'jam':
        this.osc(v, { type: 'square', f: 240, to: 110, dur: 0.4, gain: 0.05, vib: { rate: 31, depth: 70 }, filter: { type: 'lowpass', f: 1800 } });
        for (let i = 0; i < 3; i++) this.noise(v, { dur: 0.04, gain: 0.05, delay: 0.06 + i * 0.09, filter: { type: 'bandpass', f: 900, q: 4 } });
        break;
      case 'volatile':
        for (let i = 0; i < 3; i++) this.osc(v, { type: 'square', f: 1500, dur: 0.025, gain: 0.03, delay: i * 0.12, filter: { type: 'lowpass', f: 4000 } });
        this.osc(v, { type: 'sine', f: 58, dur: 0.5, gain: 0.1, attack: 0.1 });
        break;
      case 'ricochet':
        this.ping(v, 1650, { dur: 0.22, gain: 0.04 });
        this.ping(v, 2210, { dur: 0.2, gain: 0.035, delay: 0.06 });
        this.ping(v, 2960, { dur: 0.18, gain: 0.03, delay: 0.12 });
        break;
      case 'vortex':
        this.osc(v, { type: 'sine', f: 900, to: 120, dur: 0.5, gain: 0.08 });
        this.noise(v, { dur: 0.5, gain: 0.07, attack: 0.1, filter: { type: 'bandpass', f: 2200, to: 300, q: 3 } });
        break;
      case 'chain':
        this.osc(v, { type: 'square', f: 1200, to: 1800, dur: 0.12, gain: 0.03, filter: { type: 'bandpass', f: 2400, q: 3 } });
        for (let i = 0; i < 5; i++) this.noise(v, { dur: 0.02, gain: 0.07, delay: i * 0.03 + Math.random() * 0.015, filter: { type: 'bandpass', f: vary(3500, 0.25), q: 5 } });
        break;
      case 'blades':
        this.noise(v, { dur: 0.22, gain: 0.07, filter: { type: 'bandpass', f: 1500, to: 7000, q: 8 } });
        this.ping(v, 2637, { dur: 0.35, gain: 0.03, delay: 0.12 });
        break;
      case 'ram':
        this.noise(v, { dur: 0.14, gain: 0.1, filter: { type: 'lowpass', f: 900 } });
        this.ping(v, 420, { dur: 0.2, gain: 0.05 });
        this.osc(v, { type: 'sawtooth', f: 90, to: 260, dur: 0.32, gain: 0.05, delay: 0.08, filter: { type: 'lowpass', f: 1200, q: 3 } });
        break;
      case 'decoy':
        this.osc(v, { type: 'sine', f: 520, to: 260, dur: 0.09, gain: 0.07 });
        this.osc(v, { type: 'sine', f: 520, to: 260, dur: 0.09, gain: 0.035, delay: 0.12 });
        this.osc(v, { type: 'sine', f: 520, to: 260, dur: 0.09, gain: 0.018, delay: 0.24 });
        break;
      case 'gravity':
        this.osc(v, { type: 'sine', f: 150, to: 70, dur: 0.45, gain: 0.12, vib: { rate: 7, depth: 30 } });
        this.osc(v, { type: 'sawtooth', f: 75, dur: 0.45, gain: 0.03, filter: { type: 'lowpass', f: 400, q: 6 } });
        break;
      case 'potato':
        this.noise(v, { dur: 0.6, gain: 0.04, attack: 0.05, filter: { type: 'highpass', f: 4000 } });
        this.osc(v, { type: 'square', f: 1000, dur: 0.03, gain: 0.03, filter: { type: 'lowpass', f: 3000 } });
        this.osc(v, { type: 'square', f: 800, dur: 0.03, gain: 0.03, delay: 0.25, filter: { type: 'lowpass', f: 3000 } });
        break;
      case 'revive':
        this.notes(v, [784, 988, 1175, 1568], { type: 'sine', step: 0.07, dur: 0.45, gain: 0.05, detune: 6 });
        this.noise(v, { dur: 0.5, gain: 0.015, attack: 0.15, filter: { type: 'highpass', f: 7000 } });
        break;
      case 'life':
        this.notes(v, [784, 1046, 1318, 1568], { type: 'square', step: 0.07, dur: 0.1, gain: 0.03, filter: { type: 'lowpass', f: 3500 } });
        this.osc(v, { type: 'triangle', f: 2093, dur: 0.35, gain: 0.04, delay: 0.3 });
        break;
      case 'mini':
        // Se encoge: chirrido que baja de tamaño (sube de tono).
        this.osc(v, { type: 'sine', f: 600, to: 2400, dur: 0.25, gain: 0.06 });
        this.notes(v, [1568, 2093, 2637], { type: 'square', step: 0.04, dur: 0.05, gain: 0.02, delay: 0.2, filter: { type: 'lowpass', f: 5000 } });
        break;
      case 'giant':
        // Crece: zumbido grave que se infla.
        this.osc(v, { type: 'sawtooth', f: 220, to: 55, dur: 0.6, gain: 0.07, filter: { type: 'lowpass', f: 1600, to: 300, q: 3 } });
        this.osc(v, { type: 'sine', f: 110, to: 36, dur: 0.7, gain: 0.18 });
        this.noise(v, { dur: 0.5, gain: 0.05, attack: 0.1, filter: { type: 'lowpass', f: 400 } });
        break;
      case 'turbo':
        this.osc(v, { type: 'sawtooth', f: 100, to: 900, dur: 0.35, gain: 0.05, filter: { type: 'lowpass', f: 600, to: 5000, q: 4 } });
        this.noise(v, { dur: 0.35, gain: 0.07, filter: { type: 'bandpass', f: 600, to: 5000, q: 1.5 } });
        break;
      case 'star':
        // Fanfarria brillante de invencibilidad.
        this.notes(v, [784, 988, 1175, 1568, 1175, 1568, 2093], { type: 'square', step: 0.055, dur: 0.07, gain: 0.03, filter: { type: 'lowpass', f: 5000 } });
        this.notes(v, [392, 523, 659], { type: 'triangle', step: 0, dur: 0.45, gain: 0.05 });
        break;
      case 'ascend':
        // El sonido grande va en `ascend()` (evento propio con aura).
        this.osc(v, { type: 'sine', f: 220, to: 880, dur: 0.4, gain: 0.05 });
        break;
      case 'regen':
        this.notes(v, [523, 784, 659, 1046], { type: 'sine', step: 0.08, dur: 0.3, gain: 0.05, detune: 6 });
        break;
      case 'nuke':
        // Alarma nuclear: dos pitidos graves + clic de armado.
        this.osc(v, { type: 'square', f: 440, dur: 0.12, gain: 0.04, filter: { type: 'lowpass', f: 1800 } });
        this.osc(v, { type: 'square', f: 330, dur: 0.12, gain: 0.04, delay: 0.16, filter: { type: 'lowpass', f: 1800 } });
        this.noise(v, { dur: 0.03, gain: 0.08, delay: 0.32, filter: { type: 'bandpass', f: 2500, q: 8 } });
        this.osc(v, { type: 'sine', f: 60, dur: 0.5, gain: 0.12, delay: 0.32 });
        break;
      case 'cluster':
        for (let i = 0; i < 5; i++) this.osc(v, { type: 'sine', f: 300 + i * 120, to: 200 + i * 80, dur: 0.06, gain: 0.05, delay: i * 0.05 });
        break;
      case 'rail':
        // Carga del condensador: tono que sube y se estabiliza con zumbido.
        this.osc(v, { type: 'sawtooth', f: 200, to: 2800, dur: 0.4, gain: 0.04, filter: { type: 'bandpass', f: 400, to: 4000, q: 5 } });
        this.osc(v, { type: 'sine', f: 2800, dur: 0.2, gain: 0.025, delay: 0.38, vib: { rate: 40, depth: 30 } });
        break;
      case 'flame':
        this.noise(v, { dur: 0.5, gain: 0.1, attack: 0.15, filter: { type: 'bandpass', f: 500, to: 1400, q: 0.8 } });
        this.noise(v, { dur: 0.05, gain: 0.06, filter: { type: 'highpass', f: 3500 } });
        break;
      case 'orbital':
        // Radio militar: bip-bip + barrido descendente de satélite.
        this.osc(v, { type: 'sine', f: 1800, dur: 0.05, gain: 0.04 });
        this.osc(v, { type: 'sine', f: 1800, dur: 0.05, gain: 0.04, delay: 0.1 });
        this.osc(v, { type: 'sawtooth', f: 3000, to: 400, dur: 0.6, gain: 0.03, delay: 0.2, filter: { type: 'lowpass', f: 3000 } });
        break;
      case 'turret':
        this.noise(v, { dur: 0.03, gain: 0.08, filter: { type: 'bandpass', f: 2000, q: 8 } });
        this.osc(v, { type: 'square', f: 300, to: 600, dur: 0.15, gain: 0.03, delay: 0.05, filter: { type: 'lowpass', f: 1500 } });
        this.noise(v, { dur: 0.03, gain: 0.08, delay: 0.22, filter: { type: 'bandpass', f: 2400, q: 8 } });
        break;
      case 'swap':
        this.osc(v, { type: 'sine', f: 400, to: 1600, dur: 0.18, gain: 0.05 });
        this.osc(v, { type: 'sine', f: 1600, to: 400, dur: 0.18, gain: 0.05, delay: 0.18 });
        break;
      case 'snare':
        this.osc(v, { type: 'sawtooth', f: 400, to: 60, dur: 0.5, gain: 0.05, filter: { type: 'lowpass', f: 1500, to: 200 } });
        this.ping(v, 300, { dur: 0.3, gain: 0.04 });
        break;
      default:
        this.notes(v, [660, 990], { type: 'sine', step: 0.06, dur: 0.16, gain: 0.06 });
    }
    if (gold) this.notes(v, [2093, 2637, 3136, 4186], { type: 'sine', step: 0.04, dur: 0.26, gain: 0.022, delay: 0.1 });
  }

  /** Un efecto propio se acaba: firma descendente (el escudo "se rompe"). */
  powerDown(kind) {
    if (!this.gate('powerdown', 120)) return;
    const v = this.voice({ gain: 0.8, send: 0.15, prio: 1 });
    if (!v) return;
    if (kind === 'shield') {
      this.osc(v, { type: 'sawtooth', f: 1300, to: 260, dur: 0.22, gain: 0.04, filter: { type: 'lowpass', f: 3000, to: 400, q: 4 } });
      this.noise(v, { dur: 0.18, gain: 0.05, filter: { type: 'highpass', f: 3000, to: 900 } });
      return;
    }
    this.osc(v, { type: 'triangle', f: 660, dur: 0.09, gain: 0.04 });
    this.osc(v, { type: 'triangle', f: 440, to: 400, dur: 0.16, gain: 0.04, delay: 0.08 });
  }

  /** Últimos segundos de un efecto propio: tic suave. */
  powerWarn() {
    if (!this.gate('powerwarn', 900)) return;
    const v = this.voice({ gain: 0.6, send: 0.05, prio: 1 });
    this.osc(v, { type: 'sine', f: 1760, dur: 0.05, gain: 0.03 });
  }

  // ───────────────────────────────────────────────────────── combate y mundo

  blink(at = null) {
    if (this.playCustom('blink', 1, at)) return;
    const v = this.voice({ at, send: 0.3, prio: at ? 0 : 1 });
    this.osc(v, { type: 'sine', f: 280, to: 1680, dur: 0.16, gain: 0.08 });
    this.noise(v, { dur: 0.16, gain: 0.05, filter: { type: 'bandpass', f: 600, to: 5000, q: 3 } });
    this.osc(v, { type: 'sine', f: 2400, to: 2000, dur: 0.12, gain: 0.025, delay: 0.14 });
  }

  /** Motor continuo: se llama cada frame con empuje; se apaga solo al soltar. */
  engine(boosting = false) {
    if (this.muted || this.engineLevel <= 0) return;
    if (this.customSounds.has('engine')) {
      const now = performance.now();
      if (now - this.lastEngine < 145) return;
      this.lastEngine = now;
      this.playCustom('engine', 0.45);
      return;
    }
    const ctx = this.ensure();
    if (!ctx) return;
    if (!this.engineNodes) {
      // Propulsor suave: sobre todo "aire" filtrado + un sub-tono muy bajo.
      // Nada de sierras zumbonas: debe acompañar, no taladrar.
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const air = ctx.createBufferSource();
      air.buffer = this.noiseBuf;
      air.loop = true;
      const airF = ctx.createBiquadFilter();
      airF.type = 'lowpass';
      airF.frequency.value = 520;
      airF.Q.value = 0.4;
      const airShelf = ctx.createBiquadFilter();
      airShelf.type = 'highpass';
      airShelf.frequency.value = 90;
      const airG = ctx.createGain();
      airG.gain.value = 0.9;
      const a = ctx.createOscillator();
      a.type = 'sine';
      a.frequency.value = 48;
      const b = ctx.createOscillator();
      b.type = 'triangle';
      b.frequency.value = 96.6;
      const toneG = ctx.createGain();
      toneG.gain.value = 0.35;
      const bG = ctx.createGain();
      bG.gain.value = 0.12;
      air.connect(airShelf).connect(airF).connect(airG).connect(gain);
      a.connect(toneG).connect(gain);
      b.connect(bG).connect(gain);
      gain.connect(this.fxIn);
      a.start();
      b.start();
      air.start();
      this.engineNodes = { gain, lp: airF, a, b, air };
      this.engineTimer = window.setInterval(() => {
        if (performance.now() - this.lastEngine > 110) this.silenceEngine(false);
      }, 60);
    }
    this.lastEngine = performance.now();
    const t = ctx.currentTime;
    const n = this.engineNodes;
    const level = this.engineLevel;
    n.gain.gain.setTargetAtTime((boosting ? 0.03 : 0.017) * level, t, 0.12);
    n.lp.frequency.setTargetAtTime(boosting ? 1300 : 520, t, 0.15);
    n.a.frequency.setTargetAtTime(boosting ? 60 : 48, t, 0.2);
    n.b.frequency.setTargetAtTime(boosting ? 121 : 96.6, t, 0.2);
  }

  /** Volumen propio del motor (0..1.5), guardado en este navegador. */
  setEngineLevel(value) {
    this.engineLevel = clamp(Number(value) || 0, 0, 1.5);
    try { localStorage.setItem(ENGINE_KEY, String(this.engineLevel)); } catch { /* private mode */ }
    if (this.engineLevel === 0) this.silenceEngine(false);
  }

  silenceEngine(destroy = true) {
    const n = this.engineNodes;
    if (!n || !this.ctx) return;
    n.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06);
    if (destroy) {
      window.clearInterval(this.engineTimer);
      this.engineTimer = null;
      const nodes = n;
      this.engineNodes = null;
      window.setTimeout(() => { try { nodes.a.stop(); nodes.b.stop(); nodes.air.stop(); nodes.gain.disconnect(); } catch { /* ya parado */ } }, 600);
    }
  }

  smoke(at = null) {
    const v = this.voice({ at, send: 0.2 });
    this.noise(v, { dur: 0.6, gain: 0.07, attack: 0.05, filter: { type: 'lowpass', f: 3200, to: 500 } });
    this.osc(v, { type: 'sine', f: 140, to: 70, dur: 0.12, gain: 0.06 });
  }

  bounce(at = null) {
    if (!this.gate('bounce', 50)) return;
    const v = this.voice({ at, send: 0.1 });
    this.osc(v, { type: 'triangle', f: vary(180), to: 380, dur: 0.08, gain: 0.06 });
    this.osc(v, { type: 'sine', f: 90, to: 60, dur: 0.08, gain: 0.07 });
  }

  /** Explosión de área (lanzador, vórtice, bomba). */
  blast(at = null, size = 1) {
    if (this.playCustom('explosion', 1, at)) return;
    this.explosion(at, 0.75 * size);
  }

  /** Explosión en capas: chasquido + cuerpo + sub + cola. */
  explosion(at = null, size = 1, prio = 0) {
    const v = this.voice({ at, send: 0.3, cost: 2, prio });
    if (!v) return;
    const s = clamp(size, 0.3, 2);
    this.noise(v, { dur: 0.04, gain: 0.14 * s, filter: { type: 'highpass', f: 2000 } });
    this.noise(v, { dur: 0.45 + s * 0.25, gain: 0.26 * Math.sqrt(s), filter: { type: 'lowpass', f: 2400, to: 90 } });
    this.osc(v, { type: 'sine', f: vary(130 - s * 25), to: 32, dur: 0.45 + s * 0.2, gain: 0.24 * Math.sqrt(s) });
    this.osc(v, { type: 'triangle', f: 70, to: 40, dur: 0.3, gain: 0.08, delay: 0.02 });
    for (let i = 0; i < 3; i++) this.noise(v, { dur: 0.05, gain: 0.04 * s, delay: 0.08 + i * 0.07 + Math.random() * 0.04, filter: { type: 'bandpass', f: vary(1400, 0.3), q: 2 } });
  }

  hit(at = null, self = !at) {
    if (this.playCustom('hit', self ? 1 : 0.5, at)) return;
    if (!this.gate(self ? 'hit-self' : 'hit', self ? 40 : 30)) return;
    const v = this.voice({ at, send: 0.08, prio: self ? 1 : 0 });
    if (!v) return;
    if (self) {
      // Golpe en TU casco: crujido grave y metálico, imposible de no notar.
      this.noise(v, { dur: 0.12, gain: 0.13, filter: { type: 'lowpass', f: 3200, to: 400 } });
      this.osc(v, { type: 'square', f: vary(240), to: 90, dur: 0.1, gain: 0.05, filter: { type: 'lowpass', f: 1500 } });
      this.osc(v, { type: 'sine', f: 95, to: 50, dur: 0.12, gain: 0.12 });
      this.ping(v, vary(680), { dur: 0.12, gain: 0.025 });
    } else {
      this.osc(v, { type: 'sine', f: vary(1300), to: 600, dur: 0.05, gain: 0.05 });
      this.noise(v, { dur: 0.03, gain: 0.05, filter: { type: 'bandpass', f: 2400, q: 2 } });
    }
  }

  /** Impacto bloqueado por escudo: tañido de energía. */
  shield(at = null) {
    if (this.playCustom('shield', 1, at)) return;
    if (!this.gate('shieldhit', 50)) return;
    const v = this.voice({ at, send: 0.2 });
    this.ping(v, vary(1500), { dur: 0.2, gain: 0.04 });
    this.osc(v, { type: 'sine', f: 1200, to: 1700, dur: 0.1, gain: 0.03 });
    this.noise(v, { dur: 0.03, gain: 0.04, filter: { type: 'highpass', f: 4000 } });
  }

  rock(scale = 0, at = null) {
    const v = this.voice({ at, send: 0.2, cost: 2 });
    if (!v) return;
    const s = 1 + scale * 0.45;
    this.noise(v, { dur: 0.04, gain: 0.08, filter: { type: 'highpass', f: 1800 } });
    this.noise(v, { dur: 0.26 + scale * 0.14, gain: 0.16 * s, filter: { type: 'lowpass', f: 1500 - scale * 300, to: 120 } });
    this.osc(v, { type: 'sine', f: vary(110 - scale * 20), to: 40, dur: 0.25 + scale * 0.1, gain: 0.12 * s });
    for (let i = 0; i < 2 + scale; i++) this.noise(v, { dur: 0.04, gain: 0.04, delay: 0.05 + i * 0.05 + Math.random() * 0.03, filter: { type: 'bandpass', f: vary(900, 0.3), q: 3 } });
  }

  boom(scale = 1, at = null) { this.explosion(at, scale); }

  death(at = null, self = !at) {
    if (this.playCustom('death', self ? 1 : 0.6, at)) return;
    this.explosion(at, self ? 1.6 : 1.2, self ? 1 : 0);
    const v = this.voice({ at, send: 0.35, prio: self ? 1 : 0 });
    this.osc(v, { type: 'sawtooth', f: 520, to: 50, dur: 0.6, gain: 0.07, filter: { type: 'lowpass', f: 2600, to: 300, q: 2 } });
    if (self) this.osc(v, { type: 'sine', f: 60, to: 30, dur: 0.9, gain: 0.16, delay: 0.05 });
  }

  boost(at = null) {
    if (this.playCustom('boost', 1, at)) return;
    const v = this.voice({ at, send: 0.15, prio: at ? 0 : 1 });
    this.noise(v, { dur: 0.32, gain: 0.1, attack: 0.03, filter: { type: 'bandpass', f: 400, to: 2600, q: 1.6 } });
    this.osc(v, { type: 'sawtooth', f: 120, to: 480, dur: 0.26, gain: 0.04, filter: { type: 'lowpass', f: 600, to: 2400, q: 3 } });
  }

  dash(at = null) {
    if (!this.gate('dash', 60)) return;
    const v = this.voice({ at, send: 0.1 });
    this.noise(v, { dur: 0.14, gain: 0.07, filter: { type: 'bandpass', f: 1200, to: 3800, q: 1.4 } });
  }

  respawn(at = null) {
    const v = this.voice({ at, send: 0.3, prio: at ? 0 : 1 });
    this.osc(v, { type: 'sine', f: 220, to: 880, dur: 0.35, gain: 0.06, attack: 0.08 });
    this.notes(v, [1318, 1760], { type: 'sine', step: 0.08, dur: 0.25, gain: 0.025, delay: 0.25 });
  }

  capture() {
    if (!this.gate('capture', 400)) return;
    const v = this.voice({ send: 0.2, prio: 1 });
    this.notes(v, [659, 988], { type: 'triangle', step: 0.08, dur: 0.18, gain: 0.07, detune: 6 });
  }

  hillMove() {
    const v = this.voice({ send: 0.3, prio: 1 });
    this.noise(v, { dur: 0.4, gain: 0.06, attack: 0.08, filter: { type: 'bandpass', f: 500, to: 2500, q: 2 } });
    this.notes(v, [784, 1175], { type: 'triangle', step: 0.12, dur: 0.25, gain: 0.05, delay: 0.25 });
  }

  /** Cuenta atrás / salida. */
  tick(go = true) {
    const v = this.voice({ send: 0.2, prio: 1 });
    this.osc(v, { type: 'sine', f: go ? 1318 : 880, dur: go ? 0.35 : 0.14, gain: 0.08 });
    this.osc(v, { type: 'square', f: go ? 1318 : 880, dur: go ? 0.2 : 0.08, gain: 0.015, filter: { type: 'lowpass', f: 3000 } });
  }

  win() {
    if (this.playCustom('win')) return;
    const v = this.voice({ send: 0.4, prio: 1, cost: 3 });
    this.notes(v, [523, 659, 784], { type: 'triangle', step: 0.12, dur: 0.22, gain: 0.08, detune: 7 });
    for (const f of [523, 659, 784, 1046]) {
      this.osc(v, { type: 'sawtooth', f, dur: 0.95, gain: 0.025, delay: 0.38, attack: 0.03, filter: { type: 'lowpass', f: 2600, to: 1200 } });
      this.osc(v, { type: 'triangle', f, dur: 0.95, gain: 0.04, delay: 0.38, attack: 0.02 });
    }
    this.osc(v, { type: 'sine', f: 130.8, dur: 1, gain: 0.1, delay: 0.38 });
  }

  lose() {
    if (this.playCustom('lose')) return;
    const v = this.voice({ send: 0.45, prio: 1, cost: 3 });
    this.notes(v, [440, 392, 349], { type: 'triangle', step: 0.2, dur: 0.3, gain: 0.07 });
    for (const f of [262, 311, 392]) this.osc(v, { type: 'triangle', f, dur: 1.1, gain: 0.04, delay: 0.6, attack: 0.05 });
    this.osc(v, { type: 'sine', f: 65.4, dur: 1.1, gain: 0.1, delay: 0.6 });
  }

  vortexOpen(at = null) {
    const v = this.voice({ at, send: 0.4, cost: 2 });
    this.osc(v, { type: 'sine', f: 320, to: 55, dur: 0.6, gain: 0.12 });
    this.noise(v, { dur: 0.6, gain: 0.08, attack: 0.12, filter: { type: 'bandpass', f: 2400, to: 160, q: 4 } });
    this.osc(v, { type: 'sawtooth', f: 55, dur: 0.6, gain: 0.03, vib: { rate: 6, depth: 6 }, filter: { type: 'lowpass', f: 300 } });
  }

  gravityBurst(at = null) {
    const v = this.voice({ at, send: 0.35, cost: 2 });
    this.osc(v, { type: 'sine', f: 180, to: 45, dur: 0.5, gain: 0.15, vib: { rate: 9, depth: 20 } });
    this.noise(v, { dur: 0.3, gain: 0.06, filter: { type: 'lowpass', f: 900, to: 120 } });
  }

  zap(at = null) {
    if (!this.gate('zap', 40)) return;
    const v = this.voice({ at, send: 0.15 });
    this.osc(v, { type: 'sawtooth', f: vary(2400), to: 600, dur: 0.1, gain: 0.05, filter: { type: 'bandpass', f: 3000, q: 2 } });
    for (let i = 0; i < 4; i++) this.noise(v, { dur: 0.02, gain: 0.07, delay: i * 0.02 + Math.random() * 0.01, filter: { type: 'bandpass', f: vary(4000, 0.25), q: 4 } });
  }

  ram(at = null) {
    if (!this.gate('ram', 60)) return;
    const v = this.voice({ at, send: 0.15 });
    this.noise(v, { dur: 0.1, gain: 0.12, filter: { type: 'lowpass', f: 1200 } });
    this.ping(v, vary(380), { dur: 0.18, gain: 0.05 });
    this.osc(v, { type: 'sine', f: 90, to: 50, dur: 0.12, gain: 0.12 });
  }

  pop(at = null) {
    const v = this.voice({ at, send: 0.15 });
    this.osc(v, { type: 'sine', f: 700, to: 200, dur: 0.08, gain: 0.07 });
    this.noise(v, { dur: 0.05, gain: 0.05, filter: { type: 'bandpass', f: 1500, q: 2 } });
  }

  /** Bomba caliente: tic-tac nervioso. */
  potatoTick() {
    const v = this.voice({ send: 0.1, prio: 1 });
    this.osc(v, { type: 'square', f: 1200, dur: 0.03, gain: 0.04, filter: { type: 'lowpass', f: 3000 } });
    this.osc(v, { type: 'square', f: 900, dur: 0.03, gain: 0.04, delay: 0.12, filter: { type: 'lowpass', f: 3000 } });
  }

  inverted() {
    const v = this.voice({ send: 0.2, prio: 1 });
    this.osc(v, { type: 'sine', f: 600, to: 200, dur: 0.4, gain: 0.07, vib: { rate: 11, depth: 60 } });
  }

  wallsShift() {
    const v = this.voice({ send: 0.35, prio: 1, cost: 2 });
    this.noise(v, { dur: 0.6, gain: 0.08, attack: 0.05, filter: { type: 'lowpass', f: 500, to: 150 } });
    this.osc(v, { type: 'sawtooth', f: 55, to: 45, dur: 0.6, gain: 0.05, filter: { type: 'lowpass', f: 300 } });
    this.ping(v, 220, { dur: 0.3, gain: 0.05, delay: 0.5 });
  }

  surge() {
    const v = this.voice({ send: 0.35, prio: 1, cost: 3 });
    this.noise(v, { dur: 0.7, gain: 0.06, attack: 0.5, filter: { type: 'bandpass', f: 400, to: 5000, q: 2 } });
    [440, 554, 659, 880].forEach((f, i) => {
      this.osc(v, { type: 'sawtooth', f, dur: 0.18, gain: 0.04, delay: 0.12 + i * 0.07, filter: { type: 'lowpass', f: 1200 + i * 700, q: 3 } });
      this.osc(v, { type: 'triangle', f: f * 2, dur: 0.14, gain: 0.02, delay: 0.12 + i * 0.07 });
    });
  }

  streak(n = 2) {
    const base = 523.25 * 2 ** (Math.min(5, Math.max(1, n)) / 12 * 2);
    const v = this.voice({ send: 0.25, prio: 1 });
    this.notes(v, [base, semi(base, 4), semi(base, 7), semi(base, 12)], { type: 'triangle', step: 0.05, dur: 0.16, gain: 0.06, detune: 8 });
  }

  // ───────────────────────────────────────────────────────── Caos total

  /** Detonación nuclear: destello, onda expansiva y cola larga. */
  nuke(at = null) {
    const v = this.voice({ at, send: 0.5, prio: 1, cost: 4 });
    if (!v) return;
    this.noise(v, { dur: 0.06, gain: 0.25, filter: { type: 'highpass', f: 1500 } });
    this.noise(v, { dur: 1.8, gain: 0.32, attack: 0.02, filter: { type: 'lowpass', f: 3000, to: 60 } });
    this.osc(v, { type: 'sine', f: 70, to: 24, dur: 1.8, gain: 0.32 });
    this.osc(v, { type: 'sawtooth', f: 55, to: 28, dur: 1.4, gain: 0.05, filter: { type: 'lowpass', f: 200 } });
    for (let i = 0; i < 6; i++) this.noise(v, { dur: 0.08, gain: 0.06, delay: 0.25 + i * 0.13 + Math.random() * 0.06, filter: { type: 'bandpass', f: vary(700, 0.4), q: 2 } });
  }

  /** Transformación dorada: grito de energía ascendente + acorde mayor. */
  ascend(at = null) {
    const v = this.voice({ at, send: 0.5, prio: at ? 0 : 1, cost: 4 });
    if (!v) return;
    this.noise(v, { dur: 1.2, gain: 0.08, attack: 0.6, filter: { type: 'bandpass', f: 300, to: 4000, q: 2 } });
    this.osc(v, { type: 'sawtooth', f: 110, to: 440, dur: 1.1, gain: 0.05, attack: 0.3, filter: { type: 'lowpass', f: 400, to: 3600, q: 5 } });
    this.osc(v, { type: 'sawtooth', f: 111, to: 444, dur: 1.1, gain: 0.04, attack: 0.3, detune: 14, filter: { type: 'lowpass', f: 400, to: 3600, q: 5 } });
    for (const f of [523, 659, 784, 1046]) this.osc(v, { type: 'triangle', f, dur: 1.0, gain: 0.04, delay: 1.0, attack: 0.02 });
    this.osc(v, { type: 'sine', f: 65, to: 40, dur: 1.2, gain: 0.2, delay: 1.0 });
    this.noise(v, { dur: 0.08, gain: 0.15, delay: 1.0, filter: { type: 'highpass', f: 1500 } });
  }

  /** Pulso del aura dorada. */
  aura(at = null) {
    if (!this.gate('aura', 200)) return;
    const v = this.voice({ at, gain: 0.8, send: 0.3 });
    this.osc(v, { type: 'sine', f: 180, to: 60, dur: 0.3, gain: 0.12 });
    this.noise(v, { dur: 0.25, gain: 0.05, filter: { type: 'bandpass', f: 1500, to: 400, q: 2 } });
  }

  swap() {
    const v = this.voice({ send: 0.3, prio: 1 });
    this.osc(v, { type: 'sine', f: 300, to: 1800, dur: 0.2, gain: 0.06 });
    this.osc(v, { type: 'sine', f: 1800, to: 300, dur: 0.2, gain: 0.06, delay: 0.2 });
    this.noise(v, { dur: 0.4, gain: 0.04, filter: { type: 'bandpass', f: 2000, q: 3 } });
  }

  turretShot(at = null) {
    if (!this.gate('tshot', 70)) return;
    const v = this.voice({ at, gain: 0.6, send: 0.08 });
    this.osc(v, { type: 'square', f: vary(1300), to: 700, dur: 0.04, gain: 0.035, filter: { type: 'lowpass', f: 3500 } });
    this.noise(v, { dur: 0.015, gain: 0.04, filter: { type: 'highpass', f: 4000 } });
  }

  /** Aviso del Director de Caos. */
  siren() {
    const v = this.voice({ send: 0.3, prio: 1, cost: 2 });
    for (let i = 0; i < 2; i++) {
      this.osc(v, { type: 'square', f: 660, to: 880, dur: 0.35, gain: 0.03, delay: i * 0.4, linear: true, filter: { type: 'lowpass', f: 2400 } });
      this.osc(v, { type: 'square', f: 880, to: 660, dur: 0.05, gain: 0.03, delay: i * 0.4 + 0.35, filter: { type: 'lowpass', f: 2400 } });
    }
  }

  // ───────────────────────────────────────────────────────── Arcade 2.0

  enemySpawn(at = null) {
    if (!this.gate('espawn', 70)) return;
    const v = this.voice({ at, gain: 0.8, send: 0.25 });
    this.osc(v, { type: 'sine', f: 180, to: 760, dur: 0.16, gain: 0.04 });
    this.noise(v, { dur: 0.14, gain: 0.03, attack: 0.05, filter: { type: 'bandpass', f: 800, to: 3000, q: 3 } });
  }

  enemyFire(at = null, orb = false) {
    if (!this.gate('eshot', 60)) return;
    const v = this.voice({ at, gain: 0.75, send: 0.1 });
    if (orb) {
      this.osc(v, { type: 'sine', f: 520, to: 260, dur: 0.16, gain: 0.06, vib: { rate: 18, depth: 30 } });
      this.osc(v, { type: 'triangle', f: 1040, to: 520, dur: 0.1, gain: 0.02 });
    } else {
      this.osc(v, { type: 'sawtooth', f: vary(720), to: 320, dur: 0.08, gain: 0.04, filter: { type: 'bandpass', f: 1400, q: 3 } });
      this.noise(v, { dur: 0.02, gain: 0.03, filter: { type: 'highpass', f: 3000 } });
    }
  }

  enemyHit(at = null) {
    if (!this.gate('ehit', 35)) return;
    const v = this.voice({ at, gain: 0.7, send: 0.05 });
    this.osc(v, { type: 'square', f: vary(900, 0.1), to: 500, dur: 0.035, gain: 0.025, filter: { type: 'lowpass', f: 3000 } });
  }

  enemyBlocked(at = null) {
    if (!this.gate('eblock', 60)) return;
    const v = this.voice({ at, gain: 0.7, send: 0.15 });
    this.ping(v, vary(900), { dur: 0.12, gain: 0.035 });
  }

  enemyDeath(at = null, big = false) {
    const v = this.voice({ at, send: 0.2, cost: 2 });
    if (!v) return;
    this.noise(v, { dur: 0.03, gain: 0.08, filter: { type: 'highpass', f: 2500 } });
    this.noise(v, { dur: big ? 0.45 : 0.25, gain: big ? 0.2 : 0.12, filter: { type: 'lowpass', f: 2800, to: 200 } });
    this.osc(v, { type: 'square', f: vary(420), to: 80, dur: big ? 0.3 : 0.18, gain: 0.04, filter: { type: 'lowpass', f: 1800 } });
    this.osc(v, { type: 'sine', f: 110, to: 45, dur: 0.2, gain: big ? 0.16 : 0.08 });
  }

  combo(n = 2) {
    const v = this.voice({ send: 0.2, prio: 1 });
    const f = semi(660, (n - 1) * 3);
    this.osc(v, { type: 'square', f, dur: 0.07, gain: 0.03, filter: { type: 'lowpass', f: 4000 } });
    this.osc(v, { type: 'triangle', f: f * 1.5, dur: 0.14, gain: 0.05, delay: 0.06 });
  }

  bossAlarm() {
    const v = this.voice({ send: 0.35, prio: 1, cost: 3 });
    for (let i = 0; i < 3; i++) {
      this.osc(v, { type: 'sawtooth', f: 330, to: 440, dur: 0.28, gain: 0.05, delay: i * 0.32, linear: true, filter: { type: 'lowpass', f: 1800, q: 2 } });
    }
    this.osc(v, { type: 'sine', f: 55, dur: 1.1, gain: 0.14, attack: 0.2 });
  }

  bossCharge(at = null) {
    const v = this.voice({ at, send: 0.25, prio: 1, cost: 2 });
    this.noise(v, { dur: 0.6, gain: 0.1, attack: 0.1, filter: { type: 'lowpass', f: 300, to: 1200 } });
    this.osc(v, { type: 'sawtooth', f: 50, to: 110, dur: 0.6, gain: 0.07, filter: { type: 'lowpass', f: 500 } });
  }

  bossLaser() {
    const v = this.voice({ send: 0.3, prio: 1, cost: 2 });
    this.osc(v, { type: 'sawtooth', f: 120, to: 1400, dur: 1.2, gain: 0.05, attack: 0.3, filter: { type: 'bandpass', f: 400, to: 3200, q: 6 } });
    this.osc(v, { type: 'sine', f: 60, to: 90, dur: 1.2, gain: 0.08, attack: 0.3 });
  }

  bossDown(at = null) {
    this.explosion(at, 2, 1);
    window.setTimeout(() => this.explosion(at, 1.4, 1), 180);
    window.setTimeout(() => this.win(), 520);
  }

  upgradeOffer() {
    const v = this.voice({ send: 0.45, prio: 1, cost: 2 });
    this.notes(v, [523, 784, 1046, 1568, 2093], { type: 'sine', step: 0.06, dur: 0.5, gain: 0.04, detune: 8 });
    this.noise(v, { dur: 0.6, gain: 0.02, attack: 0.2, filter: { type: 'highpass', f: 6000 } });
  }

  upgradeChosen() {
    const v = this.voice({ send: 0.25, prio: 1 });
    this.osc(v, { type: 'square', f: 784, dur: 0.06, gain: 0.03, filter: { type: 'lowpass', f: 3000 } });
    this.notes(v, [1046, 1568], { type: 'triangle', step: 0.07, dur: 0.22, gain: 0.06, delay: 0.05 });
  }

  // ─────────────────────────────────────────────────────────────── UI

  ui() {
    if (this.playCustom('menu', 0.55)) return;
    if (!this.gate('ui', 30)) return;
    const v = this.voice({ send: 0.05, prio: 1 });
    this.osc(v, { type: 'sine', f: 1250, to: 1500, dur: 0.045, gain: 0.05 });
    this.noise(v, { dur: 0.012, gain: 0.025, filter: { type: 'highpass', f: 5000 } });
  }

  error() {
    const v = this.voice({ send: 0.05, prio: 1 });
    this.osc(v, { type: 'square', f: 200, dur: 0.09, gain: 0.05, filter: { type: 'lowpass', f: 1200 } });
    this.osc(v, { type: 'square', f: 150, dur: 0.14, gain: 0.05, delay: 0.1, filter: { type: 'lowpass', f: 1200 } });
  }
}
