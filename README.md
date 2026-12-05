# Orbit Hill v0.11.0 — Revisión completa: claridad, controles y ayudas para empezar

Combate de naves estilo Asteroids en el navegador: 8 modos, hasta 8 pilotos,
bots, modo TV (pantalla grande + celulares o mandos) y servidor autoritativo
(Node + WebSocket). Se juega con teclado y ratón, mando (PS/Xbox) o pantalla táctil.

## Para empezar
1. Escribe tu nombre y elige nave (todas rinden igual).
2. Elige un modo: **Todos contra todos** es el más sencillo para la primera vez.
3. **Crear sala** y comparte el enlace (🔗) o el código. Los lugares libres se llenan con bots
   (dificultad **Fácil** por defecto; el anfitrión puede subirla).

## Novedades v0.11.0
- **Asistencia de puntería** (Ajustes → Puntería, activada por defecto): si un enemigo está
  casi en la línea del morro, el disparo se corrige un poco hacia él.
- **Dificultad de bots** Fácil / Normal / Difícil (Fácil por defecto).
- **Celular en modos tácticos**: botones ESQUIVA (hacia donde inclinas la palanca), HUMO y
  RESCATE. Antes, desde el celular no se podía rescatar a un compañero derribado.
- **Barrel roll arreglado**: en Francotiradores, Knockout y Stocks la esquiva (Q/E, mando o
  botón ESQUIVA) no llegaba al servidor desde ningún dispositivo.
- Con un mando conectado, el teclado conserva 1-4 para cambiar de arma y el táctil sigue
  disparando y girando.
- Palanca táctil flotante, interruptor AUTO (disparo automático), sin zoom ni selección de
  texto al jugar, mira guía tenue delante de la nave.
- Red: giro sin "retroceso" y naves sin predicción dibujadas con el reloj del servidor.
- Textos de modos y reglas reescritos (sin teclas ni datos viejos), etiqueta "Para empezar",
  perfiles de mando con nombres claros (Clásico / Doble stick · girar / Doble stick · apuntar),
  mapa y opciones plegados en el inicio, HUD de escritorio sin solapes (los volúmenes viven en
  Ajustes) y pista de controles que se desvanece a los 20 s.
- Limpieza: código sin uso y `public/config.js` eliminados.

## Historial

# Orbit Hill v0.10.0 — Modo local, sniper nuevo y premios

- **Modo TV** (`/?tv`): una pantalla grande muestra la arena completa; los celulares entran por **QR** y se vuelven mando a pantalla completa (👁 cambia a ver el juego). Los gamepads de esa computadora se unen con ✕/A (perfil Assteroids · Giro) y la pantalla también puede jugar con teclado y ratón sin dejar de ser anfitriona.
- **Todo con mando**: menús en 4 direcciones (cruceta o stick), listas, casillas y deslizadores; Start inicia, abre los ajustes en partida y fuerza la revancha; los pilotos con mando votan la revancha con ✕/A.
- **Formato de sala** 1v1 a 4v4 (2 a 8 pilotos en todos contra todos), con o sin bots, y **+ Caos** para mezclar las reglas de Caos Orbital en otros modos.
- **Sniper hitscan**: al apuntar, la mira sale de la nave y se aleja; el tiro llega al instante hasta ella (una línea) y apuntando es *one shot, one kill*. Sin apuntar llega igual de lejos con daño de cadera. Apuntando, la nave gira más lento (y con stick, muy lento).
- **Encontrar tu nave**: faro de anillos + flecha al reaparecer o al quedarte quieto, aro de color en las naves humanas y colores de piloto con más contraste.
- **Presentación de equipos** (estilo CoD/Gears) durante la cuenta atrás de 6 s, y **MVP, premios y jugada de la partida** al final; anuncios en vivo de multibajas, rachas y tiros larguísimos.
- La nave elegida se ve en todos los modos; esquiva 360° con el stick derecho (perfil Ciudadela); escopeta de plasma más rápida con el mismo alcance.

# Orbit Hill v0.6.0 — Arcade 2.0

El **Arcade cooperativo** (1-8 pilotos) pasa a ser una campaña completa:

