// Clases de nave: cambian CÓMO se vuela y se pelea, con diferencias moderadas
// (±15-35 %) y una sola cosa especial por clase. Solo en Rey de la colina y
// Combate por equipos (modos tácticos con esquiva y habilidades): Francotiradores,
// Knockout, Stocks, Caos, Todos contra todos y Arcade siguen siendo iguales
// para todos.

export const SHIP_CLASSES = Object.freeze({
  caza: Object.freeze({
    id: 'caza', label: 'Caza', short: 'Equilibrada',
    blurb: 'Equilibrada. Esquiva normal y humo para cubrir al equipo.',
    turn: 1, speed: 1, hp: 100, damage: 1, fireCd: 1, dashCd: 1,
    ability: 'smoke', dashIframes: false, look: 1,
  }),
  pesada: Object.freeze({
    id: 'pesada', label: 'Pesada', short: 'Aguanta y pega',
    blurb: 'Lenta y dura: más vida y balas que pegan más fuerte. Escudo frontal (botón del humo, G) que para las balas de frente 2 s. Su punto débil: los flancos.',
    turn: 0.8, speed: 0.86, hp: 130, damage: 1.3, fireCd: 1.15, dashCd: 1.3,
    ability: 'plasma', dashIframes: false, look: 1.16,
  }),
  ligera: Object.freeze({
    id: 'ligera', label: 'Ligera', short: 'Rápida y escurridiza',
    blurb: 'Rápida y frágil: dispara seguido pero pega poco. Su esquiva es más frecuente y atraviesa las balas.',
    turn: 1.15, speed: 1.13, hp: 80, damage: 0.8, fireCd: 0.72, dashCd: 0.75,
    ability: 'smoke', dashIframes: true, look: 0.88,
  }),
  francotiradora: Object.freeze({
    id: 'francotiradora', label: 'Artillera láser', short: 'Láser de carga',
    blurb: 'Dispara un láser que se carga: mantén el disparo para cargarlo (más largo y más daño) y suéltalo para disparar; cargada al máximo dispara sola. Mientras carga va más lenta. Poca vida.',
    turn: 0.92, speed: 0.97, hp: 90, damage: 1, fireCd: 1, dashCd: 1,
    ability: 'smoke', dashIframes: false, look: 0.96, charge: true,
  }),
  soporte: Object.freeze({
    id: 'soporte', label: 'Soporte', short: 'Cura y protege',
    blurb: 'Pega poco, pero su pulso (botón del humo, G) cura a los aliados cercanos, levanta a los derribados y empuja a los rivales.',
    turn: 1.05, speed: 1.03, hp: 100, damage: 0.8, fireCd: 1, dashCd: 1,
    ability: 'pulse', dashIframes: false, look: 1,
  }),
  canon: Object.freeze({
    id: 'canon', label: 'Cañón', short: 'Carga y suelta',
    blurb: 'Al tocar el disparo suelta balas pequeñas. Mantén para cargar una bola de energía (dos niveles) que se queda cargada hasta que sueltes; la carga completa atraviesa naves.',
    turn: 1, speed: 1, hp: 100, damage: 0.8, fireCd: 1, dashCd: 1,
    ability: 'smoke', dashIframes: false, look: 1.04, buster: true,
  }),
});

/**
 * Cañón (tipo Mega Man): bola de energía cargada. Nivel 1 a `levels[0]` s,
 * nivel 2 a `levels[1]` s; se queda cargada hasta soltar. El daño de la bola
 * es final (no pasa por el multiplicador de la clase).
 */
export const BUSTER = Object.freeze({
  levels: [0.55, 1.4],
  balls: [
    Object.freeze({ radius: 8, damage: 50, speed: 820, life: 1.1, pierce: false }),
    Object.freeze({ radius: 14, damage: 85, speed: 900, life: 1.2, pierce: true }),
  ],
  glowAfter: 0.2,
});

