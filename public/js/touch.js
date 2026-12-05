// Inputs remain intentions: movement and combat are validated by the server.
// Palanca horizontal = solo giro. Empuje, freno, impulso y disparo son botones
// independientes; AUTO deja el disparo encendido para liberar el pulgar derecho.
// En modos tácticos se suman ESQUIVA, HUMO y RESCATE (mismas acciones que
// Q/E, G y F del teclado o los botones del mando).
const ACTIONS = ['fire', 'boost', 'brake', 'thrust', 'dash', 'smoke', 'interact'];
const neutral = () => ({ rot: 0, thrust: false, brake: false, fire: false, boost: false });
const neutralTactical = () => ({ dash: 0, smoke: false, interact: false });

export class TouchState {
  constructor(deadzone = 0.25) {
    this.deadzone = deadzone;
    this.autofire = false;
    this.clear();
  }

  beginStick(id, x = 0, y = 0) {
    if (this.stickId !== null) return false;
    this.stickId = id;
    this.moveStick(id, x, y);
    return true;
  }

  moveStick(id, x, y) {
    if (id !== this.stickId || this.stickId === null) return false;
    x = Number.isFinite(x) ? x : 0;
    // Palanca: solo cuenta el eje horizontal.
    this.axes = { x: Math.max(-1, Math.min(1, x)), y: 0 };
    return true;
  }

  setAutofire(on) { this.autofire = !!on; return this.autofire; }
  toggleAutofire() { return this.setAutofire(!this.autofire); }

  press(action, id) {
    if (!ACTIONS.includes(action)) return false;
    this.buttons[action].add(id);
    return true;
  }

  release(id) {
    if (id === this.stickId) {
      this.stickId = null;
      this.axes = { x: 0, y: 0 };
    }
    for (const pointers of Object.values(this.buttons)) pointers.delete(id);
  }

  clear() {
    this.stickId = null;
    this.axes = { x: 0, y: 0 };
    this.buttons = Object.fromEntries(ACTIONS.map(action => [action, new Set()]));
  }

  read() {
    const { x } = this.axes;
    return {
      rot: x > this.deadzone ? 1 : x < -this.deadzone ? -1 : 0,
      thrust: this.buttons.thrust.size > 0,
      brake: this.buttons.brake.size > 0,
      fire: this.autofire || this.buttons.fire.size > 0,
      boost: this.buttons.boost.size > 0,
    };
  }

  /** Acciones tácticas (aparte: `read()` conserva el contrato clásico de 5 claves). */
  readTactical() {
    return {
      // Esquiva hacia donde se inclina la palanca (derecha si está al centro).
      dash: this.buttons.dash.size > 0 ? (this.axes.x < -this.deadzone ? -1 : 1) : 0,
      smoke: this.buttons.smoke.size > 0,
      interact: this.buttons.interact.size > 0,
    };
  }
}