- **3 sectores × 5 oleadas.** La 5.ª de cada sector es un **jefe**. Vencerlo da +2 reapariciones comunes y tres cápsulas doradas.
- **Seis enemigos** que se desbloquean poco a poco: **Dron** (persigue y se estrella), **Cañonera** (guarda distancia y dispara ráfagas), **Kamikaze** (avisa con una línea y embiste explotando), **Minador** (siembra minas que se pueden disparar), **Divisor** (suelta tres drones al morir) y **Escudero** (protege a los enemigos de su aura: elimínalo primero).
- **Tres jefes con fases:**
  1. **Coloso de Roca:** casco inmune con tres puntos débiles brillantes; lanza fragmentos y, desde la fase 2, embiste.
  2. **Nave Nodriza:** cuatro torretas (mientras vivan, el casco recibe la mitad de daño), lanza drones y kamikazes; en la fase 3 dispara un láser giratorio con aviso previo.
  3. **Núcleo Gemelo:** dos núcleos unidos por un rayo dañino; si cae uno, tienes 3 s para rematar el otro o revive.
- **Todo el arsenal de Caos** (láser, Nova, agujero negro, cadena, cuchillas, ariete, señuelos…) funciona contra enemigos y **nunca daña a compañeros**. Sin trampas ni bomba caliente.
- **Cápsulas cooperativas:** Pulso de rescate (revive a todo el equipo), Escudo de equipo y Reaparición extra.
- **Mejoras:** tras las oleadas 2 y 4 de cada sector y tras cada jefe, cada piloto elige 1 de 3 (Calibre, Cadencia, Blindaje, Motores, Cuchilla fija, Imán; hasta nivel 3). Teclas 1-3, clic/toque o mando (X·Y·B); si no eliges, se elige sola.
- **Combo:** bajas encadenadas multiplican los puntos hasta ×5.
- **Escala con el equipo:** más enemigos (+35 %) y más vida de jefe (+50 %) por piloto extra.
- **Modo infinito** (casilla del anfitrión en la sala): tras el jefe final la partida sigue con jefes en ciclo y dificultad creciente; caer en infinito cuenta como victoria con tu récord de oleada.

Valores en `shared/arcade2.js`; lógica del servidor en `server/arcade2.js`.

# Orbit Hill · Caos Orbital v0.5.0 — caos total

**Ritmo**
- Protección al aparecer de 1,2 s en Caos, y se pierde en cuanto disparas.
- Cada vida empieza con un buff aleatorio de 3 s (rápido, triple, sobremarcha, láser, rebotador o guiado).
- **Último minuto:** rótulo, música más rápida y el doble de cápsulas.

**Seis cápsulas nuevas**
- **Cadena eléctrica (ϟ):** los impactos saltan a 2 rivales cercanos.
- **Cuchillas orbitales (✲):** tres cuchillas giran alrededor de tu nave y cortan al contacto.
- **Ariete (▶):** embiste naves (daño y empuje) y atraviesa rocas sin recibir daño.
- **Señuelo (◇):** dos hologramas tuyos; engañan a los bots y absorben un disparo.
- **Granada gravitatoria (⇄):** invierte los controles de los rivales del área durante 3 s.
- **Bomba caliente (●, trampa):** 5 s de mecha; pásala tocando a un rival. Si estalla, la baja es de quien te la pasó.

**Cuatro mapas nuevos** (en el selector de mapa)
- **Arena de rebote:** pilares de neón indestructibles que te despiden.
- **Vórtice central:** pozo gravitatorio en el centro; las mejores cápsulas (y doradas) caen cerca del núcleo.
- **Campo a la deriva:** el doble de rocas y muros que cambian cada 45 s (aviso 3 s antes).
- **Arena que se encoge:** la zona segura se cierra en oleadas y se reabre; fuera pierdes casco.

**Aspecto:** estelas del color de tu arma, “+1” flotante en cada baja, destellos con Nova, bomba y granada, rayos de la cadena y **baja final a cámara lenta**.

**Pulido:** los bots esquivan bien las rocas (antes solo miraban la primera cercana), huyen de agujeros negros y de la zona; persiguen señuelos. La sala oculta los ajustes que el modo no usa, Q/E se llama esquiva en todas partes y el bot «Nova» pasa a llamarse «Lyra».

