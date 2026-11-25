# Orbit Hill

Shooter arcade 2D de naves para **hasta 8 jugadores por sala**, con estética vectorial neón,
asteroides destructibles que se fragmentan y **servidor Node autoritativo** por WebSocket.
Inspirado en los clásicos tipo *Asteroids*, con **cuatro modos** y powerups.

- Arena toroidal de tamaño seleccionable (sin bordes duros: se sale por un lado y se entra por el otro).
- **4 modos** elegibles por el anfitrión: **Rey de la colina**, **Combate por equipos**,
  **Todos contra todos** y **Arcade cooperativo**.
- Equipos **Cyan** y **Coral** en los modos por equipos, con **4 humanos por equipo** y 8 por sala.
- Los huecos se completan con **bots reemplazables** en los modos competitivos; el cooperativo
  **nunca** añade bots y admite de 1 a 8 aliados.
- Salas privadas por **código de 4 caracteres**.
- **Powerups autoritativos** que caen de algunas rocas destruidas a tiros: reparación, escudo,
  disparo rápido y triple disparo.
- Cada nave humana muestra su **plaza 1P…8P** (y `1P · TÚ` en la propia) al reaparecer.

## iPhone y controles táctiles

Abre el juego en Safari desde el iPhone. Los controles aparecen automáticamente en pantallas táctiles; también se pueden activar o desactivar con **Controles táctiles** en el menú. La preferencia se guarda por dispositivo/navegador.

- **Joystick izquierdo:** lados para girar, arriba para acelerar y abajo para frenar.
- **DISPARO:** mantener pulsado. **IMPULSO:** acelerar con el cooldown habitual. **FRENO:** frenar sin mover el joystick.
- Puedes girar, acelerar y disparar con varios dedos simultáneamente. Soltar, cancelar un toque, cambiar de app o girar el teléfono libera las entradas.
- **≡** abre la tabla; **Volver al juego** la cierra. **?** abre la ayuda. La partida multijugador continúa en ambos casos.
- Funciona en vertical y horizontal; horizontal ofrece una arena más amplia. Los botones respetan las zonas seguras de iPhone, los menús permiten desplazarse y los campos usan tamaño legible para evitar autozoom al escribir.
- El juego ocupa toda la superficie disponible: HUD y controles semitransparentes se superponen al campo. La cámara móvil sigue tu nave con zoom cercano (nave de al menos 18px CSS), mientras el minimapa muestra la arena, la colina y los pilotos. Una flecha indica la colina cuando queda fuera de la vista. La cámara cruza los bordes toroidales sin saltar por toda la arena y se recentra al reaparecer; las hitboxes y reglas no cambian. En computadora puedes alternar entre arena completa y cámara de seguimiento con zoom.
- Para ocultar las barras de Safari: **Compartir → Añadir a pantalla de inicio → Abrir como app** si aparece; después abre el icono de Orbit Hill. El juego incluye los metadatos de app web para iPhone. La barra del navegador no se puede eliminar desde el CSS del juego.

Para jugar desde el teléfono y una computadora en la misma Wi-Fi:

```sh
ORBIT_HILL_PORT=8789 npm run start:lan
```

Abre en Safari `http://IP-DE-TU-MAC:8789/` y comparte el código de sala. No uses `localhost` desde el iPhone: apuntaría al propio teléfono. La Mac debe permanecer encendida con el servidor abierto. En esta sesión se dejó disponible **http://192.168.1.69:8789/**; la IP puede cambiar al cambiar de red. La vista de computadora equivalente es **http://127.0.0.1:8789/**.

La adaptación es web y requiere conexión al servidor. Revisión de pantalla completa verificada en vistas 390×844 y 932×320 (altura reducida por barras del navegador). 220 pruebas automatizadas pasan, incluidas cobertura de cámara en ambas orientaciones, continuidad toroidal y múltiples punteros/cancelaciones. Pendiente validar esta revisión en un iPhone físico con Safari.

## Probar cámara, tamaños de mapa y colina móvil

La cámara es una preferencia de cada jugador: **Normal** muestra la arena completa y **Zoom** sigue la nave con minimapa. Puede cambiarse durante la partida y se guarda en ese navegador. El nivel de zoom permite comparar vistas lejanas y cercanas sin cambiar la física ni el tamaño real de las naves. Activar zoom en computadora no activa controles táctiles.

