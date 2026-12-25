# OpenCode · Notificaciones Android/Termux

Plugin TUI para **OpenCode V2** que envía notificaciones nativas de Android mediante `termux-notification`, con soporte para **abrir directamente la pestaña de la sesión que originó la notificación** al tocarla.

Probado con OpenCode `v2.6.4` en Termux (Android).

## Características

- **Notificaciones con contexto**: título con el nombre de la sesión (o el directorio si aún no tiene título) y contenido con el detalle real del evento.
- **Avisos de resultado**: ejecución completada, fallida (incluye el mensaje de error) o interrumpida (con el motivo).
- **Permisos y formularios**: notifica solicitudes de permiso y preguntas pendientes; las de subagentes usan el título y la navegación de la sesión raíz.
- **IDs independientes**: cada resultado, permiso y formulario tiene su propia notificación, así no se sobrescriben entre sí.
- **Limpieza automática**:
  - Elimina la notificación de permiso al responderse.
  - Elimina la notificación de formulario al responderse o cancelarse.
  - Quita el resultado anterior al iniciar una nueva ejecución.
  - Limpia notificaciones pendientes cuando termina la ejecución y todas las de la sesión al archivarla o eliminarla.
  - Solo oculta el aviso de resultado cuando Termux está en primer plano y la pestaña activa de la TUI es la sesión que lo emitió, tras 5 s desde que se mostró (para dejar que suene la notificación). Si Termux está en segundo plano o estás en otra pestaña, la notificación se conserva.
- **Menos ruido**:
  - Ignora los eventos de finalización de sesiones hijas/subagentes.
  - Ignora las interrupciones con motivo `shutdown` (apagado del servidor).
- **Toque para abrir la sesión**: al tocar la notificación se abre Termux y la TUI navega a la pestaña de la sesión correspondiente.
- **Aviso con sonido aun estando en la sesión**: si una sesión termina mientras la estás viendo con Termux en primer plano, la notificación sale igualmente y se mantiene al menos 5 s (para que Android reproduzca el sonido) antes de ocultarse; si Termux está en segundo plano, permanece hasta que vuelvas y abras esa pestaña.
- **Contenido saneado**: colapsa saltos de línea/espacios y recorta título (64 caracteres) y contenido (200 caracteres).

## Requisitos

- Android con **Termux** y **Termux:API** (app instalada).
- Paquete `termux-api` en Termux:
  ```bash
  pkg install termux-api
  ```
- **OpenCode V2** con soporte de plugins TUI (probado con `v2.6.4`).
- Permiso de notificaciones para Termux:API (y en Android 10+ permitir "Mostrar sobre otras apps" / "Display over other apps" para Termux si quieres que `am start` traiga la app al frente desde segundo plano).
- Rutas estándar de Termux (`/data/data/com.termux/files/home` y `/data/data/com.termux/files/usr/bin`).

## Instalación

### Opción A: copiar los archivos

```bash
mkdir -p ~/.config/opencode/plugins/termux-notifications ~/.termux
cp tui.ts ~/.config/opencode/plugins/termux-notifications/tui.ts
cp opencode-notify-action.sh ~/.termux/opencode-notify-action.sh
chmod +x ~/.termux/opencode-notify-action.sh
```

### Opción B: clonar el repositorio como plugin

```bash
git clone https://github.com/rudiel1997/opencode-termux-notifications.git \
  ~/.config/opencode/plugins/opencode-termux-notifications
mkdir -p ~/.termux
cp ~/.config/opencode/plugins/opencode-termux-notifications/opencode-notify-action.sh \
  ~/.termux/opencode-notify-action.sh
chmod +x ~/.termux/opencode-notify-action.sh
```

OpenCode recarga los plugins automáticamente al detectar cambios; no hace falta reiniciar. Puedes comprobar que está cargado con:

```bash
opencode plugin list
```

> El script de acción debe estar en `~/.termux/opencode-notify-action.sh`; el plugin lo invoca desde esa ruta.

## Cómo funciona

### Eventos

| Evento | Acción |
|---|---|
| `session.execution.succeeded` | Notificación de sesión completada. |
| `session.execution.failed` | Notificación con el mensaje de error. |
| `session.execution.interrupted` | Notificación con el motivo (`user`, `inactivity`, `superseded`); ignora `shutdown`. |
| `permission.asked` | Notificación con la acción y los primeros recursos del permiso. |
| `permission.replied` | Elimina la notificación del permiso respondido. |
| `form.created` | Notificación con el título de la pregunta. |
| `form.replied` / `form.cancelled` | Elimina la notificación del formulario. |
| `session.execution.started` | Quita la notificación del resultado anterior de esa sesión. |
| `session.viewed` | Dispara la comprobación de ocultado; solo oculta si Termux está en primer plano y la pestaña actual es la sesión emisora. |
| `session.archived` / `session.deleted` | Quita todas las notificaciones de la sesión. |

Los eventos de sesiones hijas se ignoran para resultados e interrupciones. Los permisos y formularios de hijas se muestran usando el título de la sesión raíz.

### Limpieza al entrar en la sesión