# Orbit Hill · Caos Orbital v0.4.0 — ritmo de caos

Caos Orbital gana ritmo propio:

- **Cápsulas ponderadas:** lo divertido (rápido, triple, láser, ráfaga, Rebotador…) sale mucho más que la reparación; las trampas (EMP y carga volátil) son raras.
- **Cápsulas doradas (7 %):** el mismo efecto con el **doble de duración** y +35 de casco. Se reconocen por el oro y los destellos giratorios. Las trampas nunca salen doradas.
- **Pico de Energía:** cada 60 s de juego, 10 s en los que **todas** las cápsulas son doradas (también las que ya estaban en el mapa) y caen mucho más a menudo. El HUD muestra la cuenta atrás y la pantalla se enmarca en dorado.
- **Rachas y recompensa:** a las 3 bajas sin caer la nave brilla; a las 5 se convierte en **la recompensa** (corona y marca en el minimapa) y quien la derribe suma **una baja extra**. Rótulos de **¡DOBLE! / ¡TRIPLE! / ¡MASACRE!** para bajas encadenadas en 3,2 s.
- **Rebotador** (nueva cápsula, verde): balas que rebotan hasta 3 veces en las coberturas sin dañarlas.
- **Agujero negro** (nueva cápsula, violeta): un orbe lento que abre un vórtice de 2,4 s; atrae naves rivales, balas y cápsulas, daña en el núcleo y estalla al colapsar. Nunca afecta a su dueño.
- Respawn seguro: se aparece lejos de los rivales y fuera de coberturas y rocas.
- Arreglo visual: la orbe Nova, las minas, el láser y los guiados ya se dibujan con su aspecto propio (antes salían como balas normales).

Todos los valores están en `shared/constants.js` (`CHAOS`, `CHAOS_DROP_WEIGHTS`).

# Orbit Hill · Caos Orbital ampliado + paquete de sonidos v0.3.1

El botón **♫+ Paquete de sonidos** aparece desde la portada (y el botón compacto **♫+** durante la partida): asigna archivos WAV, MP3 u OGG (máximo 8 MB) a disparos, Nova, explosiones, pickups, Blink, motor, boost, daño, escudo, victoria, derrota, menú y música. Cada navegador guarda su propio paquete localmente; los archivos nunca se suben al servidor ni se comparten automáticamente por LAN.

La mezcla de audio ahora tiene controles independientes de **FX** y **música**, guardados en el navegador. La banda sonora sintetizada cambia de ritmo en Caos Orbital y gana brillo conforme sube el líder; Nova, Blink, láser, guiados, plasma, explosiones y propulsores tienen firmas sonoras diferenciadas. No requiere descargas ni recursos externos.

**Caos Orbital** ahora es bastante más intenso: hay más cápsulas simultáneas y aparecen con mayor frecuencia. Se suman el **Cañón Nova** (orbe lento que estalla en un área enorme) y el **Motor de Salto** (teletransporte hacia el morro con un breve escudo). El Arsenal de Prueba también rota por Nova, además de láser, pesada, guiados, minas, ráfaga, sniper, boomer y plasma.

Esta versión añade cinco naves cosméticas originales inspiradas en cazas espaciales clásicos: Ala Estelar, Interceptor Negro, Cazador Flecha, Lobo Eclipse y Prisma Alada. Son homenajes propios, sin imágenes externas ni marcas registradas; todas comparten exactamente las mismas estadísticas. Conserva el dash cancelable sin cooldown y su fuerza reducida un 20%.

Abrir http://127.0.0.1:8799/ con el servidor encendido. La versión anterior de prueba sigue en 8798.

Esta versión añade **Asteroids clásico** y **Stocks**. Stocks permite elegir 1, 3, 5 o 7 vidas por piloto: las balas son puntos, cada impacto consume un stock y aplica retroceso; al agotarlos no hay reaparición. Cada 20 segundos aparece un **Super Núcleo** destruible: quien lo rompe obtiene escudo, disparo rápido y triple disparo durante 10 segundos.

