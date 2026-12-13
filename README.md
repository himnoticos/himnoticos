# Los Himnóticos · web

Home de la banda con formulario de contratación. Sitio estático: HTML, CSS y JavaScript sin dependencias ni proceso de build.

## Estructura

```
index.html            contenido de la home
legal.html            aviso legal, política de privacidad y cookies
sitemap.xml           mapa del sitio para buscadores
css/styles.css        estilos
js/main.js            animaciones e interacciones
js/consent.js         aviso de cookies y carga de las herramientas de medición y publicidad
assets/fonts/         tipografías autoalojadas (Archivo, libre; Markind recta e itálica, comercial con licencia web)
assets/img/           favicon, imagen para compartir, fotos de la banda y portadas de los vídeos
assets/video/         vídeo de fondo del hero y su imagen fija
assets/docs/          dossier para promotores, en PDF
herramientas/dossier/ fuente del dossier y script que lo genera
servidor/             servidor de contratación (chat con IA y formulario); se despliega aparte, en Railway
```

## Verla en local

```bash
python3 -m http.server 8000
```

Y abrir `http://localhost:8000`.

## Publicar

Pensado para GitHub Pages. En el repositorio de GitHub:

1. *Settings → General → Danger Zone → Change repository visibility → Make public* (el plan gratuito solo publica repositorios públicos).
2. *Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / `(root)` → Save*.
3. *Settings → Pages → Custom domain*: `www.himnoticos.com` (GitHub lo guarda en el archivo `CNAME`).

Cada cambio que llega a `main` queda publicado en un par de minutos en `https://www.himnoticos.com/`.

## Dominio

La web está en el dominio de la banda, `www.himnoticos.com`: lo fija el archivo `CNAME` y los registros DNS están en Namecheap. La dirección aparece en varios sitios; si algún día cambia, hay que cambiarla en todos:

- en `CNAME` (o en *Settings → Pages → Custom domain*, que lo reescribe);
- en el `<head>` de `index.html`: `canonical`, `og:url` y `og:image`;
- en el mismo `<head>`, dentro de los datos estructurados (`url`, `image` y `logo`);
- en `sitemap.xml` y en `robots.txt`;
- en `herramientas/dossier/dossier.html` (línea «Vídeos en directo y playlist completa»), y volver a generar el PDF.

Además, el servidor de contratación solo atiende a la web que conoce: en Railway habría que poner el dominio nuevo en las variables `ORIGENES_PERMITIDOS` (sin barra final) y `WEB_URL` (la dirección completa de la home). Si no, el chat y el formulario dejarían de funcionar desde el dominio nuevo.

## Buscadores

