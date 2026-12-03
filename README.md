# Fanfic Note — Guía de despliegue y uso en otros dispositivos

Fanfic Note es una **web app instalable (PWA)** hecha solo con HTML, CSS y JavaScript. No tiene servidor, base de datos en la nube ni cuentas: **tus textos se guardan en el propio navegador del dispositivo** (IndexedDB). Por eso publicarla es muy sencillo (basta un hosting de archivos estáticos), pero hay que entender cómo se mueven los datos entre dispositivos (sección 5).

---

## 1. Antes de empezar

**Qué hay en la carpeta**

```
index.html            ← debe quedar en la raíz del sitio
manifest.json
service-worker.js
css/  js/  vendor/  icons/
README.md
```

**Requisitos para que funcione como app instalable y sin conexión**

| Requisito | Detalle |
|---|---|
| **HTTPS** | El service worker (modo sin conexión) y la instalación solo funcionan en HTTPS (o en `localhost`). Todos los hostings de esta guía lo incluyen gratis. |
| **Sin compilar** | No hay que ejecutar `npm build` ni nada parecido: se suben los archivos tal cual. |
| **Rutas relativas** | La app funciona tanto en la raíz de un dominio como en una subcarpeta (por ejemplo, GitHub Pages). |

> ⚠️ **No abras `index.html` con doble clic.** Los módulos de JavaScript y el service worker necesitan un servidor, aunque sea local.

---

## 2. Probarla en tu computadora (opcional)

Elige una de estas opciones:

- **VS Code + Live Server:** instala la extensión *Live Server*, abre la carpeta, clic derecho en `index.html` → *Open with Live Server*.
- **Node.js:** en una terminal dentro de la carpeta, ejecuta `npx serve` y abre la dirección que muestra (por ejemplo `http://localhost:3000`).
- **Python (si lo tienes):** `python -m http.server 8000` y abre `http://localhost:8000`.

---

## 3. Publicarla en Internet (hosting gratuito)

Elige **una** opción. Todas sirven archivos estáticos con HTTPS.

| Opción | Dificultad | ¿Permanente? | Ideal para |
|---|---|---|---|
| **Netlify** (arrastrar y soltar) | ⭐ Muy fácil | Sí, si reclamas el sitio con una cuenta gratis | Salir rápido, sin Git |
| **Cloudflare Drop / Pages** | ⭐ Muy fácil | Sí, si reclamas el sitio con una cuenta gratis | Subir un `.zip` o una carpeta |
| **GitHub Pages** | ⭐⭐ Fácil | Sí | Mantener la app a largo plazo y llevar historial de cambios |

### Opción A — Netlify (arrastrar y soltar)

1. Descomprime el `.zip`. Debes tener una carpeta con `index.html` dentro.
2. Entra a **https://app.netlify.com/drop**.
3. **Arrastra la carpeta completa** a la página (o usa el botón para elegirla).
4. En unos segundos aparece una dirección como `https://nombre-aleatorio.netlify.app`.
5. **⚠️ Reclama el sitio:** si no inicias sesión, Netlify **borra los sitios anónimos en aproximadamente una hora**. Pulsa *Claim this site* / *Sign up* y crea una cuenta gratuita para conservarlo.
6. (Recomendado) En *Site configuration → Change site name* elige un nombre fácil de recordar, **antes de empezar a usar la app en serio** (ver advertencia de la sección 5.3).

**Para actualizar después:** entra a tu sitio en Netlify → pestaña *Deploys* y arrastra de nuevo la carpeta actualizada.

### Opción B — Cloudflare Drop

1. Entra a **https://www.cloudflare.com/drop/**.
2. Sube la **carpeta o el `.zip`** de la app.
3. Obtendrás una dirección temporal. **Pulsa *Claim*** e inicia sesión o crea una cuenta gratis para que el sitio sea permanente (los sitios sin reclamar caducan en aproximadamente una hora).
4. Para actualizar más adelante, vuelve a subir los archivos desde tu panel de Cloudflare (*Workers & Pages*).

### Opción C — GitHub Pages

