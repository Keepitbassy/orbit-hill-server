// Perfiles de mando. Los ids internos (`assteroids-*`) se conservan por
// compatibilidad con lo guardado en cada navegador; los nombres son los visibles.
export const GAMEPAD_PROFILES = Object.freeze([
  { id: 'citadel', label: 'Clásico', hint: 'Como una nave de Asteroids: stick izquierdo gira, RT acelera, R1 dispara. LT apunta con el stick derecho; sin LT, el stick derecho esquiva. A/✕ rebote · R3 humo · X/□ arma · Y/△ rescate.' },
  { id: 'assteroids-turn', label: 'Doble stick · girar', hint: 'Stick izquierdo te mueve en cualquier dirección; stick derecho gira la nave. RT dispara, LT apunta. LB impulsa; al soltar LB con dirección, esquivas.' },
  { id: 'assteroids-aim', label: 'Doble stick · apuntar', hint: 'Stick izquierdo te mueve en cualquier dirección; la nave mira hacia donde inclinas el stick derecho. RT dispara, LT apunta. LB impulsa; al soltar LB con dirección, esquivas.' },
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
  return p.hint + (p.id === 'citadel' ? '' : ' A/✕ humo · B/○ rebote · X/□ cambia arma · Y/△ rescate · R1 dispara el sniper si tienes munición. Cruceta: ← automático, → siguiente, ↓ sniper, ↑ lanzador.');
}
