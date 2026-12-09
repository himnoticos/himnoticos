# Servidor de contratación

Pequeño servidor (Node, sin frameworks) que recibe las solicitudes de contratación de la web y se las manda por correo a la banda. Tiene dos entradas que acaban en el mismo correo:

- **El chat**: un asistente con IA (Claude Haiku) toma nota del nombre, de un contacto y de lo que la persona quiera contar, y se lo pasa a la banda. No entrevista: a la banda no le gustan los bots y prefiere hablar ella con la gente.
- **El formulario**: los mismos datos, rellenados a mano, sin IA.

Quien deja un correo recibe además un acuse de recibo automático.

La web es estática y está en GitHub Pages; este servidor vive aparte (Railway) porque las claves de la IA y del correo no pueden estar en una página pública.

> Estado: desplegado en Railway y probado de punta a punta con Claude y Resend reales. Lo usan el chat y el formulario de la web.

## Qué hace y qué no

- El asistente solo sabe lo que está publicado en la web. **No da precios ni disponibilidad**: lo apunta en el mensaje y dice que se lo cuenta la banda al contactar.
- Tanto por el chat como por el formulario basta con el nombre y un contacto (teléfono o correo): la banda pregunta el resto al responder. El chat envía en cuanto los tiene, sin pedir confirmación; si la persona cuenta el tipo de evento, la fecha o el lugar, viajan con el mensaje, pero no se le preguntan.
- La solicitud va siempre al buzón de destino (`CORREO_DESTINO`). Lleva los datos, la conversación completa y, si la persona dejó su correo, basta con darle a «Responder». El único correo que sale hacia otra dirección es el acuse de recibo, con un texto fijo que ni el chat ni quien escribe pueden cambiar.
- Las conversaciones no se guardan en disco: viven en memoria y se borran a los 45 minutos sin actividad (o si el servidor se reinicia). En el registro no se escribe su contenido. Lo único que se guarda es una ficha de resumen sin datos personales de cada una (ver más abajo).

## Acuse de recibo

Cuando una solicitud sale hacia la banda, por el chat o por el formulario, y la persona ha dejado un correo, recibe un mensaje automático, con un texto de la banda: que ha llegado y que el siguiente correo se lo escriben ellos desde su buzón. Quien solo deja un teléfono no recibe nada.

- **El texto** está al principio de `src/acuse.js`, y es fijo: no lleva el nombre ni nada de lo que la persona ha escrito. Así nadie puede usar la web para hacerle llegar un texto suyo a un tercero con el remitente de la banda.
- **Remitente:** la misma dirección que el resto de los correos, con el nombre «Los Himnóticos». El texto nombra el correo de contacto de la banda (`CORREO_CONTACTO`), y a ese mismo correo va la respuesta si la persona contesta al acuse.
- **Como mucho, uno al día por dirección**, para que nadie pueda llenarle el buzón a otra persona. Además solo sale si la solicitud ha llegado a la banda, así que también cuentan los topes de solicitudes.
- Sale en segundo plano y no retrasa la respuesta. Si falla, la solicitud llega igual y el fallo queda en el registro como `acuse_fallido` (sin la dirección).
- `GET /health` enseña `"acuses": { "enviados", "fallos" }`, contados desde el último arranque.
- Se apaga con la variable `ACUSE_DE_RECIBO=0`.

## Resumen de las conversaciones (para el informe)

Para que la banda sepa de qué habla la gente en el chat, al cerrarse cada conversación se le pide a Claude una ficha corta y se guarda solo eso, no la conversación:

```json
{ "fecha": "2026-12-03T18:30:00.000Z", "mensajes": 2, "enviada": false, "cierre": "caducada",
  "evento": "boda", "temas": ["precio"], "resumen": "Una persona preguntó el precio para una boda y no dejó sus datos." }
```

- Una conversación se cierra cuando se envía la solicitud (`enviada`), cuando llega a su tope (`terminada`), cuando la persona deja de escribir y pasan los 45 minutos (`caducada`) o cuando el servidor se para con ella a medias (`parada`).
- **Sin datos personales.** Las instrucciones piden un resumen sin nombres, teléfonos, correos ni nada que identifique a quien escribe. Como red de seguridad, antes de guardar se borran del texto los correos, los teléfonos y el nombre que la persona haya dado. La ficha no lleva identificador de sesión ni IP, y su contenido no se escribe en el registro.
- El resumen se hace en segundo plano y no retrasa el chat. Gasta del mismo tope diario de llamadas a la IA. Si la IA falla, la conversación se guarda igual, sin resumen (`"sinResumen": true`), para que cuente en el informe.
- Los temas posibles están en `TEMAS` y las instrucciones en `INSTRUCCIONES`, las dos en `src/resumen.js`.

