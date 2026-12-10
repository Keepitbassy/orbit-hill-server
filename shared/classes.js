// Clases de nave: cambian CÓMO se vuela y se pelea, con diferencias moderadas
// (±15-35 %) y una sola cosa especial por clase. Solo en Rey de la colina y
// Combate por equipos (modos tácticos con esquiva y habilidades): Francotiradores,
// Knockout, Stocks, Caos, Todos contra todos y Arcade siguen siendo iguales
// para todos.

/**
 * Cañón: bola de energía de dos niveles. Se queda cargada hasta soltar.
 * El daño de la bola es final y no pasa por el multiplicador de clase.
 */
export const BUSTER = Object.freeze({
  levels: Object.freeze([0.55, 1.4]),
  balls: Object.freeze([
    Object.freeze({ radius: 8, damage: 50, speed: 820, life: 1.1, pierce: false }),
    Object.freeze({ radius: 14, damage: 85, speed: 900, life: 1.2, pierce: true }),
  ]),
  glowAfter: 0.2,
});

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
    blurb: 'Pega poco, pero su pulso (botón del humo, G) cura a los aliados cercanos, levanta a un derribado con línea libre y empuja a los rivales.',
    turn: 1.05, speed: 1.03, hp: 100, damage: 0.8, fireCd: 1, dashCd: 1,
    ability: 'pulse', dashIframes: false, look: 1,
  }),
  canon: Object.freeze({
    id: 'canon', label: 'Cañón', short: 'Carga y suelta',
    blurb: 'Al tocar el disparo suelta balas pequeñas. Mantén para cargar una bola de energía (dos niveles) que se queda cargada hasta que sueltes; la carga completa atraviesa naves.',
    turn: 1, speed: 1, hp: 100, damage: 0.8, fireCd: 1, dashCd: 1,
    ability: 'smoke', dashIframes: false, look: 1.04, buster: BUSTER,
  }),
});

/**
 * Láser cargado de la Francotiradora: carga mínima para un tiro rápido y
 * máxima a los `max` s (se dispara sola si se sigue manteniendo). La carga
 * reparte alcance y daño entre `len`/`damage` [mínimo, máximo].
 */
export const CHARGE_LASER = Object.freeze({
  min: 0.15, max: 0.95, len: Object.freeze([420, 1350]), damage: Object.freeze([24, 85]), slow: 0.6, recover: 0.3,
});

/** Pulso del Soporte. */
export const SUPPORT_PULSE = Object.freeze({ radius: 260, heal: 35, push: 520, cooldown: 10 });

/** Carga del láser (0-1) a partir de los segundos mantenidos. */
export function chargeFraction(seconds, laser = CHARGE_LASER) {
  return Math.max(0, Math.min(1, (seconds - laser.min) / (laser.max - laser.min)));
}

export function laserRange(laser, charge) {
  return laser.len[0] + (laser.len[1] - laser.len[0]) * charge;
}

/** Nivel de la bola según los segundos mantenidos. */
export function busterLevel(seconds, buster = BUSTER) {
  const [half, full] = buster.levels;
  return seconds >= full ? 2 : seconds >= half ? 1 : 0;
}

/** Nivel según la fracción de carga que el servidor publica con dos decimales. */
export function busterSnapshotLevel(charge, buster) {
  const [half, full] = buster.levels;
  return charge >= 1 ? 2 : charge >= Math.round(100 * half / full) / 100 ? 1 : 0;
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
export function shipClassFor(id, mode, tactical = true, specialization, heavySpecialization, laserSpecialization, supportSpecialization, cannonSpecialization, fighterSpecialization) {
  if (!classesActive(mode, tactical)) return SHIP_CLASSES[SHIP_CLASS_DEFAULT];
  const selected = sanitizeShipClass(id);
  if (selected === 'ligera' && specialization !== undefined) return LIGHT_SPECIALIZATIONS[sanitizeLightSpecialization(specialization)];
  if (selected === 'pesada' && heavySpecialization !== undefined) return HEAVY_SPECIALIZATIONS[sanitizeHeavySpecialization(heavySpecialization)];
  if (selected === 'francotiradora') return LASER_SPECIALIZATIONS[sanitizeLaserSpecialization(laserSpecialization)];
  if (selected === 'soporte') return SUPPORT_SPECIALIZATIONS[sanitizeSupportSpecialization(supportSpecialization)];
  if (selected === 'canon') return CANNON_SPECIALIZATIONS[sanitizeCannonSpecialization(cannonSpecialization)];
  if (selected === 'caza') return FIGHTER_SPECIALIZATIONS[sanitizeFighterSpecialization(fighterSpecialization)];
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
  guardiana: Object.freeze({ ...SHIP_CLASSES.pesada, specialization: 'guardiana', specializationLabel: 'Guardiana', blurb: '130 HP, velocidad 86%. Escudo frontal durante 3 s, recarga de 6 s.', shield: Object.freeze({ ...PLASMA_SHIELD, duration: 3, cooldown: 6 }) }),
  tanque: Object.freeze({ ...SHIP_CLASSES.pesada, specialization: 'tanque', specializationLabel: 'Tanque', blurb: '160 HP, velocidad 80%. Escudo frontal durante 2 s, recarga de 8 s.', hp: 160, speed: 0.80, shield: PLASMA_SHIELD }),
});
export function sanitizeHeavySpecialization(value) {
  return value === 'tanque' ? 'tanque' : 'guardiana';
}