El anfitrión elige el tamaño de la sala antes de comenzar. Todos los jugadores de esa sala comparten el mismo mundo:

| Tamaño | Dimensiones |
|---|---|
| Clásico | 1800 × 1200 |
| Ampliado | 2400 × 1600 |
| Grande | 3000 × 2000 |
| Enorme | 3600 × 2400 |

Las nuevas salas creadas desde la interfaz proponen **Ampliado**. Puedes volver a Clásico para comparar con el juego original. Los cambios de tamaño se aplican entre partidas para evitar trasladar entidades durante una ronda.

En **Rey de la colina**, el anfitrión puede mantener la colina fija o moverla cada **30, 45, 60 o 90 segundos**; el valor propuesto es **45 s**. El servidor determina las posiciones y el tiempo restante. La próxima ubicación se anuncia durante los últimos cinco segundos y aparece en el minimapa. El contador solo avanza mientras se juega a este modo. Cambiar de cámara no afecta la colina ni las preferencias de otros jugadores.

Los otros modos conservan sus reglas y admiten los mismos tamaños. Los ajustes de la sala se conservan en la revancha.

## Modos de juego

| Modo | Jugadores | Objetivo | Bots |
|---|---|---|---|
| **Rey de la colina** (`koth`) | 2 equipos de 4 | Domina la colina sin rivales dentro hasta **100 puntos** | Sí, reemplazables |
| **Combate por equipos** (`tdm`) | 2 equipos de 4 | Suma **25 bajas de equipo** antes que el rival | Sí, reemplazables |
| **Todos contra todos** (`ffa`) | Hasta 8 pilotos, cada uno por su cuenta | Consigue **15 bajas** antes que nadie | Sí, cubren los huecos hasta 8 |
| **Arcade cooperativo** (`arcade`) | 1 a 8 aliados | Superad **5 oleadas** de asteroides | **Nunca** |

Notas de reglas:

- `koth`, `tdm` y `ffa` tienen límite de **6 minutos**; a tiempo agotado gana quien tenga más. En `arcade`
  no hay reloj.
- **`tdm` acumula los puntos por equipo**: cada baja de un rival suma 1 al equipo del autor en ese
  momento. El marcador **no se recalcula** desde los jugadores conectados, así que no se pierden
  puntos si el autor se desconecta ni se mueven si luego cambia de equipo.
- En **`ffa`** cada piloto es su propia facción: sin aliados y con inmunidad a tus propias balas
  y con **clasificación individual** en el panel de jugadores.
- En **`arcade`** todos son aliados y **el enemigo son las rocas**: los disparos entre naves no
  hacen daño. Hay una **reserva común de 12 reapariciones**; cuando se agota y no queda ninguna
  nave viva en pie (ni en cola), la partida se pierde y **no se reinicia sola**. Cada oleada es
  finita: las rocas no se repueblan por su cuenta.
- **Cambiar de modo**: solo el **anfitrión**, solo en la sala o al terminar la partida y siempre
  validado por el servidor (`no_eres_host`, `en_partida`, `modo_invalido`). El cambio recompone
  equipos, marcadores y buffs sin tirar las conexiones ni dejar naves de más.
- **Cambiar de equipo**: solo en la sala o al terminar (durante la cuenta atrás y la partida queda
  bloqueado, para que nadie mueva crédito de bajas después de disparar).

## Powerups

Son 100 % autoritativos: el cliente solo los ve, nunca los crea ni los recoge por su cuenta.

- Caen de **algunas rocas destruidas por disparos** (25 % de probabilidad), **no** al aparecer ni al
  fragmentarse. Como máximo hay **10 drops activos** y cada uno **caduca a los 18 s**.
- Se recogen por **proximidad toroidal** (radio 17) con la nave viva: se puede recoger un drop que
  está al otro lado del borde del mundo.
- Efectos: **reparación** (+40 de vida, tope 100), **escudo** (6 s, absorbe el daño),
  **disparo rápido** (8 s, cadencia 0.11 s, máx. 10 balas vivas) y **triple disparo** (8 s, 3 balas
  por disparo con apertura angular, máx. 12 balas vivas).
- Recoger un powerup del mismo tipo **refresca** su duración; nunca se acumula de forma infinita.
- Los buffs se **limpian al morir**, al cambiar de modo y al empezar una revancha.
- El HUD muestra cada buff con su **temporizador**, los drops llevan icono y color, y el tope global
  de balas (120) mantiene el snapshot dentro del presupuesto de red.