La web está abierta a los buscadores: `index.html` y `legal.html` no llevan `noindex`, `robots.txt` apunta a `sitemap.xml` y el sitemap (`https://www.himnoticos.com/sitemap.xml`) está enviado en [Google Search Console](https://search.google.com/search-console) desde diciembre de 2026, donde la web está verificada. Poner el enlace de la web en la bio de Instagram también ayuda a que Google la encuentre.

Si se añade una página nueva, hay que sumarla a `sitemap.xml`; si cambia el contenido de la home, actualizar su fecha (`lastmod`).

## Formulario

El formulario envía la solicitud al servidor de contratación (el mismo del chat, en Railway; ver [`servidor/README.md`](servidor/README.md)), que valida los datos y manda el correo a la banda. No hay nada que activar ni ninguna cuenta de terceros que mantener aparte de las del servidor.

- Es corto a propósito: pide solo el nombre y un contacto (un teléfono o un correo, en un único hueco), más la casilla de privacidad. La banda pregunta el resto al responder. Los avisos de error salen junto al campo que falla.
- No pregunta el tipo de evento. Si se llega desde «Pedir fecha» en una fila de «Bolos», ese tipo viaja con la solicitud en un campo oculto.
- Con JavaScript, el envío lo hace `initForm` (`js/main.js`) sin salir de la página, a la dirección del atributo `data-api` del chat más `/solicitud`.
- Sin JavaScript, el navegador envía el formulario a la dirección de su atributo `action` y el servidor contesta con una página («¡Recibido!» o el motivo del fallo) que enlaza de vuelta a la web.
- Si el servidor cambia de dirección hay que cambiarla en esos dos sitios de `index.html`: el `data-api` del chat y el `action` del formulario.
- Contra el correo basura hay un campo trampa oculto (`_honey`) y, en el servidor, un tope de solicitudes por visitante y día.
- Si la persona deja un correo, recibe además un acuse de recibo automático, igual que por el chat. Su texto está en `servidor/src/acuse.js` (ver «Acuse de recibo» en `servidor/README.md`).

## Chat de contratación

La banda no quiere recibir solicitudes por WhatsApp, así que el contacto rápido es un chat: el botón flotante con el rayo del logo (abajo a la derecha) abre una conversación con un asistente con IA.

El planteamiento es de la banda: **odian los bots y prefieren hablar con la gente**. Por eso el asistente no entrevista a nadie: se presenta como el bot de una banda que no soporta los bots, toma nota del nombre, de un teléfono o un correo y de lo que la persona quiera contar, y se lo manda a la banda por correo para que contacten ellos. En cuanto tiene nombre y contacto lo envía, sin más preguntas ni confirmaciones.

Como la web es estática y las claves no pueden estar en una página pública, el asistente vive en un servidor aparte, desplegado en Railway desde la carpeta `servidor/`. Su documentación está en [`servidor/README.md`](servidor/README.md).

- **Dónde está cada cosa.** El botón y el panel están al final de `index.html` (`<button class="fab">` y `<section class="chat">`), sus estilos en el bloque «Chat de contratación» de `css/styles.css` y su lógica en `initChat` de `js/main.js`.
- **Dirección del servidor.** Va en el atributo `data-api` de `<section class="chat">`. Si el servidor cambia de dirección, se cambia ahí.
- **Textos.** El saludo está en la web (`HELLO`, en `js/main.js`) y no gasta IA. Lo que el asistente sabe, lo que pregunta y cómo habla se cambia en `servidor/src/prompt.js`; la confirmación del envío y los avisos, al principio de `servidor/src/chat.js`.
- **Probarlo en local sin gastar.** Con el servidor en simulacro (`cd servidor && npm run simulacro`, puerto 8080) y la web servida en local, abrir `http://localhost:8000/?chat-api=http://localhost:8080`. Ese parámetro solo funciona en local; en la web publicada se ignora.
- **Privacidad.** La conversación se guarda solo en la pestaña del visitante (para no perderla al recargar) y, en el servidor, en memoria durante 45 minutos como máximo. Al cerrarse, el servidor guarda 90 días un resumen de una o dos frases sin datos personales, para el informe de la banda (ver `servidor/README.md`); la política de privacidad lo explica. El panel avisa de que se habla con una IA y enlaza la política de privacidad.
- Sin JavaScript el chat no aparece y queda el formulario.

## Cookies, medición y publicidad

Todo está en `js/consent.js`. La regla es una: **nada de Google, Meta ni Microsoft se carga hasta que la persona lo acepta**, y solo lo que acepta.

**Para activar una herramienta** basta con poner su identificador en el bloque `IDS` del principio de ese archivo:

| Clave | Herramienta | Formato | Finalidad |
|---|---|---|---|
| `ga4` | Google Analytics 4 | `G-XXXXXXXXXX` | Analítica |
| `clarity` | Microsoft Clarity | código del proyecto | Analítica |
| `metaPixel` | Píxel de Meta | número de 15 o 16 cifras | Publicidad |
| `googleAds` | Google Ads | `AW-XXXXXXXXXX` | Publicidad |
| `googleAdsConversion` | Conversión «solicitud» de Google Ads (opcional) | `AW-XXXXXXXXXX/etiqueta` | Publicidad |
| `gtm` | Google Tag Manager | `GTM-XXXXXXX` | Las dos |

Ahora mismo están puestos dos: `ga4` (Google Analytics, en la cuenta de la banda) y `clarity`. Los que quedan vacíos no se cargan. **Mientras no haya ninguno, el aviso no aparece**, porque no hay nada que consentir. Para verlo antes de tener identificadores: añadir `?cookies=ver` a la dirección de la web.

Cómo funciona:

- **Primera visita:** aparece el aviso con «Rechazar», «Configurar» y «Aceptar». «Rechazar» y «Aceptar» tienen el mismo aspecto y tamaño (lo exige la Agencia Española de Protección de Datos). Navegar sin contestar no cuenta como aceptar.
- **Configurar:** permite elegir por finalidad (analítica y publicidad), con las casillas sin marcar de entrada.
- **La elección** se guarda un año en el navegador. Si se añade una herramienta nueva se vuelve a preguntar.
- **Cambiar de opinión:** enlace «Cookies» del pie y botón «Configurar cookies» de la página legal. Al retirar un permiso se borran las cookies de esas herramientas y se recarga la página.
- **Google** recibe además la elección por su «modo de consentimiento» (todo denegado por defecto). Con Tag Manager se manda también el suceso `cookies_eleccion` (con `cookies_analitica` y `cookies_publicidad`), por si sus etiquetas se disparan con él; aun así, Tag Manager no se carga hasta que se acepta alguna finalidad.
- **Clarity** no graba lo que se escribe en el formulario ni el contenido del chat (atributo `data-clarity-mask` en `index.html`).
- **Solicitudes enviadas:** cuando alguien envía una solicitud por el formulario o por el chat se registra, solo en las herramientas aceptadas, como `generate_lead` (Analytics), `Lead` (Meta), `solicitud_enviada` (Clarity y Tag Manager) y la conversión de Google Ads si se ha puesto su etiqueta.

Si se añade una herramienta que no está en la lista, hay que cargarla dentro de `apply()` según la finalidad que corresponda, nunca directamente en el HTML, y añadirla al apartado «Cookies» de `legal.html`.

En el panel del píxel de Meta conviene dejar desactivada la «coincidencia avanzada automática»: lee lo que se escribe en los formularios (correo, teléfono) y eso no está recogido en la política de privacidad.

## Logo

El logo de la cabecera y el del título del hero es el de la banda (tipografía Markind, de Say Studio), vectorizado a partir de su arte original. Está incrustado una sola vez como símbolo SVG `logo-word` al principio de `index.html` y de `legal.html`, y toma el color del texto. El logotipo completo lleva debajo «Jaleo Band»: esas letras son otro símbolo, `logo-jaleo`, con las mismas coordenadas, que se superpone al nombre en el hero, en el dossier y en la imagen para compartir; en la cabecera no se usa porque a ese tamaño no se leería. La electricidad que salta del logo del hero al pasar el ratón se calcula a partir de ese mismo trazado, así que si se sustituye el logo sigue funcionando.

La misma tipografía se usa en los titulares (ver «Tipografía»).

## Tipografía

Dos familias, las dos alojadas en la propia web (`assets/fonts/`):

- **Markind** (la letra del logo, de Say Studio) para los titulares, **siempre en mayúsculas**: en redonda para el titular y en itálica naranja solo para la palabra de acento y los nombres de la banda. En minúsculas pierde fuerza y en cuerpos pequeños se lee mal, así que no se usa para texto.
- **Archivo** para todo lo demás, con pocas variantes: **un único ancho** (ni estirada ni condensada) y **dos pesos**, normal (500) y negrita (800). Las mayúsculas, solo en rótulos pequeños (peso normal, interletrado `.16em`) y en menú, botones y enlaces (negrita, interletrado `.08em`).

Si se añade un texto nuevo, que use una de esas combinaciones: nada de `font-stretch` ni de pesos intermedios.

Las mayúsculas las pone el CSS (`text-transform`), así que en `index.html` los textos se escriben con mayúsculas y minúsculas normales. Para que un titular nuevo salga en Markind basta con usar las clases `h-xl` o `h-xxl`, y `goth` para la parte de acento.

Markind es una tipografía comercial y no es de libre distribución. Su uso en la web está cubierto por la licencia Webfont de Say Studio, comprada en diciembre de 2026; el logo y el dossier en PDF se apoyan en la licencia que aportó la banda. El detalle está en `assets/fonts/LICENCIAS.txt`. En el repositorio van los dos WOFF2 del kit web de esa licencia, tal cual se entregaron y solo renombrados.

## Dossier para promotores

El bloque «¿Programas un festival o una sala?» descarga `assets/docs/dossier-los-himnoticos.pdf`: portada, la banda (texto, fotos, escenarios y repertorio) y el rider técnico con el plano de escenario.

El PDF no se edita a mano. Su fuente es `herramientas/dossier/dossier.html` y se genera con:

```bash
node herramientas/dossier/generar.js
```

Necesita Playwright con Chromium. El script toma del propio repositorio las tipografías, las fotos de la banda y el logo, y avisa si alguna página se sale de la hoja. Los datos del rider (lista de canales, P.A., monitores y requerimientos) y el plano de escenario (`plano-escenario.jpg`) salen del rider técnico de la banda; si el rider cambia, hay que actualizar `dossier.html` y volver a generar.

Como contacto figuran el correo y el Instagram de la banda, los mismos de la web. La banda no quiere recibir solicitudes por WhatsApp ni por teléfono, así que no se publica ningún número: el rider original incluye un nombre y un móvil personales que se han dejado fuera.

## Pendiente antes del lanzamiento definitivo

### 1. Textos legales

`legal.html` está completa y sin notas pendientes a la vista: datos del titular, plazo de conservación (12 meses), jurisdicción (ley española; juzgados del domicilio del consumidor y, en los demás casos, los de Valencia) y lista de cookies, que coincide con lo instalado (Google Analytics y Microsoft Clarity).

Queda una comprobación de la banda, que no es texto de la página: revisar con asesoría las garantías y el contrato de encargo de los proveedores que tratan datos (Railway, Anthropic, Resend, Google, Microsoft y GitHub).

Si se instala otra herramienta de medición, hay que añadirla a la sección de cookies de `legal.html`. Si es de publicidad (el píxel de Meta, Google Ads o Tag Manager), hay que volver a poner además el apartado «Publicidad» y sus menciones en el resto de la página: se quitaron en diciembre de 2026 porque no había ninguna instalada.

### 2. Pasar la web a Cloudflare (mejora, sin fecha)

Apuntado el 8 de diciembre de 2026. No es urgente: la web funciona bien como está. La idea es mover solo la web de GitHub Pages a Cloudflare Pages (plan gratuito), con el DNS del dominio en Cloudflare; el servidor de contratación se queda en Railway. Qué se gana:

- **Cabeceras de seguridad.** GitHub Pages no deja configurarlas (HSTS, protección contra incrustar la web en otra página). En Cloudflare Pages van en un archivo `_headers` del repositorio.
- **Publicar solo la web.** Se elige qué carpeta se publica, así que `servidor/`, `herramientas/` y este README dejan de salir en la web (punto 7 de la auditoría de seguridad).
- **Protección delante del chat**, más adelante: límites y filtro de bots antes de que una petición llegue a Railway.

Qué cuesta: una cuenta más de la banda (con verificación en dos pasos) y cambiar los servidores de nombres del dominio, que hoy están en Namecheap, copiando antes todos los registros DNS. El dominio sigue registrado donde está. Al terminar se apaga GitHub Pages.

Hacerlo después de la reescritura del historial del repositorio, no a la vez.

## Vídeos

Las tarjetas de «En directo» abren el reproductor oficial de Instagram en una ventana sobre la página. El contenido de Instagram solo se carga al pulsar reproducir; antes no se hace ninguna petición a sus servidores, así que no depende del aviso de cookies. Sin JavaScript, cada tarjeta es un enlace normal al vídeo.

Para cambiar un vídeo: en `index.html`, sustituir el identificador del reel (en `href` y en `data-reel`) y su portada en `assets/img/videos/`.

## Playlist

La sección «Repertorio» muestra el reproductor oficial de Spotify con la playlist de la banda. Igual que los vídeos, solo se carga al pulsar.

Para cambiar de playlist: en `index.html`, sustituir el identificador en los dos enlaces de la sección y en `data-spotify`. La cinta de artistas que hay debajo es texto fijo: si cambia el repertorio, hay que actualizarla a mano (aparece dos veces, una oculta para lectores de pantalla y buscadores y otra visible).

## Vídeo del hero

El hero lleva un vídeo de fondo en la mitad izquierda, que se funde con el rayo de la derecha. Va sin sonido, en bucle y alojado en la propia web (`assets/video/hero.mp4`), así que no añade cookies ni peticiones a terceros.

Solo se descarga cuando va a reproducirse, y no arranca hasta que el hero ya se ve (algo más de un segundo después de entrar): mientras tanto se ve la imagen fija, que es el fotograma desde el que sigue el vídeo. Con «reducir movimiento» o con el ahorro de datos del navegador activado no se descarga: queda la imagen fija `assets/video/hero-poster.webp`. Se para al salir de pantalla.

Para cambiarlo, sustituir esos dos archivos con los mismos nombres. El vídeo va en vertical, en blanco y negro y sin pista de audio; conviene que pese menos de 2 MB. Con `ffmpeg`:

```bash
ffmpeg -i original.mp4 -an -vf "hue=s=0,eq=contrast=1.12,fade=t=in:st=0:d=0.25,fade=t=out:st=FIN:d=0.5,format=yuv420p" -c:v libx264 -preset veryslow -crf 30 -movflags +faststart assets/video/hero.mp4
```

```bash
ffmpeg -ss 0.3 -i assets/video/hero.mp4 -frames:v 1 -quality 70 assets/video/hero-poster.webp
```

`FIN` es la duración del vídeo menos medio segundo: el fundido a negro del final y el del principio disimulan el salto del bucle. La imagen fija se saca en el segundo 0,3, ya pasado el fundido inicial; es el mismo punto desde el que arranca el vídeo la primera vez (`FROM` en `initHeroVideo`, en `js/main.js`), así que si se cambia uno hay que cambiar el otro. Si el vídeo pasa de 2 MB, subir `-crf` (el actual va con 32).

## Accesibilidad y movimiento

Con la opción del sistema «reducir movimiento» activada, la web se muestra sin intro, sin rayos y con el fondo estático.

La intro solo se ve en la primera carga de cada sesión del navegador; en las siguientes, la página entra directamente. Para eso se guarda una marca en `sessionStorage` (`himnoticos-intro`), explicada en la sección de cookies de `legal.html`. El rótulo de escenarios se puede parar con su botón «Pausar» o, con ratón, dejando el puntero encima.
