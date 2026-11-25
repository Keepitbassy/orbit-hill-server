# Orbit Hill · LAB TÁCTICO v0.1

Prototipo para **PC/laptop, teclado y mando**, separado de Orbit Hill, para probar combate espacial táctico. La versión original continúa en su carpeta y puerto 8790. Este laboratorio utiliza el **8792**.

## Jugar

Requiere Node.js 22 o posterior. La instalación inicial usa `npm install`; después, `npm start`. Para otras computadoras de la misma Wi-Fi, `npm run start:lan` y abrir `http://IP-DE-LA-LAPTOP:8792/`. Todos deben abrir esta versión y unirse con el mismo código de sala. La laptop debe permanecer encendida.

## Qué se prueba

En **Rey de la Colina** y **Combate por Equipos**:

- **Escopeta de plasma:** siete perdigones de alcance corto; alterna con el cañón automático. Acercarte importa.
- **Esquiva lateral:** un impulso perpendicular a la orientación con tiempo de recarga. La cobertura sigue bloqueando el paso.
- **Coberturas destructibles:** estructuras metálicas fijas que bloquean disparos y movimiento; puedes romperlas para abrir rutas.
- **Derribos y rescates:** al perder toda la vida quedas averiado durante unos segundos. Un aliado cercano puede rescatarte manteniendo la acción. Los rivales pueden rematarte. Las bajas y puntos llegan al morir definitivamente. Solo un rescate por vida.

Arcade cooperativo y Todos contra Todos conservan las reglas de la versión base. La cámara normal/seguimiento, el minimapa, los cuatro tamaños de mapa, la colina móvil, powerups y mandos siguen disponibles.

## Controles nuevos

| Acción | Teclado | Mando estándar |
|---|---|---|
| Cañón / plasma | 1 / 2 | □ en PlayStation / X en Xbox |
| Esquiva izquierda / derecha | Q / E | Stick derecho horizontal |
| Rescatar aliado cercano | Mantener F | Mantener △ / Y |

Mantén la acción de rescate hasta completar la barra. Los controles completos aparecen en la ayuda del juego. La adaptación de estas mecánicas a iPhone queda para una revisión posterior.

## Verificación

La revisión completa pasa **289 pruebas**, incluida una integración con ocho clientes WebSocket reales que verifica disparos, cobertura, derribo, rescate y baja final.

`npm test` ejecuta las pruebas de reglas y multijugador. El servidor decide impactos, daño, rescates, puntos y tiempos; cada cliente envía solo sus acciones.

Este prototipo necesita pruebas de equilibrio con jugadores reales: especialmente distancia de escopeta, tiempo de rescate y distribución de coberturas.

[Documentación de la versión base](README-base.md).