- **Cada bala conserva la identificación de su dueño**, y el color de la bala sale del dueño (en
  `ffa` el bit de bando no bastaría para distinguir a los ocho pilotos).

---

## 1. Requisitos

- **Node.js 22 o superior** (probado con 22.15.0). El proyecto usa el runner de tests integrado
  (`node --test`) y módulos ES nativos.
- npm 10 o superior.
- Un navegador de escritorio moderno con Canvas 2D y WebSocket (Chrome, Edge, Firefox o Safari).
- **Teclado o mando estándar** (DualSense/PS5, Xbox y compatibles). Sin controles táctiles.

## 2. Instalación

```bash
npm install --cache .npm-cache
```

- La caché de npm se guarda **dentro del proyecto** (`.npm-cache/`, ignorado por git).
- No se instala nada global ni se modifica la configuración del sistema.
- Única dependencia de ejecución: **`ws`**. El resto son módulos integrados de Node
  (`node:http`, `node:fs`, `node:path`, `node:url`, `node:test`).

## 3. Arranque local

La versión actualizada abierta en esta sesión está en **http://127.0.0.1:8788**. El puerto habitual 8787 conserva una instancia anterior. Para volver a usar el puerto de esta prueba: `ORBIT_HILL_PORT=8788 npm start`.


```bash
npm start
```

Servidor escuchando **solo en local** (bind por defecto `127.0.0.1`):

- Juego: **http://127.0.0.1:8787**
- Salud: http://127.0.0.1:8787/health

Abre el juego en el navegador, escribe tu nombre, elige equipo y pulsa **Crear sala**.

## 4. Acceso LAN (explícito)

Para jugar con otras personas en la misma red, arranca el servidor escuchando en todas las
interfaces:

```bash
npm run start:lan
```

Equivale a `ORBIT_HILL_HOST=0.0.0.0 npm start`. La consola imprime la línea `LAN:` con el
puerto a usar. Averigua la IP del anfitrión:

```bash
ipconfig getifaddr en0      # macOS (Wi-Fi)
hostname -I | awk '{print $1}'   # Linux
ipconfig                    # Windows
```

Los demás jugadores abren en su navegador:

```
http://<IP-del-anfitrión>:8787        p. ej.  http://192.168.1.42:8787
```

Notas para que la LAN funcione:

- Todos en la **misma red** y la misma URL con la IP del anfitrión (no `localhost`).
- Permitir conexiones entrantes a **Node** en el puerto **8787** (macOS: Ajustes → Red →
  Cortafuegos; Windows: permitir la app en el Firewall).
- Variables opcionales: `ORBIT_HILL_PORT` (por defecto 8787) y `ORBIT_HILL_HOST`.
- ⚠️ `start:lan` expone el juego **sin TLS ni autenticación** en tu red local. Úsalo solo en
  redes de confianza y nunca lo dejes publicado en internet.

## 5. Cómo jugar

1. **Crear sala**: en el menú eliges el **modo** y, si el modo usa equipos, tu bando. Recibes un
   código de 4 caracteres (por ejemplo `K7QP`). Compártelo.
2. **Unirse**: los demás escriben el código y pulsan *Unirse*. En modos por equipos, si el equipo
   pedido ya tiene 4 humanos el servidor te avisa para que elijas el otro; sin preferencia explícita,
   asigna uno con hueco. En `ffa` y `arcade` tu equipo no se pregunta: el servidor te da tu propia
   facción (o el bando aliado) sin imponerte nada.
3. Los equipos se muestran completos a 4 en los modos por equipos: los puestos libres son **bots**
   hasta que llega un humano. En `arcade` no hay bots: se entra hasta 8 personas.
4. El **anfitrión** (primer jugador) puede cambiar el modo en la sala y pulsa *Iniciar partida*:
   cuenta atrás de 3 s y comienza.
5. **Reglas de la colina** (`koth`): el círculo de la colina puntúa **solo si hay al menos una nave viva
   de un equipo dentro y ninguna del otro**. Si hay naves de ambos equipos, la colina está
   **disputada** y nadie puntúa. Se suman **2 puntos por segundo**.
