import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createGameServer } from '../../server/server.js';

test('un cliente que responde al heartbeat sigue conectado tras varios ciclos', async () => {
  const server = createGameServer({ heartbeatMs: 50 });
  const { port } = await server.listen();
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  try {
    await once(socket, 'open');
    let pings = 0;
    socket.on('ping', () => pings++);
    await new Promise(resolve => setTimeout(resolve, 320));
    assert.ok(pings >= 3, 'se verificaron varios ciclos de vida');
    assert.equal(socket.readyState, WebSocket.OPEN);
    const reply = once(socket, 'message');
    socket.send(JSON.stringify({ t: 'ping', ts: 123 }));
    assert.equal(JSON.parse((await reply)[0]).t, 'pong');
    const debugReply = once(socket, 'message');
    socket.send(JSON.stringify({ t: 'ping', ts: 124, debug: true }));
    const debug = JSON.parse((await debugReply)[0]);
    assert.equal(debug.t, 'pong');
    assert.equal(debug.debug.budgetMs, 16.67, 'el diagnóstico v2.1 mantiene el umbral de tick');
    assert.ok(Array.isArray(debug.debug.incidents), 'expone un historial de incidentes aditivo');
  } finally {
    socket.terminate();
    await server.close();
  }
});

test('el reloj conserva fracciones de tiempo entre pasos del servidor', async () => {
  const server = createGameServer({ autoTick: false });
  let ticks = 0;
  server.manager.tickAll = () => ticks++;
  try {
    const base = Date.now();
    server.tickOnce(base);
    for (let i = 1; i <= 20; i++) server.tickOnce(base + i * 16);
    assert.ok(ticks >= 19 && ticks <= 20, `320 ms deben simular unos 19 pasos, fueron ${ticks}`);
  } finally {
    await server.close();
  }
});
