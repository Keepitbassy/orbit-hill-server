// Orbit Hill — estadísticas de partida, MVP y premios.
//
// Todo se alimenta de lo que el servidor ya sabe: eventos (`death`, `revived`),
// el daño aplicado, el tiempo en la colina y la distancia de los tiros de
// francotirador. Al terminar la partida se calcula un resumen pequeño que
// viaja en el snapshot (`aw`) durante la pausa final.

export const MULTI_WINDOW = 4; // s entre bajas para encadenar doble/triple…

export function emptyStats() {
  return {
    kills: 0, deaths: 0, damage: 0, rescues: 0, hill: 0,
    longShot: 0, bestMulti: 0, bestStreak: 0,
    // estado interno (no viaja)
    streak: 0, multi: 0, lastKillAt: -Infinity,
  };
}

/** Puntuación MVP: bajas y objetivo pesan más que el daño; morir resta poco. */
export function mvpScore(s) {
  return Math.round(s.kills * 100 + s.damage * 0.6 + s.rescues * 150 + s.hill * 12 - s.deaths * 25);
}

const MULTI_LABEL = ['', '', 'Doble baja', 'Triple baja', 'Cuádruple baja', 'Masacre'];
export const multiLabel = (n) => MULTI_LABEL[Math.min(n, MULTI_LABEL.length - 1)] ?? 'Masacre';

/**
 * Resumen final. `players`: [{ id, name, team, bot, color }], `stats`: Map.
 * Devuelve { mvp, list: [{ k, id, n, c, v, label }], play } o null si no hubo
 * juego suficiente.
 */
export function computeAwards(players, stats, { mode } = {}) {
  const rows = players
    .map((p) => ({ p, s: stats.get(p.id) }))
    .filter((r) => r.s);
  if (!rows.length) return null;
  const who = (r) => ({ id: r.p.id, n: r.p.name, c: r.p.color, bot: !!r.p.bot });
  const best = (key, min = 1) => {
    let top = null;
    for (const r of rows) if (r.s[key] >= min && (!top || r.s[key] > top.s[key])) top = r;
    return top;
  };

  // MVP: mayor puntuación (desempate: más bajas, menos muertes).
  const ranked = rows
    .map((r) => ({ r, score: mvpScore(r.s) }))
    .sort((a, b) => b.score - a.score || b.r.s.kills - a.r.s.kills || a.r.s.deaths - b.r.s.deaths);
  const top = ranked[0];
  const mvp = top && (top.r.s.kills > 0 || top.r.s.damage > 0 || top.r.s.hill > 0 || top.r.s.rescues > 0)
    ? { ...who(top.r), score: top.score, kills: top.r.s.kills, deaths: top.r.s.deaths, damage: Math.round(top.r.s.damage), rescues: top.r.s.rescues, hill: Math.round(top.r.s.hill) }
    : null;

  const list = [];
  const add = (k, r, v, label) => { if (r) list.push({ k, ...who(r), v, label }); };
  const sniper = best('longShot', 1);
  add('sniper', sniper, Math.round(sniper?.s.longShot ?? 0), 'Francotirador del partido');
  const multi = best('bestMulti', 2);
  add('multi', multi, multi?.s.bestMulti ?? 0, multi ? multiLabel(multi.s.bestMulti) : '');
  const streak = best('bestStreak', 3);
  add('streak', streak, streak?.s.bestStreak ?? 0, 'Racha imparable');
  const rescue = best('rescues', 1);
  add('rescue', rescue, rescue?.s.rescues ?? 0, 'Ángel de la guarda');
  if (mode === 'koth') {
    const hill = best('hill', 5);
    add('hill', hill, Math.round(hill?.s.hill ?? 0), 'Rey de la colina');
  }
  const dmg = best('damage', 1);
  add('damage', dmg, Math.round(dmg?.s.damage ?? 0), 'Más daño');
  const magnet = best('deaths', 3);
  add('deaths', magnet, magnet?.s.deaths ?? 0, 'Imán de balas');

  // Jugada de la partida: la multibaja más grande, o el tiro más largo.
  let play = null;
  if (multi && multi.s.bestMulti >= 3) play = { k: 'multi', ...who(multi), v: multi.s.bestMulti, label: multiLabel(multi.s.bestMulti) };
  else if (sniper && sniper.s.longShot >= 900) play = { k: 'sniper', ...who(sniper), v: Math.round(sniper.s.longShot), label: 'Tiro larguísimo' };
  else if (multi) play = { k: 'multi', ...who(multi), v: multi.s.bestMulti, label: multiLabel(multi.s.bestMulti) };
  else if (sniper) play = { k: 'sniper', ...who(sniper), v: Math.round(sniper.s.longShot), label: 'Mejor tiro' };

  return { mvp, list, play };
}