### Dónde se guardan

En un archivo de texto, `fichas.jsonl`, con una ficha por línea, dentro de la carpeta `resumenes` del **volumen** de Railway (el disco del servicio, lo único que sobrevive a un redespliegue). No hay que configurar nada: si el servicio tiene un volumen, el servidor lo detecta solo (`RAILWAY_VOLUME_MOUNT_PATH`) y empieza a guardar; si no lo tiene, no se resume nada y el chat funciona igual. Fuera de Railway la carpeta se indica con `RESUMENES_DIR`.

- Las fichas se borran solas a los 90 días (`RESUMENES_DIAS`), al arrancar y una vez al día.
- `GET /health` enseña `"resumenes": { "guardadas", "sinResumen", "fallos" }`, contadas desde el último arranque, para saber desde fuera que está activo y funciona. Si el campo no aparece, no hay disco.
- Al arrancar, el registro dice `resumenes` (con `donde: "disco"`) o `resumenes_sin_disco` con el motivo.
- Cuando Railway redespliega, por defecto corta el servidor en el acto y las conversaciones que estuvieran a medias se quedan sin ficha. Con la variable `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=10` le da tiempo a cerrarlas y resumirlas.
- Un servicio con volumen tiene unos segundos de corte en cada redespliegue (Railway no deja dos copias a la vez sobre el mismo disco).

### El informe semanal

Los **lunes a las 9:00 (hora de Madrid)** el servidor manda un correo al buzón de destino (`CORREO_DESTINO`, el mismo de las solicitudes) con la semana anterior, de lunes a domingo: cuántas conversaciones hubo, cuántas terminaron en solicitud, de qué se habló, qué tipos de evento y la lista de resúmenes, separados en «con solicitud enviada» y «sin solicitud». El asunto es «Chat de la web · semana del 30 de noviembre al 6 de diciembre · 4 conversaciones».

- Una semana sin conversaciones no manda nada.
- No hay que configurar nada: sale solo si hay disco para los resúmenes. El servidor mira cada diez minutos si toca; si estaba parado el lunes a las 9:00, lo manda en cuanto vuelve.
- Lo ya enviado se anota en `estado.json`, junto a las fichas, para no repetirlo aunque el servidor se reinicie. Si el correo falla, se reintenta cada hora.
- `GET /health` enseña `"informe": { "semana", "resultado" }` con lo último que se hizo (`enviado`, `sin_conversaciones` o `fallo`; `semana` es la fecha del lunes). En el registro queda como `informe` o `informe_fallido`.
- El texto del correo se redacta en `composeReport`, en `src/informe.js`.

## Rutas

| Ruta | Para qué |
|---|---|
| `GET /health` | Comprobación de vida. Devuelve `{"ok":true}` y, en Railway, la versión desplegada (`version`, el commit). También cuenta los acuses de recibo, los resúmenes guardados y el último informe. |
| `POST /chat` | Un mensaje del chat. Entra `{ "message": "…", "sessionId": "…" }` (sin `sessionId` en el primer mensaje) y sale `{ "sessionId", "reply", "done", "sent" }`. `done` indica que la conversación ha terminado y `sent` que el correo ha salido. Si algo falla, la respuesta trae igualmente un `reply` con un texto para mostrar y un `error` con el motivo. |
| `POST /solicitud` | El formulario. Entra `{ nombre, contacto, evento, privacidad, _honey }` (los campos del formulario de la web) y sale `{ "ok": true }` o `{ "ok": false, "message", "campos" }`. `contacto` es un teléfono o un correo, lo que la persona prefiera; `evento` es opcional. También admite `email`, `telefono`, `fecha`, `lugar` y `mensaje` por separado. |

Las dos rutas `POST` solo atienden a los orígenes permitidos (la web de la banda). El chat solo admite JSON. El formulario admite JSON (lo que manda el script de la web) y también el envío normal del navegador, para que funcione sin JavaScript: en ese caso se contesta con una página sencilla («¡Recibido!» o el motivo del fallo) que enlaza de vuelta a la web.

