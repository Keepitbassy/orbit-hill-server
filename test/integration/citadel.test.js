// Test de integración del prototipo Ciudadela v0.2 por WebSocket real.
//
// OCHO clientes en la misma sala (modo tdm, mapa Ciudadela) con el reloj de
// simulación MANUAL: nada depende de la velocidad de la máquina. Comprueba la
// autoridad de punta a punta: mismo mapa para todos, cambio de mapa solo con el
// anfitrión, pads de armas, apuntado (LT) y francotirador, humo, higiene del
// input (x/hp/ammo del cliente se ignoran) y reinicio de ronda.
//
// Los bots NO entran aquí: la sala es 4v4 con 8 humanos, como en el laboratorio
// del perfil táctico.

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGameServer } from '../../server/server.js';
import { TestClient, sleep } from '../helpers/client.js';
import { DT, NET, SHIP } from '../../shared/constants.js';
import { AIM, AMMO_MAX, SMOKE, SNIPER_SIGHT } from '../../shared/arsenal.js';

test('LAB Ciudadela: ocho clientes comparten mapa, pads, francotirador y humo', async () => {
  const server = createGameServer({ port: 0, autoTick: false });
  const { port } = await server.listen();
  const clients = [];
  const welcomes = [];
  try {
    for (let i = 0; i < 8; i++) {
      clients.push(await new TestClient(`ws://127.0.0.1:${port}`, `C${i}`).open());
    }
    clients[0].send({ t: 'create', name: 'C0', mode: 'tdm', team: 'cyan', battlefield: 'citadel' });
    welcomes.push(await clients[0].waitFor('welcome'));
    for (let i = 1; i < 8; i++) {
      clients[i].send({ t: 'join', name: `C${i}`, code: welcomes[0].code, team: i < 4 ? 'cyan' : 'coral' });
      welcomes.push(await clients[i].waitFor('welcome'));
    }

    const room = server.manager.getRoom(welcomes[0].code);
    const m = room.match;
    assert.equal(m.countHumans(), 8);
    assert.equal(m.list().filter((p) => p.bot).length, 0);

    const pump = async (frames) => {
      for (let i = 0; i < frames; i++) {
        room.tick(DT);
        if (i % 30 === 0) await new Promise((resolve) => setImmediate(resolve));
      }
      await sleep(20);
    };
    const all = (predicate) => Promise.all(clients.map((c) => c.waitFor((msg) => msg.t === 'snap' && predicate(msg))));
    const player = (i) => m.getPlayer(welcomes[i].id);
    const freeze = (p, x, y, angle = 0) =>
      Object.assign(p, { x, y, angle, vx: 0, vy: 0, alive: true, downed: false, hp: SHIP.maxHp, protectUntil: 0 });

    // ── 1. El mapa viaja en el welcome de cada cliente ─────────────────────
    for (const w of welcomes) {
      assert.equal(w.battlefield, 'citadel');
      assert.equal(w.battlefieldDefault, 'citadel');
      assert.ok(w.battlefields.some((b) => b.id === 'orbit'));
      assert.ok(w.battlefields.some((b) => b.id === 'citadel'));
      assert.equal(w.pads.length, 4, 'el HUD recibe los pads antes del primer snapshot');
      assert.deepEqual([...w.pads.map((p) => p.type)].sort(), ['boomer', 'smoke', 'smoke', 'sniper']);
    }

    // ── 2. El mapa solo lo cambia el anfitrión y solo fuera de partida ─────
    clients[1].send({ t: 'battlefield', battlefield: 'orbit' });
    await clients[1].waitFor((msg) => msg.t === 'error' && msg.code === 'no_eres_host');
    assert.equal(m.battlefield, 'citadel', 'un invitado no cambia el mapa');

    // `waitNext` (no `waitFor`): solo valen los avisos NUEVOS, para no leer un
    // roster antiguo que aún estuviera en la cola de nadie.
    await sleep(40);
    clients[0].send({ t: 'battlefield', battlefield: 'orbit' });
    await clients[3].waitNext((msg) => msg.t === 'roster' && msg.battlefield === 'orbit');
    assert.equal(m.covers.length, 12, 'Órbita: parque circular legacy');
    await sleep(40);
    clients[0].send({ t: 'battlefield', battlefield: 'citadel' });
    await clients[4].waitNext((msg) => msg.t === 'roster' && msg.battlefield === 'citadel');
    assert.equal(m.covers.length, 24, 'vuelve la arquitectura de la Ciudadela');

    // ── 3. Arranque con reloj manual ──────────────────────────────────────
    clients[0].send({ t: 'start' });
    await clients[0].waitFor((msg) => msg.t === 'roster' && msg.phase === 'countdown');
    await pump(440); // cuenta atrás de 6 s + margen
    assert.equal(m.phase, 'playing');
    m.asteroids = [];
    m.respawnTimer = -1e6; // sin oleadas: el test manda
    for (let i = 0; i < 8; i++) freeze(player(i), 150 + i * 60, 1100);

    // ── 4. Los ocho ven la MISMA geometría y los mismos pads ──────────────
    const snaps = await all((s) => s.tac?.on === true && s.tac.cs.length === 24);
    const ref = JSON.stringify(snaps[0].tac.cs);
    assert.equal(new Set(snaps.map((s) => JSON.stringify(s.tac.cs))).size, 1, 'mismo mapa para los 8');
    assert.equal(new Set(snaps.map((s) => s.tac.map)).size, 1);
    assert.equal(snaps[0].tac.map, 'citadel');
    for (const row of snaps[0].tac.cs) {
      assert.equal(row.length, 9);
      assert.ok(row[6] > 0 && row[7] > 0, 'Ciudadela: rectángulos con ancho y alto');
      assert.ok(['wall', 'block', 'hex'].includes(row[8]));
    }
    assert.equal(snaps[0].tac.wp.length, 4);
    assert.ok(snaps[0].tac.wp.every((w) => w[4] === 0), 'los pads empiezan cargados');
    for (const s of snaps) {
      assert.ok(Buffer.byteLength(JSON.stringify(s)) <= NET.maxSnapshotBytes);
      assert.equal(s.ps.length, 8);
      assert.equal(s.tac.ps.length, 8);
      assert.ok(s.tac.ps.every((r) => r.length === 16));
    }
    void ref;

    // ── 5. Pedir un arma especial sin munición no cambia nada ─────────────
    const shooter = player(0);
    const foe = player(4);
    clients[0].send({ t: 'input', seq: 1, weapon: 'sniper', fire: false, rot: 0, thrust: false, boost: false });
    await sleep(20);
    await pump(6);
    assert.equal(shooter.weapon, 'auto', 'la autoridad no regala un arma sin balas');

    // ── 6. El pad del mapa entrega munición (y se enfría) ─────────────────
    const pad = m.pads.find((p) => p.type === 'sniper');
    freeze(shooter, pad.x, pad.y);
    await pump(6);
    assert.equal(shooter.ammoSniper, AMMO_MAX.sniper);
    assert.ok(pad.cd > 16, `cooldown del pad tras la recogida: ${pad.cd}`);
    await all((s) => s.tac.wp.some((w) => w[3] === 'sniper' && w[4] > 16));
    await all((s) => s.tac.ps.some((p) => p[0] === shooter.id && p[8] === AMMO_MAX.sniper));

    // ── 7. Apuntado (LT) autoritativo y disparo de 110 a través del cable ──
    // Carril y=720 despejado de muros en la Ciudadela clásica.
    freeze(shooter, 200, 720, 0);
    freeze(foe, 900, 720, Math.PI);
    clients[0].send({
      t: 'input',
      seq: 2,
      weapon: 'sniper',
      aim: true,
      aimAngle: 0,
      moveX: 0,
      moveY: 0,
      fire: false,
      rot: 0,
      thrust: false,
      boost: false,
    });
    await sleep(20);
    // La mira se aleja mientras se apunta: hay que dejarla llegar hasta el rival.
    await pump(Math.round(SNIPER_SIGHT.growSeconds * 60) + 8);
    assert.equal(shooter.aiming, true, 'el apuntado es estado del servidor');
    assert.equal(shooter.aimCharge01, 1, `carga estable en ${AIM.steadySeconds} s`);
    await all((s) => s.tac.ps.some((p) => p[0] === shooter.id && p[7] === true && p[12] >= 1));

    clients[0].send({ t: 'input', seq: 3, weapon: 'sniper', aim: true, aimAngle: 0, fire: true, rot: 0, thrust: false, boost: false });
    await sleep(20);
    await pump(30);
    assert.equal(shooter.ammoSniper, AMMO_MAX.sniper - 1, 'una bala por disparo');
    assert.equal(foe.downed, true, 'one shot, one kill: el tiro hasta la mira derriba');
    await all((s) => s.ev?.some((e) => e.k === 'shoot' && e.w === 'sniper'));
    clients[0].send({ t: 'input', seq: 4, weapon: 'auto', aim: false, fire: false, rot: 0, thrust: false, boost: false });
    await sleep(20);
    await pump(6);
    assert.equal(shooter.aiming, false, 'soltar LT apaga el apuntado');
    assert.equal(shooter.aimCharge01, 0);

    // ── 8. Humo: la nube la decide el servidor y la ven los ocho ──────────
    freeze(shooter, 700, 1100);
    shooter.smokeAmmo = SMOKE.ammo;
    shooter.smokeCd = 0;
    clients[0].send({ t: 'input', seq: 5, smoke: true, fire: false, rot: 0, thrust: false });
    await sleep(20);
    await pump(45);
    assert.equal(m.smokes.length, 1, 'la granada despliega una nube');
    assert.equal(m.smokes[0].r, SMOKE.radius);
    assert.equal(shooter.smokeAmmo, SMOKE.ammo - 1, 'cuesta una carga');
    await all((s) => s.tac.sm.some((c) => c.length === 6 && c[3] === SMOKE.radius));
    await all((s) => s.ev?.some((e) => e.k === 'smoke' && e.id === shooter.id));

    // ── 9. El input no puede escribir estado (posición, vida ni munición) ─
    freeze(shooter, 700, 1100);
    const before = { x: shooter.x, y: shooter.y, hp: shooter.hp, ammo: shooter.ammoSniper, smoke: shooter.smokeAmmo };
    clients[0].send({
      t: 'input',
      seq: 6,
      rot: 0,
      thrust: false,
      fire: false,
      x: 99999,
      y: 99999,
      hp: 99999,
      score: 99999,
      ammoSniper: 99,
      smokeAmmo: 99,
      model: 'bastion',
    });
    await sleep(20);
    await pump(6);
    assert.equal(shooter.hp, before.hp, 'la vida es del servidor');
    assert.ok(Math.abs(shooter.x - before.x) < 6 && Math.abs(shooter.y - before.y) < 6, 'la posición es del servidor');
    assert.equal(shooter.ammoSniper, before.ammo, 'la munición es del servidor');
    assert.equal(shooter.smokeAmmo, before.smoke, 'ni las granadas de humo');
    assert.equal(shooter.model, 'bastion', 'el modelo cosmético sí se acepta si es válido');
    await all((s) => s.tac.ps.some((p) => p[0] === shooter.id && p[6] === 'bastion'));

    // ── 10. Cambiar de mapa en partida es imposible, incluso para el host ──
    clients[0].send({ t: 'battlefield', battlefield: 'orbit' });
    await clients[0].waitFor((msg) => msg.t === 'error' && msg.code === 'en_partida');
    assert.equal(m.battlefield, 'citadel');
    assert.equal(m.covers.length, 24);

    // ── 11. Revancha: humo fuera, pads recargados, carga nueva por vida ────
    m.covers[0].hp = 1;
    m.phase = 'ended';
    m.endedTimer = 0;
    clients[0].send({ t: 'rematch', force: true });
    await sleep(20);
    await pump(4);
    assert.equal(m.phase, 'countdown', 'el anfitrión fuerza la revancha');
    assert.equal(m.smokes.length, 0, 'el humo no sobrevive a la ronda');
    assert.ok(m.pads.every((p) => p.cd === 0), 'los pads vuelven a estar disponibles');
    assert.ok(m.covers.every((c) => c.hp === c.maxHp), 'las coberturas renacen enteras');
    const fresh = player(0);
    assert.equal(fresh.ammoSniper, 0, 'la munición especial es por vida');
    assert.equal(fresh.smokeAmmo, SMOKE.ammo, 'el humo vuelve a sus 2 granadas');
    assert.equal(fresh.weapon, 'auto', 'el arma especial agotada no se hereda');
    await all((s) => s.tac.sm.length === 0 && s.tac.wp.every((w) => w[4] === 0));
  } finally {
    clients.forEach((c) => c.close());
    await server.close();
  }
});