export const LASER_SPECIALIZATIONS = Object.freeze({
  precision: Object.freeze({
    ...SHIP_CLASSES.francotiradora,
    specialization: 'precision', specializationLabel: 'Precisión',
    blurb: '90 HP. Carga máxima en 0,95 s, hasta 85 de daño y 1350 de alcance. Suelta para disparar antes.',
    laser: CHARGE_LASER,
  }),
  rafaga: Object.freeze({
    ...SHIP_CLASSES.francotiradora,
    specialization: 'rafaga', specializationLabel: 'Ráfaga',
    blurb: '90 HP. Carga máxima en 0,55 s, hasta 58 de daño y 880 de alcance. Conserva más velocidad al cargar.',
    laser: Object.freeze({
      min: 0.10, max: 0.55, len: Object.freeze([340, 880]), damage: Object.freeze([20, 58]), slow: 0.75, recover: 0.24,
    }),
  }),
});

export function sanitizeLaserSpecialization(value) {
  return value === 'rafaga' ? 'rafaga' : 'precision';
}

export const SUPPORT_SPECIALIZATIONS = Object.freeze({
  sanadora: Object.freeze({
    ...SHIP_CLASSES.soporte,
    specialization: 'sanadora', specializationLabel: 'Sanadora',
    blurb: 'El pulso cura 35 HP por aliado vivo y levanta al derribado más cercano con línea libre. Radio de 260 y recarga de 10 s.',
    pulse: SUPPORT_PULSE,
  }),
  repulsora: Object.freeze({
    ...SHIP_CLASSES.soporte,
    specialization: 'repulsora', specializationLabel: 'Repulsora',
    blurb: 'El pulso empuja más fuerte, cura 20 HP por aliado vivo y levanta al derribado más cercano con línea libre. Radio de 320 y recarga de 12 s.',
    pulse: Object.freeze({ ...SUPPORT_PULSE, radius: 320, heal: 20, push: 660, cooldown: 12 }),
  }),
});

export function sanitizeSupportSpecialization(value) {
  return value === 'repulsora' ? 'repulsora' : 'sanadora';
}

export const CANNON_SPECIALIZATIONS = Object.freeze({
  perforante: Object.freeze({
    ...SHIP_CLASSES.canon,
    specialization: 'perforante', specializationLabel: 'Perforante',
    blurb: 'Bola mediana en 0,55 s: 50 de daño. Carga máxima en 1,4 s: 85 de daño y atraviesa naves. Suelta para disparar.',
  }),
  carga_rapida: Object.freeze({
    ...SHIP_CLASSES.canon,
    specialization: 'carga_rapida', specializationLabel: 'Carga rápida',
    blurb: 'Bola mediana en 0,32 s: 38 de daño. Carga máxima en 0,85 s: 66 de daño. La bola se detiene en la primera nave.',
    buster: Object.freeze({
      ...BUSTER,
      levels: Object.freeze([0.32, 0.85]),
      glowAfter: 0.12,
      balls: Object.freeze([
        Object.freeze({ ...BUSTER.balls[0], damage: 38 }),
        Object.freeze({ ...BUSTER.balls[1], damage: 66, pierce: false }),
      ]),
    }),
  }),
});

export function sanitizeCannonSpecialization(value) {
  return value === 'carga_rapida' ? 'carga_rapida' : 'perforante';
}

export const FIGHTER_SPECIALIZATIONS = Object.freeze({
  equilibrada: Object.freeze({
    ...SHIP_CLASSES.caza,
    specialization: 'equilibrada', specializationLabel: 'Equilibrada',
    blurb: '100 HP. Lleva hasta dos cargas de humo. El impulso recarga en 5 s.',
  }),
  vanguardia: Object.freeze({
    ...SHIP_CLASSES.caza,
    specialization: 'vanguardia', specializationLabel: 'Vanguardia',
    blurb: '100 HP. El impulso recarga en 3,5 s. Lleva una carga de humo y puede reponerla en el mapa.',
    boostCooldown: 3.5,
    smokeCapacity: 1,
  }),
});

export function sanitizeFighterSpecialization(value) {
  return value === 'vanguardia' ? 'vanguardia' : 'equilibrada';
}