6. **Victoria** (`koth`/`tdm`/`ffa`): alcanzar el objetivo o, al agotarse los 6 minutos, tener más
   (es posible el empate). En `arcade` se gana completando las **5 oleadas**.
7. **Muerte y respawn**: al morir reapareces a los 3 s en tu lado con **2.5 s de protección**
   (halo blanco; durante ese tiempo eres inmune). La protección **no se consume durante la cuenta
   atrás**: se reinicia entera al empezar a jugar. En `arcade` cada muerte gasta una de las
   **12 reapariciones comunes**.
8. **Indicadores de reaparición**: durante unos 3 s tras reaparecer, cada nave humana muestra su
   plaza estable (**1P**, **2P**… hasta **8P**); la tuya se marca como **`1P · TÚ`** para que te
   localices de un vistazo. Los bots no se numeran. Funciona al inicio de partida, en cada respawn y
   en las entradas tardías, y se deriva del estado del servidor (no depende de un evento puntual).
9. **Pausa final y revancha**: al terminar hay una tabla final (por equipos o clasificación
   individual, según el modo) y una votación de revancha por sala (el anfitrión puede forzarla).
   Tras 45 s, la sala vuelve al lobby.
10. **Desconexiones**: si alguien se cae en un modo competitivo, su puesto lo cubre un bot al
    instante; el cliente intenta reconectar por código si hay hueco. En `arcade` **no** se añaden
    bots: simplemente quedan menos aliados y la partida continúa.

## 6. Controles

| Acción | Teclas |
|---|---|
| Propulsión | `W` o `↑` |
| Freno / retro-empuje | `S` o `↓` |
| Rotar | `A` / `D` o `←` / `→` |
| Disparar | `Espacio` (cadencia 0.26 s, máx. 6 balas vivas) |
| Boost (1.5 s, cooldown 5 s) | `Shift` |
| Tabla de posiciones (mantener) | `Tab` |
| Ayuda | `H` |
| Silenciar sonido | `M` |
| Chat | `T` o `Enter` (enviar con `Enter`, salir con `Esc`) |

El HUD habla el idioma de cada modo: en `koth` muestra **CYAN** y **CORAL** con barras hacia 100 y
el estado de la colina; en `tdm`, **CYAN · BAJAS** y **CORAL · BAJAS** con barras hacia 25; en
`ffa`, **LÍDER** y **SEGUNDO** con barras hacia 15 y la clasificación individual del panel; y en
`arcade`, **PUNTOS** (compartidos, con barra de despeje de la oleada) y **OLEADA** (x/5), más la
**reserva de reapariciones**. También se ven tus **buffs con temporizador**, la vida, el cooldown de
boost, la lista de jugadores con K/D, el kill feed, partículas, sacudida de cámara y **sonido
sintetizado** con WebAudio (silenciable y persistente). La colina solo se dibuja en `koth`.

## 7. Arquitectura (breve)

```
public/            cliente (Canvas 2D, módulos ES, sin bundler)
  index.html       pantallas: menú, lobby, partida, pausa final, scoreboard, ayuda
  style.css        estética arcade neón
  js/main.js       bucle, bóveda de estado, input, predicción local de tu nave, HUD
  js/render.js     dibujo vectorial neón (naves, asteroides, colina, capas)
  js/net.js        WebSocket: envío de intenciones, ping, reconexión
  js/fx.js         partículas, anillos, sacudida, campo de estrellas
  js/audio.js      síntesis de sonido (WebAudio) con mute
shared/            código compartido por cliente y servidor
  constants.js     reglas en un único sitio (tamaños, daños, puntos, modos, powerups, límites)
  physics.js       física determinista (empuje, fricción, toro, balas, formas)
  rules.js         reglas puras (modos, captura, victoria, cupos, plazas, saneado de entradas)
  indicators.js    indicadores de reaparición 1P…8P / TÚ (puro, sin DOM)
server/            servidor autoritativo
  server.js        HTTP estático + WebSocket, heartbeat, validación y bucle a 60 Hz
  room.js          salas por código, modos, cupos, plazas humanas, bots reemplazables, revancha
  match.js         simulación de la partida (naves, balas, asteroides, colina, oleadas,
                   powerups, bot IA por modo)
  validate.js      token bucket de ritmo y parser de frames
  static.js        servidor de archivos confinado a public/ y shared/
test/              unitarios + integración (node --test)
```

Claves de diseño:

