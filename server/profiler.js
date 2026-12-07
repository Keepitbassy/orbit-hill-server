// Perfilador de bajo impacto para Network Debug: solo se activa al pedirlo.
import { PerformanceObserver, monitorEventLoopDelay, performance } from 'node:perf_hooks';

export const TICK_BUDGET_MS = 1000 / 60;
const ACTIVE_FOR_MS = 15_000;
const MAX_INCIDENTS = 40;
const round = (value) => Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;

export class ServerProfiler {
  constructor() {
    this.activeUntil = 0; this.incidents = []; this.gc = { count: 0, durationMs: 0, last: null };
    this.lastCpu = null; this.lastResourceAt = 0; this.resources = null; this.eventLoopEnabled = false;
    this.eventLoop = monitorEventLoopDelay({ resolution: 10 });
    this.observer = new PerformanceObserver((entries) => {
      for (const entry of entries.getEntries()) {
        this.gc.count++; this.gc.durationMs += entry.duration;
        this.gc.last = { at: Date.now(), durationMs: round(entry.duration), kind: entry.detail?.kind ?? null };
      }
    });
    this.observer.observe({ entryTypes: ['gc'] });
  }
  get active() { return Date.now() < this.activeUntil; }
  request() { this.activeUntil = Math.max(this.activeUntil, Date.now() + ACTIVE_FOR_MS); if (!this.eventLoopEnabled) { this.eventLoop.reset(); this.eventLoop.enable(); this.eventLoopEnabled = true; } }
  measure(key, fn, timings) { if (!this.active) return fn(); const start = performance.now(); try { return fn(); } finally { timings[key] = (timings[key] ?? 0) + performance.now() - start; } }
  finishTick({ tickMs, timerDelayMs, timings, rooms, connections }) {
    if (!this.active) return;
    this.sampleResources(); const eventLoopMs = this.eventLoop.max / 1e6;
    if (tickMs > TICK_BUDGET_MS || timerDelayMs > TICK_BUDGET_MS || eventLoopMs > TICK_BUDGET_MS) {
      this.incidents.push({ at: Date.now(), tickMs: round(tickMs), timerDelayMs: round(timerDelayMs), eventLoopMaxMs: round(eventLoopMs), physicsMs: round(timings.physics ?? 0), aiMs: round(timings.ai ?? 0), collisionsMs: round(timings.collisions ?? 0), serializationMs: round(timings.serialization ?? 0), rooms, connections });
      if (this.incidents.length > MAX_INCIDENTS) this.incidents.shift();
    }
    this.eventLoop.reset();
  }
  snapshot(base) { this.request(); this.sampleResources(); return { ...base, budgetMs: round(TICK_BUDGET_MS), resources: this.resources, gc: { ...this.gc, durationMs: round(this.gc.durationMs) }, eventLoop: { maxMs: round(this.eventLoop.max / 1e6), meanMs: round(this.eventLoop.mean / 1e6) }, incidents: this.incidents.slice(-12) }; }
  sampleResources() {
    const now = Date.now(); if (now - this.lastResourceAt < 1000 && this.resources) return;
    const cpu = process.cpuUsage(), memory = process.memoryUsage(); const elapsedUs = this.lastCpu ? Math.max(1, (now - this.lastResourceAt) * 1000) : 0;
    const usedUs = this.lastCpu ? (cpu.user - this.lastCpu.user) + (cpu.system - this.lastCpu.system) : 0;
    this.resources = { at: now, cpuPercent: elapsedUs ? round(usedUs * 100 / elapsedUs) : null, rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, heapTotalBytes: memory.heapTotal }; this.lastCpu = cpu; this.lastResourceAt = now;
  }
  close() { this.observer.disconnect(); this.eventLoop.disable(); this.eventLoopEnabled = false; }
}