Si el correo no sale, la respuesta trae además un `detalle` con el estado que devolvió Resend, para saber qué pasa sin entrar en los registros:

| `detalle` | Qué significa | Arreglo |
|---|---|---|
| `correo_401` | La clave de Resend no vale. | Revisar `RESEND_API_KEY` en Railway. |
| `correo_403` | Resend no deja escribir a ese destinatario: sin dominio verificado solo entrega al correo de la propia cuenta. | Que `CORREO_DESTINO` sea el correo con el que se creó la cuenta de Resend. |
| `correo_422` | Resend no acepta algún dato del correo (remitente, destinatario). | Revisar `CORREO_REMITENTE` y `CORREO_DESTINO`. |
| `correo_429` | Cuota de Resend agotada o demasiadas peticiones. | Esperar; si se repite, revisar el plan. |
| `correo_5xx`, `correo_sin_conexion` | Fallo pasajero de Resend o de la red. | Reintentar más tarde. |

El texto completo del error queda en los registros de Railway, en la línea `correo_fallido`.

## Probarlo sin gastar

```bash
cd servidor
npm install
npm test
```

Las pruebas usan una IA con guion y un correo de mentira: no llaman a ningún servicio ni necesitan claves.

Para trastear a mano, el **modo simulacro** arranca el servidor con una IA falsa que sigue un guion fijo, un correo que solo se imprime en la consola y los resúmenes de las conversaciones, que también se imprimen ahí:

```bash
npm run simulacro
```

En simulacro se aceptan llamadas desde `http://localhost` y hay palabras clave para provocar errores: `#error` (fallo de la IA), `#rechazo` (la IA declina) y `#fallocorreo` (falla el envío).

## Variables de entorno

Las claves se ponen **solo en Railway** (pestaña Variables del servicio). No van en el repositorio ni se comparten por chat o correo.

| Variable | Obligatoria | Qué es |
|---|---|---|
| `ANTHROPIC_API_KEY` | Sí | Clave de la API de Claude (platform.claude.com). |
| `RESEND_API_KEY` | Sí | Clave de Resend (resend.com), el servicio que envía el correo. |
| `CORREO_DESTINO` | No | Buzón al que llegan las solicitudes. Por defecto, `himnoticos@gmail.com`. No se muestra nunca al público. |
| `CORREO_CONTACTO` | No | Correo de la banda que el chat da a quien escribe («si falla, escribe a…»). Por defecto, `himnoticos@gmail.com`. |
| `CORREO_REMITENTE` | No | Remitente. Por defecto, `Web de Los Himnóticos <contrataciones@himnoticos.com>`. Su dominio tiene que estar verificado en Resend. |
| `ACUSE_DE_RECIBO` | No | Con `0`, quien deja su correo no recibe el acuse de recibo. |
| `ORIGENES_PERMITIDOS` | No | Webs que pueden llamar al servidor, separadas por comas. Por defecto, `https://www.himnoticos.com`. Si la web pasa a un dominio propio hay que añadirlo aquí. |
| `WEB_URL` | No | Dirección de la web, para el enlace de vuelta de la página que ve quien envía el formulario sin JavaScript. Por defecto, `https://www.himnoticos.com/`. |
| `MODELO_CLAUDE` | No | Por defecto, `claude-haiku-5-5`. |
| `RESUMENES_DIR` | No | Carpeta donde se guardan los resúmenes del chat. En Railway no hace falta: se usa la del volumen. |
| `RESUMENES_DIAS` | No | Días que se conservan los resúmenes. Por defecto, 90. |
| `PORT` | No | Lo pone Railway. En local, 8080. |

El resto (límites) tiene valores por defecto razonables; están en `src/config.js` y en `.env.example`.

### El correo, desde el dominio de la banda

Los correos salen de `contrataciones@himnoticos.com`. Para eso el dominio `himnoticos.com` está verificado en Resend (*Domains*), con tres registros en el DNS del dominio, que está en Namecheap: `send` (CNAME, el que Resend llama SPF), `resend._domainkey` (TXT, la firma DKIM) y `_dmarc` (TXT). Si el DNS se muda (por ejemplo, a Cloudflare), hay que copiarlos tal cual, y el CNAME sin proxy.