- `session.viewed` puede emitirse aunque Termux esté en segundo plano (la TUI puede seguir creyéndose enfocada), así que no se usa como único criterio.
- El plugin revisa cada 250 ms (y al mostrar la notificación o recibir `session.viewed`) dos condiciones:
  1. **Termux en primer plano**: `isTermuxForeground()` exige que `/proc/<pid de com.termux>/oom_score_adj` del proceso principal sea `<= 0` y que la pantalla esté encendida según `debug.tracing.screen_state` (`2` = encendida; `1` = apagada; `3/4` = doze). En HyperOS el proceso de Termux puede quedar en `50`, `150` o `200` en segundo plano, así que un umbral `< 200` daba falsos positivos; tampoco se considera primer plano con la pantalla apagada.
  2. **Pestaña actual**: `context.ui.router.current()` debe ser `{ type: "session" }` y corresponder a la sesión raíz que emitió la notificación (`isCurrentSession`).
- Si ambas se cumplen:
  - La notificación permanece visible al menos `ALERT_GRACE_MS` (5 s por defecto) desde que se mostró para que Android reproduzca el sonido; luego se elimina.
  - Si ya pasó ese margen, se elimina de inmediato.
  - El temporizador revalida ambas condiciones al vencer: si pasaste a segundo plano o cambiaste de pestaña, la notificación no se oculta.
- Si Termux está en segundo plano, la pantalla está apagada o la sesión no es la pestaña activa, la notificación se queda; al volver a primer plano con la pantalla encendida y abrir esa pestaña, se oculta (inmediatamente si ya pasó la gracia).
- Cada ocultado automático escribe una línea `=== Auto-hide … ===` en `~/.termux/opencode-notify.log` con `pid`, `adj`, `screen` y la ruta actual, para poder diagnosticar falsos positivos.
- Para depuración o ROMs con otra política de OOM se puede forzar con `OPENCODE_NOTIFY_FOREGROUND=1` (siempre primer plano) o `OPENCODE_NOTIFY_FOREGROUND=0` (siempre segundo plano) al lanzar OpenCode.
- Las notificaciones de permisos y formularios pendientes no se auto-ocultan al ver la sesión: se eliminan cuando se responden o cancelan; al terminar la ejecución también se limpian las pendientes de esa sesión.
- Las eliminaciones usan IDs deterministas (`opencode-done-…`, `opencode-permission-…`, `opencode-form-…`) y el registro `opencode-notify-active.json`, así que siguen funcionando aunque el plugin se haya recargado o la TUI se haya reiniciado después de mostrar la notificación.

### Toque en la notificación

1. Cada notificación guarda como `--action` una llamada a `~/.termux/opencode-notify-action.sh` con el ID de la sesión raíz.
2. El script escribe el ID de forma atómica en `~/.termux/opencode-notify-target` y lanza Termux con `am start`.
3. El plugin revisa ese archivo cada 250 ms:
   - Si la sesión se abrió hace menos de 30 s, llama a `context.ui.tabs.focus(sessionID)` para abrir/enfocar la pestaña.
   - Si las pestañas están desactivadas, usa `context.ui.router.navigate({ type: "session", sessionID })`.
   - Después elimina el archivo.
4. Los archivos con más de 30 s se descartan para no navegar por taps antiguos. Si la TUI aún no está lista, se reintenta en el siguiente ciclo.

## Archivos y rutas

| Archivo | Uso |
|---|---|
| `tui.ts` | Plugin TUI de OpenCode. Se instala en `~/.config/opencode/plugins/termux-notifications/tui.ts` (o se carga desde el repo clonado). |
| `opencode-notify-action.sh` | Acción al tocar la notificación. Debe estar en `~/.termux/opencode-notify-action.sh` con permisos de ejecución. |
| `~/.termux/opencode-notify-target` | Archivo temporal de comunicación entre la acción y el plugin (se borra al consumirse). |
| `~/.termux/opencode-notify-active.json` | Registro de notificaciones activas por sesión; permite limpiarlas aunque la TUI se recargue o reinicie. |
| `~/.termux/opencode-notify.log` | Registro de cada toque de notificación, salida de `am start` y líneas `Auto-hide` con el diagnóstico de primer plano. |

## Prueba manual

Puedes probar el toque con una notificación manual usando el ID de una sesión existente (por ejemplo, la salida de `opencode session list`):

```bash
SESION="<ID_DE_SESION>"
termux-notification \
  -t "OpenCode · Prueba" \
  -c "Toca para abrir esta sesión" \
  --priority high \
  --id opencode-prueba \
  --action "$HOME/.termux/opencode-notify-action.sh '$SESION'"
```

Al tocar la notificación debería abrirse Termux y navegar a la sesión indicada.

## Notas y limitaciones

- El plugin está pensado para OpenCode V2; la API de plugins de V1 no es compatible.
- Las rutas de binarios (`/data/data/com.termux/files/usr/bin/...`) y de inicio son las de Termux estándar (`com.termux`). Si usas un fork de Termux con otro paquete/prefijo, ajusta las constantes en `tui.ts` y el script.
- Si OpenCode está conectado a un servidor remoto o la sesión pertenece a otro proyecto, la navegación depende de que la TUI pueda cargar esa sesión en su ubicación actual.
- Si la TUI está cerrada, el archivo de solicitud permanece hasta 30 s; si OpenCode tarda más en arrancar, el toque podría caducar.

## Créditos

- [OpenCode](https://github.com/anomalyco/opencode) (MIT): proyecto para el que se escribió este plugin; se usan su API de plugins TUI y sus eventos, sin reutilizar código fuente de OpenCode.
- [Termux](https://github.com/termux/termux-app) y [Termux:API](https://github.com/termux/termux-api): comandos `termux-notification`, `termux-notification-remove` y `am start` que invoca el plugin; no se reutiliza código de esos proyectos.
- Este plugin es código original de `rudiel1997` y se distribuye bajo licencia MIT (ver [`LICENSE`](LICENSE)).

## Licencia

MIT