Nueva prueba: cada activación de evasión reemplaza inmediatamente el dash activo y su dirección. Fuerza reducida un 20% (520 → 416), sin cooldown. Las pulsaciones se retienen hasta transmitirse y se capturan entre ticks; blur/menús cancelan pendientes. Se mantienen los perfiles y controles anteriores: Assteroids = dirección con LS y soltar LB; teclado = Q/E. Zoom y tamaño conservan sus valores por defecto.

La versión anterior de dash cancelable se conserva en http://127.0.0.1:8797/; la versión previa sin cooldown sigue en 8796.

# Cambios heredados de la prueba de evasión

Revisión para **PC/laptop y mando**, inspirada en la distribución de Jacinto: patio superior, pabellón central, rutas laterales, jardín/reactor y balcones. Las salas nuevas mantienen **0 s de cooldown de evasión**.

## Prueba de movimiento

La evasión se puede volver a activar inmediatamente, incluso durante un impulso activo. No se acumula velocidad de forma ilimitada. Mantener Q/E o el stick de evasión encadena impulsos de duración normal, sin espera entre ellos; no reinicia el impulso en cada tick ni produce efectos 60 veces por segundo.

En los perfiles Assteroids, mantén LB/L1 para propulsar y suéltalo con una dirección del stick izquierdo para evadir. Puedes repetir la maniobra cuantas veces quieras. También puedes cambiar entre Assteroids · Giro y Assteroids · Apuntar en la portada o en Controles.

Solo cambia la espera de la **evasión**. Boost, rebote junto a cobertura, humo, armas, colisiones, daño y rescates conservan sus reglas. No hay invulnerabilidad adicional. La cámara, el zoom y el tamaño de mapa conservan sus valores.

El cooldown lo decide el servidor y lo envía con el snapshot. No es una alteración visual del HUD. La API directa de Match conserva el valor histórico 2,6 s cuando no se pide esta configuración; las salas de esta variante eligen explícitamente 0.

## Jugar en línea (Cloudflare Tunnel)

1. Instala `cloudflared` una vez: `brew install cloudflared`.
2. En una terminal: `npm start` (el servidor queda solo en tu equipo, 127.0.0.1).
3. En otra terminal: `npm run tunnel`. Aparece un enlace `https://…trycloudflare.com`.
4. Comparte ese enlace: tus amigos lo abren en el navegador, sin instalar nada, y se unen con el código de sala.

El enlace cambia cada vez que arrancas el túnel y deja de funcionar al cerrarlo (Ctrl-C) o al apagar el equipo. Cualquiera con el enlace puede abrir el juego; para entrar en tu partida necesita además el código de sala. La latencia ida y vuelta medida fue de ~120-220 ms (la predicción local la disimula).

## Jugar

Node.js 22 o posterior. Instalar dependencias con `npm install` y abrir con `npm start`. Para otras computadoras de la misma red: `npm run start:lan` y `http://IP-DE-LA-LAPTOP:8799/`. Unirse al mismo código de sala.

Se conservan los valores predeterminados de cámara, zoom, tamaño de arena y movimiento de colina. El anfitrión puede probar los tamaños y elegir entre Ciudadela orbital y Órbita abierta.

## Novedades

### v0.9.0 · Menú nuevo, mapas con vista previa y cuatro naves

- **Menú principal rediseñado**: dos columnas (Piloto | Partida) con pasos
  numerados; los controles, el mando y la guía pasan a un desplegable al final.
- **Modos por categoría**: *Caos* primero (Caos orbital, que es el modo por
  defecto al crear), *Social* (Arcade, Todos contra todos, Knockout, Stocks) y
  *Rank* al final (Rey de la colina, Combate por equipos, Francotiradores).
  Igual en el menú y en la sala.
- **Mapas con vista previa**: cada mapa se elige desde una tarjeta dibujada con
  la misma geometría que usa el servidor (coberturas, pilares, pozo, zona que
  se encoge, muros que cambian, spawns). La sala también muestra el mapa.
- **Hangar de naves**: vista grande animada con flechas para recorrer el
  catálogo y una tira de miniaturas con el casco real.
- **Cuatro naves nuevas**, diseños propios: *Manta*, *Aguja Solar*,
  *Escarabajo* y *Tridente* (12 en total, todas con las mismas estadísticas).