- **El servidor es la única autoridad.** El cliente solo envía *intenciones*
  (`rot`, `thrust`, `brake`, `fire`, `boost`, `seq`). Nunca envía posiciones, vida, puntos ni
  poder recoger powerups: si lo intenta, se descarta.
- Simulación a **60 Hz**; snapshots a **20 Hz** (2 Hz en lobby) y cliente con colchón de
  interpolación de ~95 ms. La nave propia se predice localmente con la **misma física compartida**
  y se corrige suavemente hacia el servidor.
- Un solo `Match` por sala con su propio `mode`: los **modos** comparten el motor y cambian reglas,
  objetivos, plantilla de bots y puntuación (la colina solo se simula en `koth`).
- **Límites**: payload máximo 2 KB, lista blanca de tipos de mensaje, token bucket de
  90 msg/s (ráfaga 140), cierre 1008 tras demasiados frames inválidos, saneado de nombre y chat,
  cadencia de disparo y 6 balas vivas por jugador (10 con disparo rápido, 12 con triple disparo)
  más un tope global de 120, boost con cooldown, 8 humanos por sala y 4 por equipo.
- **Presupuesto de red**: el snapshot se mantiene por debajo de **16 KB** (`NET.maxSnapshotBytes`);
  si un socket acumula más de 64 KB pendientes, el servidor descarta el envío antes que encolar
  (backpressure). El array de cada jugador conserva 15 campos y los datos de buffs viajan aparte,
  de forma compacta.
- **Aislamiento**: cada sala tiene su propia simulación y su propio canal; los mensajes y el chat
  no cruzan entre salas.
- Los asteroides se fragmentan (grande → 2 medianos → 2 pequeños por mediano) y regeneran hasta
  un objetivo estable en los modos competitivos; en `arcade` **no** hay repoblado automático, solo
  oleadas. La forma de cada roca se regenera en el cliente desde la semilla de la partida (no viaja
  por la red).

## 8. Pruebas

```bash
npm test                # unitarios + integración
npm run test:unit       # solo reglas/física/salas/validación
npm run test:integration
```

Resultado actual en este equipo (Node 22.15.0, macOS): **142 tests, 142 en verde, 0 fallos**
(~12,5 s en total).

Qué cubren (sin mocks del núcleo: se usa la simulación real):

- **Física**: envolvimiento toroidal, distancias con atajo, rotación, fricción, topes de
  velocidad normal y de boost, freno, balas (hereda velocidad, envejece, envuelve).
- **Reglas**: saneado de nombre/código/chat/input, ocupación de la colina, estados
  libre/dominada/disputada, puntuación (disputada no puntúa), condiciones de victoria y empate,
  cupos por equipo, modos válidos y **plazas humanas 1-8**.
- **Modos** (`test/unit/modes.test.js`): catálogo de los 4 modos, victoria por colina, por bajas de
  equipo y por bajas individuales, **regresión del marcador `tdm`** (el punto sobrevive a que el
  autor se desconecte o cambie de equipo), **daño aliado/enemigo por modo** (nadie en `arcade`, cualquier otro piloto en `ffa`, solo el rival en `koth`/`tdm`), `ffa` con facciones distintas y bots
  reemplazables, cooperativo sin bots y hasta 8 aliados, **oleadas finitas sin repoblado infinito**,
  **derrota por agotar la reserva** sin reinicio automático, cambio de modo y de equipo validados por
  el servidor fuera de partida y **protección de spawn que no se consume en la cuenta atrás**.
- **Powerups** (`test/unit/powerups.test.js`): solo caen de rocas destruidas **a tiros** (nunca al
  crearlas), probabilidad observada ≈ 25 % sobre 4000 rocas y tope de 10 activos, caducidad a los
  18 s, recogida por **proximidad toroidal** y descarte de naves caídas, efecto real de cada tipo
  (+40 con tope 100, escudo que absorbe daño, disparo rápido con recarga acortada, triple disparo
  con apertura angular), **límites del servidor** (balas vivas por buff y tope global de 120),
  **refresco de duración sin acumulación infinita**, limpieza de buffs al morir / cambiar de modo /
  revancha, identificación del **dueño de cada bala** en el snapshot, imposibilidad de inyectar
  powerups por mensajes del cliente y **snapshot más cargado dentro del presupuesto de 16 KB**.
