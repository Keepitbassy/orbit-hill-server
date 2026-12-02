// Sin distracciones al jugar en el celular: bloquea el zoom con dos dedos,
// el doble toque que acerca, la lupa/selección de texto y el menú de
// "Consultar / Copiar". Si iOS quedó con zoom, lo regresa a la normalidad.
// Los campos de texto (nombre, código de sala) siguen funcionando normal.
(() => {
  const doc = document;
  const root = doc.documentElement;
  const isField = (el) => !!el?.closest?.('input, textarea, select, [contenteditable="true"]');
  const playing = () => root.classList.contains('in-game');

  // Zoom con dos dedos (Safari): gesturestart/change son exclusivos de iOS.
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    doc.addEventListener(type, (e) => e.preventDefault(), { passive: false });
  }
  // Dos o más dedos moviéndose fuera de un campo = pellizco: no hacer zoom.
  doc.addEventListener('touchmove', (e) => {
    if (e.touches.length > 1 && !isField(e.target)) e.preventDefault();
    else if (e.scale !== undefined && e.scale !== 1) e.preventDefault();
  }, { passive: false });

  // Doble toque rápido = zoom en iOS. Solo se bloquea en partida o en los
  // controles, para no estorbar en los menús.
  let lastTap = 0;
  doc.addEventListener('touchend', (e) => {
    if (isField(e.target)) return;
    const now = e.timeStamp || Date.now();
    if (now - lastTap < 350 && (playing() || e.target?.closest?.('#touch-controls'))) e.preventDefault();
    lastTap = now;
  }, { passive: false });
  doc.addEventListener('dblclick', (e) => { if (!isField(e.target)) e.preventDefault(); }, { passive: false });

  // Presión larga: sin menú contextual ni selección de texto mientras se juega.
  doc.addEventListener('contextmenu', (e) => { if (playing() && !isField(e.target)) e.preventDefault(); });
  doc.addEventListener('selectstart', (e) => { if (playing() && !isField(e.target)) e.preventDefault(); });

  // Si el zoom ya se quedó puesto, al entrar o seguir en partida se restablece.
  const meta = doc.querySelector('meta[name="viewport"]');
  const base = meta?.getAttribute('content') || 'width=device-width, initial-scale=1';
  const locked = `${base.replace(/,?\s*(maximum-scale|minimum-scale|user-scalable)=[^,]*/g, '')}, maximum-scale=1, user-scalable=no`;
  let resetting = false;
  const resetZoom = () => {
    const vv = window.visualViewport;
    if (!meta || !vv || resetting || vv.scale <= 1.01) return;
    resetting = true;
    meta.setAttribute('content', `${locked}, minimum-scale=1`);
    setTimeout(() => { meta.setAttribute('content', locked); resetting = false; }, 300);
  };
  meta?.setAttribute('content', locked);
  window.visualViewport?.addEventListener('resize', () => { if (playing()) resetZoom(); });
  new MutationObserver(() => { if (playing()) resetZoom(); })
    .observe(root, { attributes: true, attributeFilter: ['class'] });
})();
