// Cliente WebSocket de prueba para los tests de integración.
import { WebSocket } from 'ws';

export class TestClient {
  constructor(url, label = 'cliente') {
    this.url = url;
    this.label = label;
    this.inbox = [];
    this.waiters = [];
    this.closed = null;
    this.socket = null;
  }

  open(timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url);
      this.socket = socket;
      const timer = setTimeout(() => reject(new Error(`${this.label}: timeout al conectar`)), timeoutMs);

      socket.on('open', () => {
        clearTimeout(timer);
        resolve(this);
      });
      socket.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      socket.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw.toString('utf8'));
        } catch {
          return;
        }
        this.inbox.push(msg);
        this.waiters = this.waiters.filter((w) => {
          if (w.match(msg)) {
            clearTimeout(w.timer);
            w.resolve(msg);
            return false;
          }
          return true;
        });
      });
      socket.on('close', (code, reason) => {
        this.closed = { code, reason: reason?.toString?.() ?? '' };
        const pending = this.waiters;
        this.waiters = [];
        for (const w of pending) {
          clearTimeout(w.timer);
          if (w.rejectOnClose) w.reject(new Error(`${this.label}: socket cerrado (${code})`));
        }
      });
    });
  }

  send(obj) {
    this.socket.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
  }

  /** Espera un mensaje que cumpla el predicado. */
  waitFor(matcher, timeoutMs = 4000) {
    const match = typeof matcher === 'string' ? (m) => m.t === matcher : matcher;
    const existing = this.inbox.find(match);
    if (existing) return Promise.resolve(existing);
    return this.waitNext(match, timeoutMs);
  }

  /** Espera un mensaje NUEVO (ignora los ya recibidos). */
  waitNext(matcher, timeoutMs = 4000) {
    const match = typeof matcher === 'string' ? (m) => m.t === matcher : matcher;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`${this.label}: timeout esperando ${String(matcher)}. Recibidos: ${this.inbox.map((m) => m.t).join(',')}`));
      }, timeoutMs);
      this.waiters.push({ match, resolve, reject, timer, rejectOnClose: true });
    });
  }

  /** Espera a que se cumpla una condición sobre los mensajes acumulados. */
  waitUntil(check, timeoutMs = 5000, label = 'condición') {
    const start = Date.now();
    return new Promise((resolve, reject) => {
      const tick = () => {
        if (check(this.inbox, this)) return resolve(this.inbox);
        if (Date.now() - start > timeoutMs) {
          return reject(new Error(`${this.label}: timeout esperando ${label}`));
        }
        setTimeout(tick, 25);
      };
      tick();
    });
  }

  close() {
    try {
      this.socket?.close();
    } catch {
      /* ignorado */
    }
  }
}

export function lastSnap(client) {
  for (let i = client.inbox.length - 1; i >= 0; i--) {
    if (client.inbox[i].t === 'snap') return client.inbox[i];
  }
  return null;
}

export function lastRoster(client) {
  for (let i = client.inbox.length - 1; i >= 0; i--) {
    if (client.inbox[i].t === 'roster') return client.inbox[i];
  }
  return null;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