- **Indicadores de reaparición** (`test/unit/indicators.test.js`): etiqueta `1P…8P` y `1P · TÚ` en la
  nave propia, numeración estable por plaza (reutiliza huecos, respeta el cupo, ignora bots), la
  insignia dura ~3 s, **no depende de eventos perdidos**, un flanco por respawn, **rearme en la
  transición cuenta atrás → jugar** (regresión de una cuenta atrás completa seguida de 3 s de
  etiqueta) y limpieza al cambiar de pantalla.
- **Partida (autoridad del servidor)**: cuenta atrás, 4 vs 4 con bots y reemplazo de bots,
  cadencia de disparo impuesta por el servidor, tope de balas vivas, fuego amigo desactivado,
  muerte a 4 impactos, respawn con protección, fragmentación de asteroides, colisión nave-roca,
  victoria por meta y por tiempo, estabilidad de 30 s sin NaN.
- **Validación**: token bucket, rechazo de JSON inválido, binario, arrays, mensajes gigantes y
  tipos desconocidos.
- **Salas**: 4 por equipo, 8 humanos máximo, noveno rechazado, bots que cubren bajas, cambio de
  equipo con cupo, relevo de anfitrión, chat saneado, **aislamiento total entre salas**,
  revancha por votos, códigos únicos.
- **Integración con 8 clientes WebSocket reales** (`test/integration/multiplayer.test.js`): creación
  y unión por código, equipos de 4, rechazo del noveno cliente (`sala_llena`) y del quinto del mismo
  equipo (`equipo_lleno`), colocado automático donde hay hueco, sala paralela aislada (roster, chat y
  estados separados), partida 4 vs 4 con bots de relleno, snapshots a los 8 clientes con ritmo
  correcto, inputs falsificados ignorados, límites de disparo y cierre 1008 ante abuso.
- **Integración cooperativa** (`test/integration/coop.test.js`): 8 humanos reales en `arcade`
  **sin ningún bot**, plazas 1-8 únicas en el roster, noveno rechazado, salida de un jugador **sin
  repoblado con bots** y **entrada tardía** que reutiliza la plaza liberada, hotel de partida con
  reserva y oleada publicadas en el snapshot, **rocas sin repoblado dentro de la oleada**, oleadas
  progresivas acotadas a 5, reserva que solo se gasta, snapshot más cargado por debajo del límite de
  red, **cambio de modo solo por el anfitrión** (y bloqueado en partida) y **aislamiento** entre dos
  salas con modos distintos.
- **Contrato cliente↔servidor**: todos los `id` que usa el cliente existen en el HTML, todos los
  `import` resuelven a archivos y nombres reales, el protocolo coincide en ambos lados (los tipos
  enviados se validan contra el propio conjunto del servidor) y ningún módulo del servidor importa
  dependencias no declaradas.
- **HTTP**: la página, el CSS, todos los módulos JS y `/health` se sirven correctamente; 404 y 403
  sin filtraciones; métodos distintos de GET/HEAD rechazados.

## 9. Limitaciones reales

- **No hay hosting público ni despliegue**: el servidor está pensado para local o LAN. No incluye
  TLS/WSS, proxy inverso ni endurecimiento para internet.
- **Sin cuentas, login ni matchmaking**: no hay usuarios, perfiles, rangos ni emparejamiento
  automático; solo salas por código. No hay base de datos: todo vive en memoria y **reiniciar el
  servidor borra las salas**.
- **Navegador de escritorio y teclado o mando estándar**. Se necesita teclado para escribir nombre/código de sala. Sin controles táctiles.
- **Reconexión limitada**: al reconectar se entra como jugador nuevo si hay hueco; no se recupera
  la identidad, estadísticas ni la posición anterior.
- **Un solo proceso Node**: no escala horizontalmente ni comparte estado entre instancias.
- **Anticheat básico**: la autoridad del servidor impide falsificar vida, puntos o posiciones y
  limita la cadencia de disparo y de mensajes, pero no impide automatizar entradas dentro de los
  límites permitidos.
- **Bots simples**: apuntan, se desvían a por powerups cercanos, persiguen la colina (en `koth`) y
  esquivan rocas de forma reactiva; no usan pathfinding ni coordinación de equipo. Solo existen en
  los modos competitivos.
- **Cooperativo sin bots**: en `arcade` la dificultad la marcan las oleadas, no los bots; jugar en
  solitario es posible pero exigente.