/** Nivel de la bola según los segundos cargados (0 = sin carga). */
export function busterLevel(seconds) {
  return seconds >= BUSTER.levels[1] ? 2 : seconds >= BUSTER.levels[0] ? 1 : 0;
}

/**
 * Láser cargado de la Francotiradora: carga mínima para un tiro rápido y
 * máxima a los `max` s (se dispara sola si se sigue manteniendo). La carga
 * reparte alcance y daño entre `len`/`damage` [mínimo, máximo].
 */
export const CHARGE_LASER = Object.freeze({
  min: 0.15, max: 0.95, len: [420, 1350], damage: [24, 90], slow: 0.6, recover: 0.3,
});

/** Pulso del Soporte. */
export const SUPPORT_PULSE = Object.freeze({ radius: 260, heal: 35, push: 520, cooldown: 10 });

/** Carga del láser (0-1) a partir de los segundos mantenidos. */
export function chargeFraction(seconds) {
  return Math.max(0, Math.min(1, (seconds - CHARGE_LASER.min) / (CHARGE_LASER.max - CHARGE_LASER.min)));
}

export const SHIP_CLASS_IDS = Object.freeze(Object.keys(SHIP_CLASSES));
export const SHIP_CLASS_DEFAULT = 'caza';
export const CLASS_MODES = Object.freeze(['koth', 'tdm']);

/** Escudo de plasma de la Pesada: bloquea las balas que llegan por delante. */
export const PLASMA_SHIELD = Object.freeze({ duration: 2, cooldown: 8, arc: 1.2 });

export function sanitizeShipClass(value) {
  return SHIP_CLASS_IDS.includes(value) ? value : SHIP_CLASS_DEFAULT;
}

/** ¿Las clases cuentan en este modo? (necesitan el perfil táctico). */
export function classesActive(mode, tactical = true) {
  return tactical === true && CLASS_MODES.includes(mode);
}

/** Clase efectiva: la elegida si el modo usa clases; si no, Caza. */
export function shipClassFor(id, mode, tactical = true, specialization, heavySpecialization) {
  const selected = classesActive(mode, tactical) ? sanitizeShipClass(id) : SHIP_CLASS_DEFAULT;
  if (selected === 'ligera' && specialization !== undefined) return LIGHT_SPECIALIZATIONS[sanitizeLightSpecialization(specialization)];
  if (selected === 'pesada' && heavySpecialization !== undefined) return HEAVY_SPECIALIZATIONS[sanitizeHeavySpecialization(heavySpecialization)];
  return SHIP_CLASSES[selected];
}

// Light specializations: legacy selection defaults to the validated Acrobat.
export const LIGHT_SPECIALIZATIONS = Object.freeze({
  acrobata: Object.freeze({ ...SHIP_CLASSES.ligera, specialization: 'acrobata', specializationLabel: 'Acróbata', dashCharges: 2 }),
  interceptora: Object.freeze({ ...SHIP_CLASSES.ligera, specialization: 'interceptora', specializationLabel: 'Interceptora', speed: 1.30, dashCharges: 1 }),
});

export function sanitizeLightSpecialization(value) {
  return value === 'interceptora' ? value : 'acrobata';
}

// Heavy variants. The legacy profile remains available as a compatibility baseline.
export const HEAVY_SPECIALIZATIONS = Object.freeze({
  guardiana: Object.freeze({ ...SHIP_CLASSES.pesada, specialization: 'guardiana', specializationLabel: 'Guardiana', blurb: '130 HP. Escudo frontal durante 3 s, recarga de 6 s.', shield: Object.freeze({ ...PLASMA_SHIELD, duration: 3, cooldown: 6 }) }),
  tanque: Object.freeze({ ...SHIP_CLASSES.pesada, specialization: 'tanque', specializationLabel: 'Tanque', blurb: '160 HP, velocidad 80%. Escudo frontal durante 2 s, recarga de 8 s.', hp: 160, speed: 0.80, shield: PLASMA_SHIELD }),
});
export function sanitizeHeavySpecialization(value) {
  return value === 'tanque' ? 'tanque' : 'guardiana';
}