export class TouchController {
  constructor({ root, stick, knob, zone, buttons = {}, autofire, autofireOn, onAutofire, onGesture = () => {} }) {
    this.root = root;
    this.document = root?.ownerDocument ?? globalThis.document;
    this.window = this.document?.defaultView ?? globalThis.window;
    // EMPUJE y AUTO se buscan solos en la página si no se pasan.
    const byId = id => this.document?.getElementById?.(id) ?? null;
    buttons = {
      ...buttons,
      thrust: buttons.thrust ?? byId('touch-thrust'),
      dash: buttons.dash ?? byId('touch-dash'),
      smoke: buttons.smoke ?? byId('touch-smoke'),
      interact: buttons.interact ?? byId('touch-rescue'),
    };
    this.autofireButton = autofire === undefined ? byId('touch-auto') : autofire;
    // Zona flotante: tocar en cualquier parte del lado izquierdo trae la
    // palanca bajo el dedo; al soltar vuelve a su sitio.
    this.zone = zone === undefined ? byId('touch-zone') : zone;
    this.origin = null;
    this.onAutofire = onAutofire ?? (on => this.rememberAutofire(on));
    if (autofireOn === undefined) autofireOn = this.savedAutofire();
    this.stick = stick;
    this.knob = knob;
    this.buttons = buttons;
    this.onGesture = onGesture;
    this.state = new TouchState();
    this.state.setAutofire(autofireOn);
    this.enabled = false;
    this.captures = new Map();
    this.cleanups = [];

    const on = (element, type, listener) => {
      if (!element?.addEventListener) return;
      element.addEventListener(type, listener, { passive: false });
      this.cleanups.push(() => element.removeEventListener(type, listener));
    };
    const capture = (element, event) => {
      this.captures.set(event.pointerId, element);
      try { element.setPointerCapture(event.pointerId); } catch { /* Detached surfaces may lose capture. */ }
      this.onGesture();
    };
    for (const surface of [stick, this.zone]) {
      on(surface, 'pointerdown', event => {
        if (!this.enabled || (event.pointerType === 'mouse' && event.button !== 0)) return;
        if (!this.state.beginStick(event.pointerId)) return;
        event.preventDefault();
        capture(surface, event);
        this.placeLever(event);
        this.moveStick(event);
      });
      on(surface, 'pointermove', event => {
        if (!this.enabled || event.pointerId !== this.state.stickId) return;
        event.preventDefault();
        this.moveStick(event);
      });
    }
    for (const action of ACTIONS) {
      const button = buttons[action];
      on(button, 'pointerdown', event => {
        if (!this.enabled || (event.pointerType === 'mouse' && event.button !== 0)) return;
        event.preventDefault();
        this.state.press(action, event.pointerId);
        capture(button, event);
        this.paint();
      });
    }
    // AUTO es un interruptor: cada toque lo enciende/apaga (funciona aunque el
    // vuelo esté en pausa, para dejarlo listo antes de la partida).
    on(this.autofireButton, 'pointerdown', event => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      this.setAutofire(!this.state.autofire);
      this.onGesture();
    });
    on(this.autofireButton, 'click', event => event.preventDefault());
    on(this.autofireButton, 'contextmenu', event => event.preventDefault());
    for (const element of new Set([stick, this.zone, ...Object.values(buttons)].filter(Boolean))) {
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        on(element, type, event => {
          if (!this.captures.has(event.pointerId)) return;
          event.preventDefault();
          this.release(event.pointerId);
        });
      }
      on(element, 'contextmenu', event => event.preventDefault());
    }
    // If native capture fails, a release outside the control must still stop it.
    for (const type of ['pointerup', 'pointercancel']) {
      on(this.window, type, event => {
        if (this.captures.has(event.pointerId)) this.release(event.pointerId);
      });
    }
    on(this.window, 'blur', () => this.clear());
    on(this.document, 'visibilitychange', () => {
      if (this.document.hidden) this.clear();
    });
    this.paint();
  }

  /** Lleva la palanca bajo el dedo (sin salirse de la pantalla). */
  placeLever(event) {
    if (!this.stick) return;
    if (this.stick.style) this.stick.style.transform = '';
    const rect = this.stick.getBoundingClientRect();
    const knob = this.knob?.getBoundingClientRect?.();
    this.radius = Math.max(1, (rect.width - (knob?.width ?? 0)) / 2);
    const viewW = this.window?.innerWidth ?? Infinity;
    const viewH = this.window?.innerHeight ?? Infinity;
    const half = rect.width / 2, halfH = rect.height / 2;
    const cx = Math.max(half + 4, Math.min(viewW - half - 4, event.clientX));
    const cy = Math.max(halfH + 4, Math.min(viewH - halfH - 4, event.clientY));
    // El giro se mide desde donde cayó el dedo; solo el dibujo se ajusta al borde.
    this.origin = { x: event.clientX, y: event.clientY };
    const dx = cx - (rect.left + half), dy = cy - (rect.top + halfH);
    if (this.stick.style && (dx || dy)) this.stick.style.transform = `translate(${dx}px, ${dy}px)`;
    this.stick.classList?.toggle('is-floating', !!(dx || dy));
  }

  restLever() {
    this.origin = null;
    if (this.stick?.style) this.stick.style.transform = '';
    this.stick?.classList?.toggle('is-floating', false);
  }

  moveStick(event) {
    if (!this.origin) this.placeLever(event);
    this.state.moveStick(event.pointerId, (event.clientX - this.origin.x) / this.radius, 0);
    this.paint();
  }

  paint() {
    if (this.knob && this.stick) {
      const rect = this.stick.getBoundingClientRect();
      const knobRect = this.knob.getBoundingClientRect();
      const travel = Math.max(0, (rect.width - knobRect.width) / 2);
      this.knob.style.transform = `translate(${this.state.axes.x * travel}px, 0px)`;
    }
    this.stick?.classList.toggle('is-active', this.state.stickId !== null);
    for (const action of ACTIONS) {
      const active = this.state.buttons[action].size > 0;
      this.buttons[action]?.classList.toggle('is-active', active);
      this.buttons[action]?.setAttribute('aria-pressed', String(active));
    }
    const auto = this.state.autofire;
    this.autofireButton?.classList.toggle('is-on', auto);
    this.autofireButton?.setAttribute('aria-pressed', String(auto));
    this.buttons.fire?.classList.toggle('is-auto', auto);
  }

  get autofire() { return this.state.autofire; }

  /** ¿El dedo está en DISPARO? (para distinguirlo del disparo automático). */
  get fireHeld() { return this.enabled && this.state.buttons.fire.size > 0; }

  savedAutofire() {
    try { return this.window?.localStorage?.getItem('orbit-hill-autofire') === '1'; } catch { return false; }
  }

  // Por defecto AUTO se recuerda entre partidas y avisa con el toast del juego.
  rememberAutofire(on) {
    try { this.window?.localStorage?.setItem('orbit-hill-autofire', on ? '1' : '0'); } catch { /* modo privado */ }
    const toast = this.document?.getElementById?.('toast');
    if (!toast) return;
    toast.textContent = on ? 'Disparo automático: ON' : 'Disparo automático: OFF';
    toast.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => toast.classList.add('hidden'), 1800);
  }

  setAutofire(on) {
    const before = this.state.autofire;
    this.state.setAutofire(on);
    this.paint();
    if (before !== this.state.autofire) this.onAutofire(this.state.autofire);
  }

  release(id) {
    const element = this.captures.get(id);
    this.captures.delete(id);
    if (id === this.state.stickId) this.restLever();
    this.state.release(id);
    try { if (element?.hasPointerCapture(id)) element.releasePointerCapture(id); } catch { /* Capture may already be gone. */ }
    this.paint();
  }

  setEnabled(enabled) {
    enabled = !!enabled;
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!this.enabled) this.clear();
  }

  clear() {
    const captures = [...this.captures];
    this.captures.clear();
    this.state.clear();
    this.restLever();
    for (const [id, element] of captures) {
      try { if (element.hasPointerCapture(id)) element.releasePointerCapture(id); } catch { /* Capture may already be gone. */ }
    }
    this.paint();
  }

  read() { return this.enabled ? this.state.read() : neutral(); }

  readTactical() { return this.enabled ? this.state.readTactical() : neutralTactical(); }

  destroy() {
    this.enabled = false;
    this.clear();
    for (const cleanup of this.cleanups) cleanup();
    this.cleanups = [];
  }
}