- **Audio dependiente del navegador**: WebAudio requiere un gesto del usuario y puede estar
  bloqueado o silenciado por la política del navegador o el sistema.
- **Latencia**: la experiencia ideal es LAN; en conexiones lentas la predicción local reduce la
  sensación de retraso, pero no elimina los errores de disparo.
- **Tamaño**: 8 humanos máximo por sala; 4 por equipo en los modos por equipos y hasta 8 a la vez en
  `ffa` y `arcade`. El snapshot tiene un tope de 16 KB con descarte por backpressure, así que en
  escenas extremas (todas las balas y drops a la vez) el servidor prioriza no encolar de más.

## 10. Estructura y comandos útiles

```bash
npm run start:lan   # LAN explícita (0.0.0.0:8787)
curl http://127.0.0.1:8787/health   # salas y jugadores activos
```

No se publica nada, no se usan credenciales y el proyecto no accede a recursos fuera de su
directorio. `node_modules/`, `.npm-cache/` y los temporales están en `.gitignore`.

## 11. Cómo continuar con este agente/modelo

Este proyecto se desarrolló en OpenCode con el agente y modelo:

- **Modelo**: `DeepSeek V4.1 Flash Free` (proveedor `opencode`).
- Sesión abierta en el directorio del proyecto, con el agente permitido para editar archivos
  y ejecutar comandos locales (`npm install`, `npm test`, `npm start`).

Para retomar el trabajo:

1. Abre esta carpeta en OpenCode y selecciona el agente **asteroids-deepseek** con el modelo
   **opencode/deepseek-v4.1-flash-free**. Para conservar el historial, retoma la sesión
   **Orbit Hill · DeepSeek · 4v4**; una sesión nueva leerá el proyecto pero no el historial anterior.
2. Pide cambios concretos, por ejemplo:
   - «Añade un modo de equipo libre 2 vs 2 sin bots.»
   - «Sube el límite de balas vivas a 8 y ajusta el test correspondiente.»
   - «Traduce el HUD al inglés manteniendo el español en los tests.»
3. Flujo recomendado en cada cambio: `npm test` (debe seguir en verde) y `npm start` para probar
   en el navegador. Los archivos de configuración `opencode.jsonc` y `.opencode/` **no deben
   modificarse**.

## Mandos PS5, Xbox y compatibles

Conecta el mando al ordenador por USB o emparéjalo desde los ajustes Bluetooth del sistema. Abre el juego, activa su pestaña y pulsa un botón para que el navegador detecte el mando. El menú y la ayuda muestran su estado; durante la partida aparece el tipo de mando junto a tus estadísticas. Se utiliza el mapeo estándar de Gamepad API: la compatibilidad depende del navegador y del sistema, no de una lista fija de marcas.

| Acción | PS5 / PlayStation | Xbox / estándar |
| --- | --- | --- |
| Girar / acelerar / frenar | Stick izquierdo o cruceta | Stick izquierdo o cruceta |
| Acelerar / frenar | R2 / L2 | RT / LT |
| Disparar | R1 o ✕ | RB o A |
| Impulso | L1 o ○ | LB o B |
| Tabla de jugadores (mantener) | Share / Create | View |
| Ayuda / iniciar desde la sala | Options | Menu |
| Silenciar | △ | Y |
| Navegar / confirmar en menús | Stick/cruceta y ✕ | Stick/cruceta y A |

Puedes alternar teclado y mando. Hay zona muerta para evitar drift; desconectar el mando deja sus controles neutros. Solo un jugador por navegador; cada participante usa su propio navegador. Un mando sin mapeo estándar muestra un aviso y no activa controles incorrectos. La entrada del mando se suspende al perder el foco o abrir la ayuda.

El navegador requiere **localhost/127.0.0.1 o HTTPS** para la Gamepad API. En una URL LAN con HTTP puede bloquearla; el juego muestra un aviso y permite seguir con teclado. No hace falta instalar complementos ni introducir credenciales. Los tests automatizados simulan datos de mandos, desconexiones y restricciones; la prueba física con tu mando sigue pendiente.

La sacudida de cámara se redujo un 90 % por evento, con máximo de 2 unidades (antes 26) y recuperación más rápida. Las muertes ajenas conservan partículas y sonido sin sacudir la cámara.
