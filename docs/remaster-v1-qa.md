# Orbit Hill Remaster · Fase 1

## Probar la rama en Render

1. En el Dashboard abre **New → Web Service**, conecta `Keepitbassy/orbit-hill-server` y elige `experimental/visual-remaster-v1`. Dale un nombre propio, por ejemplo `orbit-hill-remaster-v1`. [Guía de Web Services](https://render.com/docs/web-services)
2. Usa **Node 22** (`NODE_VERSION=22`), la raíz del repositorio, `npm ci --omit=dev` como Build Command y `npm start` como Start Command. Usa `/health` como Health Check Path. El servicio escucha en el `PORT` que asigna Render. [Health checks](https://render.com/docs/health-checks)
3. Configura **Auto-Deploy → Off** para que las actualizaciones de la prueba sean manuales. Comprueba que el primer despliegue figure como **Live** y corresponda al commit experimental. Para un commit posterior de la misma rama, usa **Manual Deploy → Deploy latest commit** en este servicio. [Guía de despliegues](https://render.com/docs/deploys)
4. Abre el subdominio de prueba, verifica que `/health` devuelve `200` con `ok: true` y abre el juego en dos navegadores. Crea una sala en **Combate por equipos** o **Rey de la colina** y verifica que ambos clientes reciben el código y pueden empezar la ronda.

## Comprobación visual en partida

- Con una Guardiana en cada equipo, elige **Sala → Gráficos (solo este dispositivo) → Estilo de gráficos → Remasterizadas**. Repite desde **Controles (`H` o `?`)** durante la ronda y vuelve a entrar tras recargar para verificar la persistencia. En un navegador nuevo el valor inicial es **Clásicas**.
- Gira y dispara en las cuatro direcciones. La boca del cañón queda sobre el eje central del tiro. Comprueba el empuje normal, el boost, el escudo frontal, los impactos y el derribo con rescate. El arco debe rotar junto con el morro y las llamas deben salir de las tres toberas al propulsar.
- Alterna Tanque y otra especialización en la sala y repite la ronda. Comprueba ambos tipos de cámara y los zooms **Medio** y **Muy cerca**. En el inspector deben aparecer cuatro WebP en la carga inicial y las maniobras de combate deben usar los recursos ya cargados.

## Prueba de Neón táctico

1. Usa el servicio independiente `orbit-hill-remaster-v1`. Comprueba que está vinculado a `experimental/visual-remaster-v1`. Una vez publicado el commit de Neón en esa rama, selecciona **Manual Deploy → Deploy a specific commit** con su SHA en el servicio de prueba. Confirma que el despliegue figure como **Live**, que `/health` responda `200` con `ok: true` y que el selector muestre **Neón táctico**. [Desplegar un commit específico en Render](https://render.com/docs/deploys#deploying-a-specific-commit)
2. Crea una sala de **Combate por equipos** con Guardiana y Tanque. Intercambia Cyan y Coral para comprobar las cuatro variantes. Gira, dispara y acelera con las dos naves. La Guardiana tiene dos toberas y el Tanque tiene tres. Activa y deja vencer el escudo frontal de ambas naves. Comprueba que el arco gira con el casco y que solo se encienden los generadores mientras el escudo está activo. Repite con Precisión y Ráfaga para comprobar las capas de carga existentes.
3. Abre **Gráficos → Tamaño visual de los cascos** y cambia Guardiana y Tanque de forma independiente. Tanque empieza al 100 %. Revisa el giro con zoom **Medio** y **Muy cerca**. El casco debe girar alrededor del centro de su silueta, con el destello y la propulsión unidos a sus anclajes visuales. El disparo, la colisión y la protección conservan sus coordenadas de juego. En Neón, comprueba que el aro permanente y el triángulo blanco están ocultos y que aparecen el HUD, la retícula, la confirmación de impacto, el SOS y la insignia al reaparecer. Cambia de estilo y recarga para verificar que se recuerdan los ajustes.
4. En iPhone, repite la captura de rendimiento de abajo con Guardiana y Tanque y la misma configuración en todas las pasadas. Alterna **Clásicas → Neón táctico → Clásicas → Neón táctico**. Al elegir Neón, los PNG de 128 px se cargan antes que los de 256 px. Las Artilleras siguen precargando sus niveles WebP de 256 y 512 px. En **Network**, verifica que no vuelven a descargarse al girar, disparar o activar el escudo.

### Configuración de cascos y futuras naves grandes

`public/js/sprite-hulls.js` define cada casco por ancho y largo visuales, pivote y anclajes de propulsión, disparo y luces. Las texturas usan proa hacia arriba y coordenadas entre 0 y 1. En `public/assets/ships/neon/`, las subcarpetas `128` y `256` contienen `guardiana-cyan.png`, `guardiana-coral.png`, `tanque-cyan.png` y `tanque-coral.png`. Cada par de equipo comparte el canal alfa. Los WebP y las capas de carga corresponden a Precisión y Ráfaga.

El contorno y las luces de los generadores se preparan una vez durante la precarga. El combate dibuja los cascos y enciende la capa de luz con el estado real del escudo. El arco frontal usa trazos sin desenfoque en las dos Pesadas de Neón y la propulsión continúa en su propia capa.

Para incorporar una nave mayor, añade un perfil visual con sus propios tamaños y resoluciones, y proporciona su `appearanceId` en la vista de Canvas. El renderer selecciona la textura según el tamaño proyectado y amplía el margen de recorte con la huella del casco. Los datos de un futuro encuentro y su radio de colisión se pueden definir por separado.

### Fuentes de arte Neón

Los cascos de Precisión y Ráfaga se aislaron de la lámina de Artilleras con ImageGen. Guardiana y Tanque provienen de las vistas superiores de **Orbit Hill_ Guardian and Tank Concept Sheet.png**. Evalué recortes con ImageGen integrado. Para los PNG finales, aislé directamente los píxeles de la lámina con una máscara de transparencia, retiré el brillo externo y el escape visible, atenué las luces de los módulos y recoloreé los acentos del equipo. Las piezas metálicas de los generadores laterales de Guardiana forman parte de su silueta.

<details>
<summary>Indicaciones usadas en ImageGen</summary>

**Precisión**

> Asset extraction and clean-up for a transparent 2D Canvas game sprite. Extract ONLY the narrow Precisión fighter from the left of the original concept sheet. The small lower-left nose-up-right fighter in the second image is the in-game visual reference. Use the original left fighter hull artwork exactly, with its nose up, long central barrel with short exposed collar, pointed nacelles, broad swept rear fins, paired rear nozzles, paneled dark steel surfaces, all fine cyan interior channels, amber painted detail, and luminous cool white detail and outer edges. Preserve the original detailed silhouette, the wing sweep, spacing, proportions, individual panels, and line density. Keep the cabin visibly dark. Remove the grid, starfield, every label, the long beam at the barrel tip, all discharge sparks, all flames after the rear nozzles, and any overlay. Barrels and engines remain attached as hardware. Deliver one centered, symmetrical straight top view against a genuine transparent background. Keep the viewer-facing geometry and transparency clean. No text.

**Ráfaga**

> Asset extraction and clean-up for a transparent 2D Canvas game sprite. Extract ONLY the wide Ráfaga fighter from the right of the original concept sheet. The small lower-right red fighter in the second image is its in-game visual reference. Keep the original nose-up top-view drawing, completely detailed broad wing panels, the four distinct upper emitters and smaller wing emitters, central pointed cockpit, clustered triple main rear nozzle hardware and small wing nozzles, off-white luminous structural edges, coral inner lines, muted amber panels and dark steel surfaces. Keep its complete silhouette, exact wings, relative spacing and all fine mechanical panel lines. Erase the surroundings, lettering, grid, every flare above the emitters, every spark outside the hull, flames after each small and large nozzle, HUD elements, and background. The weapon emitters and nozzles themselves remain. Deliver one centered orthographic hull sprite with genuine transparency. No text.

**Guardiana**

> Use case: background-extraction for a 2D game sprite. Edit the supplied Orbit Hill heavy class concept sheet. Extract ONLY the original largest straight top-down Guardiana, on the left, approximately x=58–567 and y=183–580 in the 1672×941 sheet. Exact source design and paint, nose pointing up. Preserve the white rim and original dented steel plate inlays, exact panel seams, golden accents, slender central fuselage with pointed rear, two rear nozzle housings, and two circular side generators with their curved solid armored crescents. The crescent-shaped solid metal pieces and circular emitters are real hardware on this design, as shown by the component and small effect-free view. Keep them as dark plated hardware. The blue light outside them is an effect: remove all external shield fields, bloom, and blue haze. Keep the two dark cyan nozzle lips at the bottom, remove any exhaust beyond them. Keep all cockpit/round emitter lens and panel geometry, with restrained tinted lights and no external bloom. Precisely preserve the complete original silhouette and relative scale of every part. Remove absolutely all text, grid, borders, black sheet background, and other ships. Deliver only one centered original Guardiana against genuine transparent alpha, with a few pixels of free room on every side. This is an isolation of the existing pixel artwork, do not reinterpret or simplify the shape.

**Tanque**

> Use case: background-extraction for a 2D game sprite. Edit the supplied Orbit Hill heavy class concept sheet. Extract ONLY the original largest straight top-down Tanque on the right, approximately x=854–1349 and y=184–580 in the 1672×941 sheet. Use exactly the source geometry, clean white contour, black metal and red panels, and original textures. Keep the heavy trapezoidal armored wings, shoulder blocks with amber grills, recessed spine, prominent amber ribs, and three rear outlets exactly in their existing positions. Nose up, full width, full silhouette, all details. Retain amber apertures with readable ridges and metal housing. Remove all external bloom, exhaust flame or energy trails and keep a subdued inner colored lens inside the three nozzles. Do not add barrels, wings, marks, shields, or props. Strip the dark background, every line of text, grids and all other artwork. Deliver one centered isolated Tank silhouette and genuinely transparent alpha with a little free padding all around. This is the original image cut out, not a new design, no simplified shapes or substitutions.

</details>

## Rendimiento en iPhone físico

1. Abre la URL de prueba en Safari. Registra modelo, versión de iOS y orientación. Mantén la misma red y desactiva el modo de bajo consumo. En **Controles**, fija **Calidad Alta**, **60 FPS**, cámara de **Seguimiento** y zoom **Muy cerca**. Conecta el iPhone a la Mac y abre el Inspector web remoto. [Activar el Inspector web](https://webkit.org/web-inspector/enabling-web-inspector/)
2. Usa **Combate por equipos**, el mismo mapa y dos Guardiana, una por equipo. Si añades bots, repite con idéntico número y dificultad. En cada ronda sigue el mismo recorrido, con varias secuencias de disparo, impulso y escudo. Deja cinco segundos de calentamiento y registra 60 segundos de juego activo.
3. Haz dos pasadas por estilo en el orden **Clásicas → Remasterizadas → Clásicas → Remasterizadas**. Usa el fragmento de consola de abajo en cada pasada. En una comprobación aparte, abre el juego con la caché del inspector desactivada y confirma en **Network** que los cuatro WebP terminan de cargar antes de entrar en combate. Usa **Timelines → Frames** para localizar cualquier pausa visible. [Frames en Web Inspector](https://webkit.org/web-inspector/timelines-tab/)
4. Compara FPS efectivos, P95 entre dibujos y porcentaje de intervalos de al menos 33 ms. Como criterio de esta fase, la media de FPS de las dos pasadas remasterizadas no debería bajar más de un 5 % frente a Clásicas y su P95 medio no debería subir más de 2 ms. Registra también si hay descargas de los sprites durante la captura y si algún tirón coincide con la primera aparición de una Guardiana.

Pega el siguiente fragmento una vez por pasada mientras la ronda está activa. Mantén Safari en primer plano. El fragmento restaura el método de dibujo al terminar y mide llamadas de Canvas desde JavaScript. La vista **Frames** ayuda a revisar el tiempo de composición.

```js
(async () => {
  const { Renderer } = await import('/js/render.js');
  const original = Renderer.prototype.draw;
  const intervals = [];
  const drawTimes = [];
  let previous;
  let firstFrame;
  let style;

  Renderer.prototype.draw = function (view, options) {
    if (view.phase !== 'playing' || document.hidden) {
      previous = undefined;
      return original.call(this, view, options);
    }
    const start = performance.now();
    firstFrame ??= start;
    style ??= this.graphicsStyle;
    if (previous !== undefined) intervals.push(start - previous);
    previous = start;
    try {
      return original.call(this, view, options);
    } finally {
      drawTimes.push(performance.now() - start);
    }
  };

  try {
    await new Promise((resolve) => setTimeout(resolve, 60_000));
  } finally {
    Renderer.prototype.draw = original;
  }
  const seconds = intervals.reduce((sum, ms) => sum + ms, 0) / 1_000;
  if (seconds < 55) throw new Error('Repite la captura con la partida visible y activa durante 60 s.');
  const p95 = (values) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
  const requests = performance.getEntriesByType('resource').filter(({ name, startTime }) =>
    name.includes('/assets/ships/guardiana-') && startTime >= firstFrame);
  console.table([{
    style,
    activeSeconds: seconds.toFixed(1),
    fps: (intervals.length / seconds).toFixed(1),
    p95FrameMs: p95(intervals).toFixed(2),
    p95DrawMs: p95(drawTimes).toFixed(2),
    framesOver33msPct: (100 * intervals.filter((ms) => ms >= 33.3).length / intervals.length).toFixed(2),
    spriteRequests: requests.length,
  }]);
})();
```

## Arte de la Guardiana

Las cuatro texturas WebP de `public/assets/ships/` suman 80.846 bytes. Cyan y Coral comparten el recorte, el pivote y el canal alfa en cada resolución. El cañón central queda a 18,69 unidades del centro con el tamaño normal de la Guardiana. El disparo original nace a 19 unidades. El dibujo traslada el pivote al centro de la nave y hace coincidir la proa del sprite con el eje de vuelo.

Para definir Coral se usó el editor integrado de ImageGen con la siguiente indicación. El recorte y el color final de ambas variantes se aplicaron sobre el PNG adjunto.

> Precise object edit for an existing 2D Canvas game sprite, color reference for Guardiana's Coral team. Use the attached exact ship as the edit target. Repaint only the existing saturated blue armor insets and cyan-lit cockpit and position lamps to coral red (#ff705e highlights, warm deep coral red shadow) while preserving their luminance, bevels and worn textures. Keep the neutral metallic armor, orange hazard details, dark open exhaust apertures, shield marking, identical head-on orthographic top-down framing with the nose upward, bilateral geometry, dimensions, exact silhouette, and transparent background. No generated exterior glow, added thrust, projectiles, shield bubble, labels, text, or scenery. Deliver one clean transparent raster image.