`contrataciones@himnoticos.com` es solo un remitente: no hace falta que exista como buzón, porque las respuestas van a otra dirección (al correo de la persona, en las solicitudes; al de contacto de la banda, en los acuses).

Si algún día el dominio dejara de estar verificado, Resend rechazaría los envíos (`correo_403`). Para salir del paso se puede poner `CORREO_REMITENTE` = `Web de Los Himnóticos <onboarding@resend.dev>`: con ese remitente de pruebas Resend solo deja escribir **al correo con el que se creó la cuenta**, así que las solicitudes seguirían llegando si `CORREO_DESTINO` es ese correo, pero los acuses no saldrían.

El plan gratuito de Resend da 100 correos al día y 3.000 al mes, de sobra. No se usa SMTP porque Railway lo bloquea en los planes Free, Trial y Hobby.

## Despliegue en Railway

1. **New Project → Deploy from GitHub repo** y elegir este repositorio.
2. En el servicio, **Settings → Root Directory**: `/servidor`. Railway solo usa esa carpeta, instala las dependencias y arranca con `npm start`.
3. **Settings → Watch Paths**: `/servidor/**`. Así el servidor solo se redespliega cuando cambia su carpeta, y no con cada retoque de la web (un redespliegue corta las conversaciones que haya abiertas).
4. **Variables**: añadir `ANTHROPIC_API_KEY` y `RESEND_API_KEY` (se pueden sellar con «Seal» para que nadie vuelva a ver el valor). Los cambios quedan pendientes hasta pulsar **Deploy**.
5. **Settings → Networking → Public Networking → Generate Domain**. Esa dirección es la que usará la web.
6. Para los resúmenes del chat: crear un **volumen** en el proyecto (botón **Create → Volume**, o clic derecho sobre el lienzo), conectarlo a este servicio y darle como ruta `/data`. Opcional: variable `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` = `10`.
7. Opcional: **Settings → Healthcheck Path**: `/health`.

Con cada `push` a `main` que toque `servidor/`, Railway vuelve a desplegar solo.

Las conversaciones viven en la memoria del servidor: si el plan de Railway duerme el servicio cuando no hay tráfico (el plan gratuito lo hace), una conversación a medias se reinicia. Con el plan Hobby el servidor queda siempre encendido.

## Gasto y límites

Con Claude Haiku una conversación entera cuesta bastante menos de un céntimo. Aun así hay topes para que nadie pueda disparar el gasto ni llenar el buzón:

| Tope | Valor por defecto | Variable |
|---|---|---|
| Mensajes de chat por visitante y hora | 40 | `LIMITE_MENSAJES_IP_HORA` |
| Llamadas a la IA al día, en total | 1.500 | `LIMITE_MENSAJES_DIA` |
| Mensajes por conversación | 24 | `LIMITE_TURNOS` |
| Caracteres por mensaje | 1.000 | `LIMITE_CARACTERES` |
| Solicitudes por visitante y día | 4 | `LIMITE_CORREOS_IP_DIA` |
| Solicitudes al día, en total | 20 | `LIMITE_CORREOS_DIA` |
| Acuses de recibo por dirección y día | 1 | (fijo) |

Cada solicitud son, como mucho, dos correos: el de la banda y el acuse. Con los topes por defecto, 40 al día.

Además hay un límite de gasto mensual puesto en la consola de Anthropic.

## Archivos

```
src/index.js      arranque
src/config.js     variables de entorno
src/app.js        rutas HTTP, orígenes permitidos y formulario
src/chat.js       la conversación: sesiones, llamada a Claude y envío
src/prompt.js     instrucciones del asistente y su herramienta
src/solicitud.js  validación de los datos y redacción del correo
src/acuse.js      acuse de recibo para quien deja su correo
src/resumen.js    resumen sin datos personales de cada conversación del chat
src/almacen.js    guardado en disco de esos resúmenes
src/informe.js    informe semanal del chat que se manda a la banda
src/correo.js     envío por Resend
src/limites.js    topes de uso
src/simulacro.js  IA y correo de mentira para probar
test/             pruebas
```

Para cambiar lo que dice o sabe el asistente se edita `src/prompt.js`. Los textos fijos (la confirmación del envío y los avisos de error) están al principio de `src/chat.js`, y el del acuse de recibo, al principio de `src/acuse.js`.
