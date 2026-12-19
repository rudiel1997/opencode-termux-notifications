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
  - Al marcar la sesión como vista, oculta el aviso de resultado tras un margen de 5 s desde que se mostró (o de inmediato si ya pasó ese tiempo), dejando que suene la notificación.
- **Menos ruido**:
  - Ignora los eventos de finalización de sesiones hijas/subagentes.
  - Ignora las interrupciones con motivo `shutdown` (apagado del servidor).
- **Toque para abrir la sesión**: al tocar la notificación se abre Termux y la TUI navega a la pestaña de la sesión correspondiente.
- **Aviso con sonido aun estando en la sesión**: si una sesión termina mientras la estás viendo, la notificación sale igualmente y se mantiene al menos 5 s (para que Android reproduzca el sonido) antes de ocultarse.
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
| `session.viewed` | Oculta el resultado tras 5 s desde que apareció (o de inmediato si ya pasó ese margen), para que suene el sonido de Android. |
| `session.archived` / `session.deleted` | Quita todas las notificaciones de la sesión. |

Los eventos de sesiones hijas se ignoran para resultados e interrupciones. Los permisos y formularios de hijas se muestran usando el título de la sesión raíz.

### Limpieza al entrar en la sesión

- `session.viewed` se emite cuando la TUI marca una sesión como vista (por ejemplo, al abrirla o al estar mirándola cuando termina). En ese momento se programa el ocultado de la notificación de resultado:
  - Si la notificación acaba de mostrarse, permanece visible al menos `ALERT_GRACE_MS` (5 s por defecto) para que Android tenga tiempo de reproducir el sonido; luego se elimina.
  - Si la sesión se ve cuando ya pasó ese margen, se elimina de inmediato.
  - Si `session.viewed` llegara antes que el evento de fin, el margen se programa igualmente al mostrarse la notificación (ventana de 2 s).
  - El margen se puede ajustar cambiando `ALERT_GRACE_MS` en `tui.ts`.
- Las notificaciones de permisos y formularios pendientes se eliminan cuando se responden o cancelan; al terminar la ejecución también se limpian las pendientes de esa sesión.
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
| `~/.termux/opencode-notify.log` | Registro de cada toque de notificación y salida de `am start`. |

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
