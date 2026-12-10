// Perfiles de mando. Los ids internos (`assteroids-*`) se conservan por
// compatibilidad con lo guardado en cada navegador; los nombres son los visibles.
export const GAMEPAD_PROFILES = Object.freeze([
  { id: 'citadel', label: 'Clásico', hint: 'Stick izquierdo gira · RT/R2 acelera · RB/R1 dispara · LB/L1 o B/○ boost. En táctico, LT/L2 apunta y el stick derecho dirige la mira o esquiva · A/✕ rebota · R3 usa la habilidad · X/□ cambia arma · Y/△ rescata.' },
  { id: 'assteroids-turn', label: 'Doble stick · girar', hint: 'Stick izquierdo mueve · stick derecho gira. RT/R2 dispara · RB/R1 acelera · L3 boost (pulsa el stick izquierdo) · LT/L2 o R3 activa precisión · LB/L1 esquiva.' },
  { id: 'assteroids-aim', label: 'Doble stick · apuntar', hint: 'Stick izquierdo mueve · stick derecho orienta. RT/R2 dispara · RB/R1 acelera · L3 boost (pulsa el stick izquierdo) · LT/L2 o R3 activa precisión · LB/L1 esquiva.' },
]);
export const PROFILE_STORAGE_KEY = 'orbit-hill-gamepad-profile';
export function normalizeGamepadProfile(value) {
  return GAMEPAD_PROFILES.some(p => p.id === value) ? value : 'citadel';
}
export function gamepadProfile(value) {
  return GAMEPAD_PROFILES.find(p => p.id === normalizeGamepadProfile(value));
}
export function loadGamepadProfile(storage) {
  try { return normalizeGamepadProfile(storage?.getItem(PROFILE_STORAGE_KEY)); }
  catch { return 'citadel'; }
}
export function saveGamepadProfile(storage, value) {
  const profile = normalizeGamepadProfile(value);
  try { storage?.setItem(PROFILE_STORAGE_KEY, profile); } catch { /* private mode */ }
  return profile;
}
export function profileControls(value) {
  const p = gamepadProfile(value);
  return p.hint + ' Rifle táctico: mantén RT para cargar y suelta para disparar.' + (p.id === 'citadel' ? '' : ' A/✕ habilidad · B/○ rebote · X/□ cambia arma · Y/△ rescate. Cruceta: ← automático, → siguiente, ↓ rifle, ↑ lanzador.');
}
