import { Plugin } from "@opencode/plugin/tui"
import { spawn } from "child_process"
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync } from "fs"

const BIN = "/data/data/com.termux/files/usr/bin/termux-notification"
const REMOVE_BIN = "/data/data/com.termux/files/usr/bin/termux-notification-remove"
const ACTION_SCRIPT = "/data/data/com.termux/files/home/.termux/opencode-notify-action.sh"
const REQUEST_DIR = "/data/data/com.termux/files/home/.termux"
const REQUEST_FILE = `${REQUEST_DIR}/opencode-notify-target`
const REQUEST_MAX_AGE_MS = 30_000
const REQUEST_POLL_MS = 250

const MAX_TITLE = 64
const MAX_CONTENT = 200
const VIEW_CLEAR_DELAY_MS = 5000

const INTERRUPT_REASON: Record<string, string> = {
  user: "por el usuario",
  inactivity: "por inactividad",
  superseded: "reemplazada por un nuevo mensaje",
}

function run(bin: string, args: string[]): void {
  try {
    const child = spawn(bin, args, { detached: true, stdio: "ignore" })
    child.on("error", () => {})
    child.unref()
  } catch {
    // Las notificaciones nunca deben interrumpir OpenCode.
  }
}

function clean(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
}

function clip(value: string, max: number): string {
  const text = clean(value)
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function basename(path: unknown): string {
  const text = clean(path)
  if (!text) return ""
  const parts = text.split("/").filter(Boolean)
  return parts[parts.length - 1] ?? ""
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function openAction(rootID: string): string {
  return `${shellQuote(ACTION_SCRIPT)} ${shellQuote(rootID)}`
}

function notify(rootID: string, id: string, title: string, content: string): void {
  run(BIN, [
    "-t", clip(title, MAX_TITLE),
    "-c", clip(content, MAX_CONTENT),
    "--priority", "high",
    "--id", id,
    "--action", openAction(rootID),
  ])
}

function removeNotification(id: string): void {
  run(REMOVE_BIN, [id])
}

export default Plugin.define({
  id: "termux-notifications",
  setup(context) {
    // Notificación visible -> sesión raíz a la que pertenece.
    const visible = new Map<string, string>()

    const rootOf = (sessionID: string): string => {
      try {
        return context.data.session.root(sessionID) ?? sessionID
      } catch {
        return sessionID
      }
    }

    const isChildSession = (sessionID: string): boolean => {
      const session = context.data.session.get(sessionID)
      if (session?.parentID) return true
      return rootOf(sessionID) !== sessionID
    }

    const titleFor = (rootID: string, fallbackSessionID?: string): string => {
      const session =
        context.data.session.get(rootID) ??
        (fallbackSessionID ? context.data.session.get(fallbackSessionID) : undefined)
      const label = clean(session?.title) || basename(session?.location?.directory)
      return label ? `OpenCode · ${clip(label, 45)}` : "OpenCode"
    }

    const doneID = (rootID: string): string => `opencode-done-${rootID}`
    const permissionID = (requestID: string): string => `opencode-permission-${requestID}`
    const formID = (id: string): string => `opencode-form-${id}`

    const show = (rootID: string, id: string, title: string, content: string): void => {
      visible.set(id, rootID)
      notify(rootID, id, title, content)
    }

    const openSession = (sessionID: string): boolean => {
      try {
        if (context.ui.tabs.enabled() && context.ui.tabs.focus(sessionID)) return true
        context.ui.router.navigate({ type: "session", sessionID })
        return true
      } catch {
        return false
      }
    }

    const consumeOpenRequest = (): void => {
      try {
        if (!existsSync(REQUEST_FILE)) return
        if (Date.now() - statSync(REQUEST_FILE).mtimeMs > REQUEST_MAX_AGE_MS) {
          unlinkSync(REQUEST_FILE)
          return
        }
        const sessionID = readFileSync(REQUEST_FILE, "utf8").trim()
        if (!sessionID || openSession(sessionID)) unlinkSync(REQUEST_FILE)
      } catch {
        // Reintentar en el siguiente ciclo.
      }
    }

    let poll: ReturnType<typeof setInterval> | undefined
    try {
      mkdirSync(REQUEST_DIR, { recursive: true })
      poll = setInterval(consumeOpenRequest, REQUEST_POLL_MS)
      consumeOpenRequest()
    } catch {
      // Sin canal para abrir sesiones; las notificaciones siguen funcionando.
    }

    const dismiss = (id: string): void => {
      if (!visible.delete(id)) return
      removeNotification(id)
    }

    const dismissSession = (rootID: string): void => {
      for (const [id, owner] of visible) {
        if (owner !== rootID) continue
        visible.delete(id)
        removeNotification(id)
      }
    }

    const dismissPending = (rootID: string): void => {
      for (const [id, owner] of visible) {
        if (owner !== rootID || id === doneID(rootID)) continue
        visible.delete(id)
        removeNotification(id)
      }
    }

    const stops = [
      context.data.on("session.execution.started", (event) => {
        const sessionID = event.data.sessionID
        if (isChildSession(sessionID)) return
        const rootID = rootOf(sessionID)
        dismiss(doneID(rootID))
      }),

      context.data.on("session.execution.succeeded", (event) => {
        const sessionID = event.data.sessionID
        if (isChildSession(sessionID)) return
        const rootID = rootOf(sessionID)
        dismissPending(rootID)
        show(rootID, doneID(rootID), titleFor(rootID, sessionID), "Ejecución completada.")
      }),

      context.data.on("session.execution.failed", (event) => {
        const sessionID = event.data.sessionID
        if (isChildSession(sessionID)) return
        const rootID = rootOf(sessionID)
        dismissPending(rootID)
        const detail = clean(event.data.error?.message)
        show(
          rootID,
          doneID(rootID),
          titleFor(rootID, sessionID),
          detail ? `Error: ${clip(detail, MAX_CONTENT - 7)}` : "La ejecución ha fallado.",
        )
      }),

      context.data.on("session.execution.interrupted", (event) => {
        const sessionID = event.data.sessionID
        if (isChildSession(sessionID)) return
        // Al apagar el servidor se interrumpen todas las sesiones: no avisar.
        if (event.data.reason === "shutdown") return
        const rootID = rootOf(sessionID)
        dismissPending(rootID)
        const reason = INTERRUPT_REASON[event.data.reason]
        show(
          rootID,
          doneID(rootID),
          titleFor(rootID, sessionID),
          reason ? `Ejecución interrumpida (${reason}).` : "Ejecución interrumpida.",
        )
      }),

      context.data.on("permission.asked", (event) => {
        const { id, sessionID, action, resources } = event.data
        const rootID = rootOf(sessionID)
        const refs = (resources ?? []).slice(0, 2).join(", ")
        const detail = [clean(action), clean(refs)].filter(Boolean).join(" — ")
        show(
          rootID,
          permissionID(id),
          titleFor(rootID, sessionID),
          detail ? `Permiso requerido: ${detail}` : "Solicitud de permiso pendiente.",
        )
      }),

      context.data.on("permission.replied", (event) => {
        dismiss(permissionID(event.data.requestID))
      }),

      context.data.on("form.created", (event) => {
        const form = event.data.form
        const rootID = rootOf(form.sessionID)
        const detail = clean(form.title)
        show(
          rootID,
          formID(form.id),
          titleFor(rootID, form.sessionID),
          detail ? `Pregunta: ${detail}` : "Pregunta pendiente de respuesta.",
        )
      }),

      context.data.on("form.replied", (event) => {
        dismiss(formID(event.data.id))
      }),

      context.data.on("form.cancelled", (event) => {
        dismiss(formID(event.data.id))
      }),

      context.data.on("session.viewed", (event) => {
        // Si la sesión ya llevaba un rato inactiva, el usuario acaba de abrirla.
        if (event.created - event.data.idle < VIEW_CLEAR_DELAY_MS) return
        const rootID = rootOf(event.data.sessionID)
        dismiss(doneID(rootID))
      }),

      context.data.on("session.archived", (event) => {
        dismissSession(rootOf(event.data.sessionID))
      }),

      context.data.on("session.deleted", (event) => {
        dismissSession(rootOf(event.data.sessionID))
      }),
    ]

    return () => {
      if (poll) clearInterval(poll)
      for (const stop of stops) {
        try {
          stop()
        } catch {
          // Ignorar errores durante la limpieza.
        }
      }
    }
  },
})