- El *Cazador Arwing* pasa a llamarse **Cazador Flecha** (id `flecha`): fuera
  nombres de marcas. Quien lo tenía guardado vuelve a la Víbora una vez.
- **Knockout**: empujón algo más suave (1080 px/s, +40 % por punto, tope 1800).

### v0.8.1 · Knockout que lanza y rifle de KOTH

- **Knockout**: el golpe ahora rompe el tope de velocidad de la nave (antes el
  empujón se recortaba a 560 en el mismo tick y apenas se notaba). El primer
  impacto lanza a ~1300 px/s y cada punto perdido suma un 50 % (tope 2200).
  La nave vuela libre hasta frenar por fricción. En la *Arena que se encoge*
  sacar a alguien de la zona también le cuesta puntos.
- **Francotiradores** usa el rifle de Rey de la Colina: mantener clic derecho /
  LT para apuntar (vas lento y el morro sigue la mira). A la cadera hace 60
  (dos tiros), con la mira fija 110 (un tiro). La mira láser solo aparece
  mientras se apunta: punteada al cargar y blanca sólida cuando el tiro ya es
  letal. Los bots también apuntan antes de disparar.

### v0.8.0 · Modos renovados

- **Francotiradores** (antes *Asteroids clásico*): solo rifle, un disparo cada
  ~1 s y una bala en vuelo. Cada impacto quita una de 3 vidas. Todas las naves
  proyectan una mira láser visible; las rocas paran las balas y sirven de
  cobertura. Sin cápsulas.
- **Knockout** (antes *Asteroids · 3 impactos*): 3 vidas de 3 puntos. Cada
  impacto quita un punto y lanza la nave lejos, con 1,1 s de respiro
  invulnerable (antes una ráfaga mataba en menos de un segundo). Cadencia
  pausada (0,5 s, 3 balas en vuelo).
- **Stocks** ahora es individual: combate normal con vidas, sin reaparecer al
  agotarlas; gana el último piloto en pie (por tiempo: más vidas, luego bajas).
- **Arreglo**: en Francotiradores, Knockout y Stocks quien se quedaba sin vidas
  seguía reapareciendo para siempre.
- **Arcade**: las oleadas son de enemigos; las rocas son decorado y cobertura
  (no hace falta destruirlas). Tres enemigos nuevos: *Enjambre* (grupos de 5
  zigzagueando), *Lancero* (apunta 1 s con una línea visible y dispara un dardo
  rapidísimo) y *Saltador* (se teletransporta junto a ti con aviso y dispara en
  abanico). Oleadas más numerosas.
- Los bots fallan algo en los duelos de precisión.

### v0.7.1 · Rendimiento en Caos

- **Calidad automática**: si el juego baja de ~48 fps durante 2 s, quita las
  sombras difusas; si sigue bajo, reduce partículas, quita la mezcla aditiva y
  dibuja a 1.5x en Retina. Vuelve a subir sola cuando va sobrado. El HUD
  muestra `FX media/baja` mientras está rebajada. Para fijarla:
  `localStorage.setItem('orbit-hill-quality', '0' | '1' | '2')`.
- **Recorte por copia toroidal**: naves, balas, cápsulas, asteroides, ataques
  orbitales, torretas, humo y partículas solo se dibujan en la copia del mundo
  donde se ven (antes se pintaban hasta 4 veces).
- **Partículas por lotes**: un trazo por color/opacidad en vez de uno por
  partícula; tope fijo de 900 sin `shift()` y sin arrays nuevos cada frame.
- La barra de efectos solo toca el DOM cuando cambia.

