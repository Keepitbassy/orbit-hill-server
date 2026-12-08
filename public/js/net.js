// Orbit Hill — capa de red del cliente.
// Solo envía intenciones (input, equipo, chat): nunca posiciones ni puntos.

export class Net {
  constructor({ url, onChange } = {}) {
    this.url = url ?? defaultUrl();
    this.socket = null;
    this.handlers = new Map();
    this.connected = false;
    this.manualClose = false;
    this.ping = 0;
    this.pingAvg = 0;
    this.pendingPings = new Map();
    this.lastPingId = 0;
    this.samples = [];
    this.pingTimeouts = 0;
    this.debugEnabled = false;
    this.debugContext = () => ({});
    this.debugEpoch = 0;
    this.debugPending = new Map();
    this.clientMetrics = this.newClientMetrics();
    this.serverDebug = null;
    this.pingTimer = null;
    this.onChange = onChange ?? (() => {});
    this.stats = { sent: 0, received: 0, bytes: 0 };
  }

  newClientMetrics() {
    return { started: performance.now(), messages: 0, textChars: 0, parseMs: 0, maxParseMs: 0, dispatchMs: 0, maxDispatchMs: 0 };
  }

  takeClientMetrics() {
    const m = this.clientMetrics;
    this.clientMetrics = this.newClientMetrics();
    return { ...m, windowMs: Math.max(1, performance.now() - m.started) };
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(fn);
    return () => this.handlers.get(type)?.delete(fn);
  }

  emit(type, payload) {
    for (const fn of this.handlers.get(type) ?? []) {
      try {
        fn(payload);
      } catch (err) {
        console.error(`[net] handler ${type} falló`, err);
      }
    }
  }

  connect() {
    if (this.socket && (this.socket.readyState === 0 || this.socket.readyState === 1)) return;
    this.manualClose = false;
    try {
      this.socket = new WebSocket(this.url);
    } catch (err) {
      this.emit('closed', { reason: 'no_ws' });
      return;
    }

    const socket = this.socket;
    this.socket.addEventListener('open', () => {
      if (this.socket !== socket) return;
      clearInterval(this.pingTimer);
      this.connected = true;
      this.pendingPings.clear(); this.debugPending.clear();
      this.ping = this.pingAvg = 0;
      this.serverDebug = null;
      this.emit('open');
      this.onChange();
      this.pingTimer = setInterval(() => {
        const now = performance.now();
        for (const [id, sent] of this.pendingPings) {
          if (now - sent > 10000) {
            const capture = this.debugPending.get(id);
            this.pendingPings.delete(id);
            this.debugPending.delete(id);
            if (this.debugEnabled && capture?.epoch === this.debugEpoch) this.pingTimeouts++;
          }
        }
        const ts = this.lastPingId = Math.max(Date.now(), this.lastPingId + 1);
        if (this.send({ t: 'ping', ts, ...(this.debugEnabled ? { debug: true } : {}) })) { this.pendingPings.set(ts, now); if (this.debugEnabled) this.debugPending.set(ts, { epoch: this.debugEpoch, context: this.debugContext() }); }
      }, 1200);
    });

    this.socket.addEventListener('message', (ev) => {
      if (this.socket !== socket) return;
      const measure = this.debugEnabled;
      const parseStart = measure ? performance.now() : 0;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return; // el servidor es de fiar, pero no rompemos si llega basura
      }
      if (!msg || typeof msg.t !== 'string') return;
      if (measure) {
        const elapsed = performance.now() - parseStart;
        const m = this.clientMetrics;
        m.messages++;
        m.textChars += typeof ev.data === 'string' ? ev.data.length : 0;
        m.parseMs += elapsed;
        m.maxParseMs = Math.max(m.maxParseMs, elapsed);
      }
      this.stats.received += 1;
      this.stats.bytes += typeof ev.data === 'string' ? ev.data.length : 0;
      if (msg.t === 'pong') {
        const sent = this.pendingPings.get(msg.ts);
        if (sent === undefined) return;
        this.pendingPings.delete(msg.ts);
        this.ping = Math.round(performance.now() - sent);
        this.serverDebug = msg.debug ?? null;
        const capture = this.debugPending.get(msg.ts);
        this.debugPending.delete(msg.ts);
        if (this.debugEnabled && capture?.epoch === this.debugEpoch) {
          this.samples.push({ time: Date.now(), rtt: this.ping, buffered: this.socket?.bufferedAmount ?? 0, server: this.serverDebug, clientMetrics: this.takeClientMetrics(), nearbyIncidents: nearbyIncidents(this.serverDebug, this.ping), ...capture.context, endPhase: this.debugContext().phase });
          if (this.samples.length > 600) this.samples.shift();
        }
        // Ping suavizado: la predicción lo usa como adelanto y un ping suelto
        // con un tirón no debe mover la nave.
        this.pingAvg = this.pingAvg ? this.pingAvg * 0.75 + this.ping * 0.25 : this.ping;
        return;
      }
      const dispatchStart = measure ? performance.now() : 0;
      this.emit(msg.t, msg);
      this.emit('*', msg);
      if (measure) {
        const elapsed = performance.now() - dispatchStart;
        this.clientMetrics.dispatchMs += elapsed;
        this.clientMetrics.maxDispatchMs = Math.max(this.clientMetrics.maxDispatchMs, elapsed);
      }
    });

    this.socket.addEventListener('close', () => {
      if (this.socket !== socket) return;
      this.connected = false;
      this.pendingPings.clear(); this.debugPending.clear();
      clearInterval(this.pingTimer);
      this.pingTimer = null;
      this.emit('closed', { manual: this.manualClose });
      this.onChange();
    });

    this.socket.addEventListener('error', () => {
      /* el evento close se encarga */
    });
  }

  send(obj) {
    if (!this.socket || this.socket.readyState !== 1) return false;
    const payload = JSON.stringify(obj);
    if (payload.length > 2048) return false; // límite espejo del servidor
    this.stats.sent += 1;
    this.socket.send(payload);
    return true;
  }

  close() {
    this.manualClose = true;
    clearInterval(this.pingTimer);
    this.pingTimer = null;
    this.socket?.close();
    this.connected = false;
  }
}

export function defaultUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}`;
}

// Comparación en el reloj del servidor; el RTT acota la ventana de interés.
export function nearbyIncidents(debug, rtt) {
  if (!Number.isFinite(debug?.serverTime) || !Number.isFinite(rtt) || rtt < 0) return [];
  return (debug.incidents ?? []).filter(i => Number.isFinite(i.at) && i.at >= debug.serverTime - rtt && i.at <= debug.serverTime);
}