1. Crea una cuenta en **https://github.com** y un repositorio **público** nuevo (por ejemplo `fanfic-note`).
2. Pulsa *Add file → Upload files* y sube **el contenido de la carpeta** (que `index.html` quede en la raíz del repositorio, no dentro de otra carpeta). Pulsa *Commit changes*.
3. Ve a *Settings → Pages*. En *Build and deployment* elige **Source: Deploy from a branch**, rama **main** y carpeta **/ (root)**. Guarda.
4. Espera 1 a 3 minutos. La dirección será `https://TU-USUARIO.github.io/fanfic-note/`.
5. Para actualizar: sube de nuevo los archivos modificados con *Upload files* (o usa Git si lo conoces).

> 💡 **Subir desde un teléfono o tablet sin computadora:** Cloudflare Drop acepta un `.zip` mediante el selector de archivos, y GitHub permite subir archivos desde el navegador. En el móvil puede resultar más incómodo; si puedes, usa una computadora para la primera publicación.

---

## 4. Actualizar la app ya publicada (muy importante)

La app guarda sus archivos en caché para funcionar sin conexión (estrategia *cache-first*). Si subes cambios **sin cambiar la versión de la caché**, los dispositivos seguirán mostrando la versión vieja.

**Cada vez que cambies cualquier archivo:**

1. Abre `service-worker.js` y cambia el número de versión de la caché. Por ejemplo, de `fanficnote-v11` a `fanficnote-v12`.
2. Vuelve a subir los archivos (según tu hosting).
3. La próxima vez que alguien abra la app con conexión, verá el aviso **«Nueva versión disponible»** con el botón **Recargar**.

Si una versión vieja se queda atascada: cierra todas las pestañas o ventanas de la app, ábrela otra vez y pulsa *Recargar* en el aviso. **No borres los datos del sitio** sin hacer antes un respaldo (sección 6).

---

## 5. Usarla desde otro dispositivo

### 5.1 Abrir e instalar

Abre la dirección de tu app en el otro dispositivo (teléfono, tablet u otra computadora) y, si quieres, instálala:

| Dispositivo | Cómo instalarla |
|---|---|
| **Android (Chrome)** | Menú ⋮ → *Instalar aplicación* o *Añadir a pantalla de inicio*. |
| **iPhone / iPad (Safari)** | Botón *Compartir* → *Añadir a pantalla de inicio*. Debe hacerse desde Safari. |
| **Windows / Mac / Linux (Chrome o Edge)** | Icono de instalar en la barra de direcciones, o menú → *Instalar Fanfic Note*. |

Una vez instalada y abierta con conexión al menos una vez, **funciona sin internet**.

**Accesos directos (Android):** al mantener pulsado el icono de la app aparecen *Continuar escribiendo* y *Nueva historia*. El sistema lee esa lista al instalar; si actualizaste la app y no aparecen, desinstálala y vuelve a instalarla (haz antes un respaldo).

### 5.2 Llevar tus datos de un dispositivo a otro

> **Los datos NO se sincronizan.** Cada dispositivo y cada navegador guarda su propia copia. Un dispositivo nuevo empieza vacío.

**Paso a paso:**

1. En el dispositivo **de origen**: abre el menú ☰ → **Exportar respaldo (Excel)**. Se descarga un archivo `FanficNote_respaldo_….xlsx`.
2. Envíate el archivo (correo, Google Drive, WhatsApp, cable USB, etc.).
3. En el dispositivo **de destino**: abre la app → ☰ → **Importar / Restaurar** y elige el archivo.
4. Verás un resumen (*colecciones, historias, capítulos*). Elige:
   - **Reemplazar todo:** deja el destino idéntico al respaldo. Si ya había datos, te pedirá escribir `RESTAURAR`.
   - **Combinar:** mezcla el respaldo con lo que ya existe; si un elemento está en ambos, se queda el modificado más recientemente.
5. Si algo sale mal, pulsa **Deshacer** en el aviso que aparece justo después.

> En un dispositivo vacío, la pantalla principal muestra directamente el botón **Restaurar respaldo**.

### 5.3 Avisos importantes sobre dónde viven los datos