### v0.7.0 · Caos total
14 cápsulas nuevas (sin equilibrio, a propósito) y un Director de Caos:
- **Cuerpo:** Mini nave (½ tamaño, más rápida), Gigante (×2,2, aplasta al contacto, balas enormes, recibe la mitad de daño), Hipervelocidad (×1,9), Invencible (arcoíris, destruye al tocar), **Ascensión dorada** (12 s invencible, más grande y rápida, ráfaga dorada triple y aura que golpea alrededor) y Nanorreparación.
- **Armas desmedidas:** Cabeza nuclear (radio 440), Bomba de racimo (estalla y suelta 7 bombitas), Cañón riel (rayo instantáneo que atraviesa todo) y Lanzallamas.
- **Instantáneas:** Ataque orbital (9 impactos marcados en el suelo sobre los rivales) y Torretas automáticas.
- **Trampas:** Intercambio (te cambia de sitio con un rival) y Cepo (te frena).
- **Director de Caos:** cada ~40 s, con aviso: lluvia de meteoros, lluvia de botín, frenesí para todos o bombardeo.
- Motor de la nave más suave y bajo, con su propio control de volumen (⟿).
- Ideas tomadas de la rama paralela v0.4 (riel, racimo, lanzallamas, torretas, nanorreparación, intercambio, cepo y eventos globales).

### v0.6.1 · Sonido profesional
- Motor de audio nuevo: compresor + limitador, reverb de sala, capas (transitorio, cuerpo, sub) y variación de tono.
- Sonido posicional: paneo estéreo y atenuación por distancia (toroidal) para disparos, impactos y explosiones ajenas.
- El disparo suena exactamente cuando dispara: el cliente usa el mismo perfil de cadencia que el servidor (rápido, triple, láser, rebote, cadena…) y el servidor confirma los que la predicción no vio.
- Cada cápsula tiene su firma sonora; aviso al acabarse un efecto (el escudo "se rompe").
- Motor de la nave continuo; sonidos propios para enemigos, jefes, mejoras y combos de Arcade.

- Arquitectura y coberturas rectangulares, con rutas de flanqueo y destrucción de paredes.
- **Sniper** en el patio: seis disparos; mantener el apuntado durante 0,35 s mejora su daño.
- **Lanzador explosivo** en el mirador: tres proyectiles; explosiones con daño propio y protección de coberturas, sin fuego amigo.
- **Granadas de humo:** dos por vida, reposición en el mapa; ocultan visualmente y cortan la visión de los bots.
- **Rebote de cobertura:** impulso rápido al estar cerca de una pared, para encadenar salidas y cambios de dirección. No da invulnerabilidad.
- **Doce modelos de nave** (desde v0.9; antes ocho): Víbora, Bastión, Espectro, Ala Estelar, Interceptor Negro, Cazador Flecha, Lobo Eclipse y Prisma Alada, con distinta silueta e idénticas estadísticas.

**Prisma Alada** (`prism-wing`) es una silueta propia de homenaje: lanza central larga, cabina oscura, alas blancas de gran envergadura barridas hacia atrás y dos módulos azules con motores laterales. No usa fotos, logos, calcas ni recursos externos; es solo cosmética y no cambia el radio, la vida, la velocidad ni las armas.

Las armas especiales se recogen en el mapa y tienen munición limitada. Automático y plasma siempre están disponibles. Se mantienen los derribos y rescates de la revisión anterior.

## Perfiles de mando

En la portada o en **Controles (H / Options / Menu)** puedes elegir **Ciudadela**, **Assteroids · Giro** o **Assteroids · Apuntar**. La elección se guarda en este navegador; Ciudadela sigue siendo el valor inicial.

Los perfiles Assteroids toman el movimiento de `Assteroids-Restored` (`GameSettings.GamepadMovementProfile`, `Player.ApplyGamepadAimInput`) y la disposición de botones de `Assteroids-Arena` (`ArenaPilot.ReadCommand`). No se modificaron esos proyectos Unity.

En ambos, el stick izquierdo mueve en pantalla con inercia. En Giro, el derecho gira la nave; en Apuntar, señala la dirección del morro. Funciona en los cuatro modos y comparte la misma física autoritativa y predicción.

| Acción Assteroids | Botón |
|---|---|
| Movimiento en cualquier dirección | Stick izquierdo |
| Girar / orientar la nave | Stick derecho |
| Apuntar con movimiento más lento | LT/L2 o R3 |
| Disparar siempre | RT/R2 |
| Propulsión hacia el morro | Mantener LB/L1 |
| Esquiva en dirección del stick (modo táctico) | Soltar LB/L1 con dirección |
| Humo | A/✕ |
| Rebote junto a cobertura | B/○ |
| Cambiar arma disponible | X/□ o cruceta derecha |
| Automático / sniper / lanzador | Cruceta izquierda / abajo / arriba |
| Elegir y disparar sniper con munición | RB/R1 |
| Rescatar | Mantener Y/△ |