test('LAB Ciudadela: en modos clásicos (ffa) el servidor ignora la intención táctica', async () => {
  const server = createGameServer({ port: 0, autoTick: false });
  const { port } = await server.listen();
  const clients = [];
  try {
    clients.push(await new TestClient(`ws://127.0.0.1:${port}`, 'F0').open());
    clients.push(await new TestClient(`ws://127.0.0.1:${port}`, 'F1').open());
    clients[0].send({ t: 'create', name: 'F0', mode: 'ffa' });
    const welcome = await clients[0].waitFor('welcome');
    clients[1].send({ t: 'join', name: 'F1', code: welcome.code });
    await clients[1].waitFor('welcome');

    const room = server.manager.getRoom(welcome.code);
    const m = room.match;
    const pump = async (frames) => {
      for (let i = 0; i < frames; i++) {
        room.tick(DT);
        if (i % 30 === 0) await new Promise((resolve) => setImmediate(resolve));
      }
      await sleep(20);
    };
    clients[0].send({ t: 'start' });
    await pump(440); // cuenta atrás de 6 s + margen
    assert.equal(m.phase, 'playing');
    m.asteroids = [];
    m.respawnTimer = -1e6;
    assert.equal(m.tacticalActive, false, 'ffa no es táctico ni en la Ciudadela');
    assert.deepEqual(m.covers, [], 'sin arquitectura en ffa');

    const p = m.getPlayer(welcome.id);
    Object.assign(p, { x: 600, y: 600, vx: 0, vy: 0, angle: 0, alive: true, hp: SHIP.maxHp, protectUntil: 0 });
    // Intención completa "de Ciudadela" por el cable: apuntado, strafe, humo,
    // rebote, esquiva y armas especiales.
    clients[0].send({
      t: 'input',
      seq: 1,
      aim: true,
      aimAngle: Math.PI,
      moveX: 1,
      moveY: -1,
      smoke: true,
      bounce: true,
      dash: 1,
      weapon: 'sniper',
      fire: false,
      rot: 0,
      thrust: false,
      boost: false,
      model: 'spectre',
    });
    await sleep(20);
    await pump(60);
    assert.equal(p.aiming, false, 'el apuntado no existe en ffa');
    assert.equal(m.smokes.length, 0, 'no se puede lanzar humo');
    assert.equal(p.bounceCd, 0, 'no se puede rebotar');
    assert.equal(p.dashCd, 0, 'no se puede esquivar');
    assert.equal(p.weapon, 'auto', 'sin pads ni modo táctico no hay armas especiales');
    assert.equal(p.ammoSniper, 0);
    assert.equal(Math.hypot(p.vx, p.vy), 0, 'sin strafe: la nave no se mueve sola');
    assert.equal(p.model, 'spectre', 'el modelo cosmético sí se aplica');

    const snap = await clients[1].waitFor((s) => s.t === 'snap' && s.tac?.ps.some((r) => r[0] === p.id && r[6] === 'spectre'));
    assert.equal(snap.tac.on, false);
    assert.deepEqual(snap.tac.cs, []);
    assert.deepEqual(snap.tac.wp, []);
    assert.deepEqual(snap.tac.sm, []);
  } finally {
    clients.forEach((c) => c.close());
    await server.close();
  }
});