- **Los datos pertenecen a la dirección web (origen).** Si cambias el nombre del sitio, el dominio o el nombre del repositorio, la app quedará "vacía" porque es otro origen. Elige tu dirección definitiva antes de empezar y, si la cambias, exporta e importa un respaldo.
- **Navegador distinto = datos distintos.** Lo escrito en Chrome no aparece en Firefox ni en Safari.
- **iPhone / iPad:** la app añadida a la pantalla de inicio normalmente usa un almacenamiento **separado** del de Safari. Si empiezas en Safari y luego la instalas, exporta e importa el respaldo. Además, Safari puede borrar los datos de sitios web que no usas durante varios días; instalarla en la pantalla de inicio reduce ese riesgo.
- **No borres "datos del sitio" ni "datos de navegación"** del navegador: eso elimina tus textos. Exporta un respaldo antes de limpiar el navegador, desinstalar la app o cambiar de teléfono.
- **Guarda los respaldos fuera del dispositivo** (Drive, correo, computadora). Un respaldo que solo queda en el mismo teléfono no te protege si el teléfono falla.
- **Haz un respaldo con frecuencia** (por ejemplo, tras cada sesión larga de escritura). La app aún no te lo recuerda automáticamente.

### 5.4 Probar en tu teléfono sin publicar (solo para pruebas)

Con la computadora y el teléfono en la **misma red Wi-Fi**, ejecuta `npx serve` y abre en el teléfono `http://IP-DE-TU-PC:3000`.
Limitación: como no es HTTPS, el navegador **no activa el modo sin conexión ni la instalación**. La app funciona en línea y guarda datos, pero para la experiencia completa debes publicarla (sección 3).

---

## 6. Solución de problemas

| Problema | Qué hacer |
|---|---|
| Pantalla en blanco o no carga | Estás abriendo `index.html` con doble clic. Usa un servidor (sección 2) o el sitio publicado. |
| GitHub Pages muestra *404* | Espera unos minutos; revisa que `index.html` esté en la **raíz** del repositorio y que Pages use la rama `main` y la carpeta `/ (root)`. Los nombres de archivo distinguen mayúsculas y minúsculas. |
| El sitio de Netlify/Cloudflare desapareció | Era un despliegue anónimo sin reclamar (caduca en ~1 hora). Súbelo otra vez y reclámalo con una cuenta gratuita. |
| No aparece la opción *Instalar* | Comprueba que usas **HTTPS**, que ya abriste la app una vez con conexión y que el navegador es compatible (en iPhone, Safari). |
| Sigo viendo una versión vieja | Cambia el número de versión en `service-worker.js` (sección 4), vuelve a subir y pulsa *Recargar* en el aviso. |
| Dejó de funcionar sin conexión | Abre la app con internet para que el navegador actualice su caché y vuelve a probar. |
| Perdí mis datos | Importa tu último respaldo (sección 5.2). Si no tienes respaldo, los datos borrados del navegador no se pueden recuperar. |
| Los accesos directos del icono no aparecen | Desinstala y vuelve a instalar la app (con respaldo previo). |

---

## 7. Qué guarda el respaldo (y qué no)

El respaldo en Excel incluye colecciones, historias, capítulos (con portadas, imágenes y notas al pie), línea del tiempo, widgets, metas y estadísticas, y la publicación de cada capítulo.
**No incluye** el historial de versiones ni la papelera de historias y colecciones: esos datos viven solo en el navegador. Si quieres conservar algo de la papelera, restáuralo antes de hacer el respaldo.
El **PIN** es una pantalla de bloqueo: no cifra los textos. Un respaldo restaurado trae consigo el PIN configurado.

---

## 8. Privacidad

El hosting solo entrega los archivos de la aplicación. **Tus historias nunca se envían a ningún servidor**: se quedan en el navegador de tu dispositivo y en los respaldos que tú mismo exportes.

---

## 9. Lista rápida (checklist)

- [ ] Descomprimí la app y `index.html` está en la raíz de lo que subo.
- [ ] La publiqué en Netlify, Cloudflare o GitHub Pages y **reclamé/confirmé** el sitio.
- [ ] Elegí mi dirección definitiva antes de empezar a escribir.
- [ ] La instalé en mi dispositivo y la abrí al menos una vez con conexión.
- [ ] Hice un primer respaldo y lo guardé **fuera** del dispositivo.
- [ ] Cada vez que actualizo archivos, cambio la versión de la caché en `service-worker.js`.