Adaptación a las mecánicas existentes: X cambia de arma en lugar de recargar; RB dispara el sniper según su cadencia actual, sin carga al soltar. R3 permite apuntar, sin bonus extra de daño por respiración. Humo, rescate y esquivas conservan sus límites del modo táctico. Confirmar en menús o cambiar de perfil no dispara, no lanza humo ni genera una esquiva: primero hay que soltar botones y sticks.

## Mando · perfil Ciudadela

| Acción | Botón |
|---|---|
| Apuntar | Mantener LT / L2 |
| Moverse con precisión al apuntar | Stick izquierdo |
| Dirigir la mira al apuntar | Stick derecho |
| Disparar | R1 / RB, o RT / R2 mientras se apunta |
| Acelerar sin apuntar | RT / R2 |
| Rebote de cobertura | A / ✕ |
| Cambiar arma disponible | X / □ |
| Rescatar | Mantener Y / △ junto al aliado |
| Humo | Pulsar stick derecho (R3) |
| Boost | L1 / LB o B / ○ |

Sin apuntar, el stick derecho conserva la esquiva lateral. Options/Menu abre la ayuda.

## Teclado y ratón

Mantener botón derecho para apuntar y mover la mira; botón izquierdo o Espacio dispara. Al apuntar, WASD/cursores desplazan la nave en pantalla. Sin apuntar se mantiene el vuelo clásico. 1/2 automático/plasma; 3/4 sniper/lanzador si hay munición; G humo; Alt rebote; Q/E esquiva; F rescate; Shift boost; C cámara.

## Pruebas

**535/535 pruebas aprobadas** (v0.11). La prueba específica de red usa ocho clientes WebSocket y verifica cooldown 0, evasiones encadenadas y revancha. `npm test` ejecuta reglas, geometría, controles, renderer y multijugador, incluida una sala con ocho clientes WebSocket. El servidor decide movimiento, munición, explosiones, colisiones, recogidas y rescates. La suite de cascos valida Prisma Alada en catálogo, saneado de entrada, geometría, dibujo con contexto 2D y vista previa SVG sin recursos externos.

El humo oculta entidades en la presentación y en la visión de los bots; el protocolo sigue compartiendo el estado de la sala. La prueba visual confirmó entrada a sala, combate, humo, modelos, cámara y minimapa. Los botones físicos del mando requieren tu prueba de juego; su asignación se comprobó automáticamente. El equilibrio y la comodidad del mando se afinan mediante partidas reales. La adaptación de estas nuevas mecánicas a iPhone queda para más adelante.

[Revisión táctica anterior](README-v01.md).

## Modo local: pantalla grande + celulares como mando

1. En la computadora conectada al monitor abre **`/?tv`** (o el botón «📺 Modo TV» del menú).
   Elige modo y mapa y pulsa **Crear sala en esta pantalla**. La pantalla no tiene nave: muestra la arena completa.
2. Cada jugador escanea el **QR** con su celular y pulsa **Entrar como mando**. En partida el celular
   se vuelve un mando a pantalla completa; **👁 Ver juego** cambia a la vista normal y **🎮 Mando** regresa.
3. Los gamepads conectados a la computadora de la pantalla se unen pulsando **✕/A** y salen con Share/View en la sala.
   Usan el perfil **Assteroids · Giro**: stick izquierdo mueve, stick derecho gira, LT apunta, RT dispara, LB propulsa.
   El primer mando también navega los menús; **Start** inicia la partida, abre los ajustes en partida y fuerza la revancha.
4. **⌨️ Jugar también en esta pantalla** (panel del QR) suma a quien está en la computadora, con teclado y ratón.
5. En la sala, el anfitrión elige **formato** (1v1 a 4v4) y si se **rellenan huecos con bots**.

Para jugar en casa con poco retraso arranca el servidor con `npm run start:lan`: si la pantalla abre
`localhost`, el QR usa automáticamente la IP de la red local. En Render el QR usa la URL pública.
En iPhone, «Añadir a pantalla de inicio» quita las barras de Safari.
