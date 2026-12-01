// The only bridge between a window's page and the rest of the system.
import { contextBridge, ipcRenderer, webUtils } from "electron";

let streamCounter = 0;
const streamHandlers = new Map<string, (event: unknown) => void>();
ipcRenderer.on("engine:event", (_e, key: string, event: unknown) => streamHandlers.get(key)?.(event));

const api = {
  engine: {
    call: (method: string, params: unknown = {}) => ipcRenderer.invoke("engine:call", method, params),
    /**
     * Streams events to `onEvent`. `onCancel` receives a function that cancels
     * the request (an AbortSignal can't cross the context bridge; functions can).
     */
    stream: async (method: string, params: unknown, onEvent: (event: unknown) => void, onCancel?: (cancel: () => void) => void) => {
      const key = `${Date.now()}-${++streamCounter}`;
      streamHandlers.set(key, onEvent);
      onCancel?.(() => ipcRenderer.send("engine:cancel", key));
      try {
        return await ipcRenderer.invoke("engine:stream", key, method, params);
      } finally {
        streamHandlers.delete(key);
      }
    },
  },
  fs: {
    readText: (path: string): Promise<string> => ipcRenderer.invoke("fs:readText", path),
    writeText: (path: string, text: string): Promise<void> => ipcRenderer.invoke("fs:writeText", path, text),
    mkdir: (path: string): Promise<void> => ipcRenderer.invoke("fs:mkdir", path),
    remove: (path: string): Promise<void> => ipcRenderer.invoke("fs:remove", path),
    rename: (from: string, to: string): Promise<void> => ipcRenderer.invoke("fs:rename", from, to),
    copy: (from: string, to: string): Promise<void> => ipcRenderer.invoke("fs:copy", from, to),
    exists: (path: string): Promise<boolean> => ipcRenderer.invoke("fs:exists", path),
    stat: (path: string): Promise<{ isDirectory: boolean; isFile: boolean; size: number; mtimeMs: number } | null> => ipcRenderer.invoke("fs:stat", path),
    /** Files in a folder (hidden ones skipped), optionally recursive. */
    list: (dir: string, recursive = false): Promise<string[]> => ipcRenderer.invoke("fs:list", dir, recursive),
    /** The path of a file dropped onto the page. */
    pathForFile: (file: File): string => webUtils.getPathForFile(file),
  },
  dialog: {
    open: (options: Record<string, unknown>): Promise<string[]> => ipcRenderer.invoke("dialog:open", options),
    save: (options: Record<string, unknown>): Promise<string | null> => ipcRenderer.invoke("dialog:save", options),
    /** Returns the index of the button pressed. */
    message: (options: Record<string, unknown>): Promise<number> => ipcRenderer.invoke("dialog:message", options),
  },
  /** Saved sessions (`.diffactly` folders); see main/sessions.ts. Errors come back as `{ error }`. */
  session: {
    read: (path: string): Promise<{ manifest?: unknown; texts?: Record<string, string>; error?: string }> => ipcRenderer.invoke("session:read", path),
    write: (path: string, manifest: string, texts: Record<string, string>, previous: Record<string, string> | null): Promise<{ error?: string }> =>
      ipcRenderer.invoke("session:write", path, manifest, texts, previous),
    /** For a window that's closing: returns once the session is on disk. */
    writeSync: (path: string, manifest: string, texts: Record<string, string>, previous: Record<string, string> | null): { error?: string } =>
      ipcRenderer.sendSync("session:writeSync", path, manifest, texts, previous),
    /** True when another window has the session open (it comes forward). */
    openElsewhere: (path: string): Promise<boolean> => ipcRenderer.invoke("session:openElsewhere", path),
    /** Tells which session this window has open (undefined: none). */
    claim: (path?: string) => ipcRenderer.send("session:claim", path),
  },
  shell: {
    showItem: (path: string): Promise<void> => ipcRenderer.invoke("shell:showItem", path),
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke("shell:openExternal", url),
  },
  clipboard: {
    read: (): Promise<string> => ipcRenderer.invoke("clipboard:read"),
    write: (text: string): Promise<void> => ipcRenderer.invoke("clipboard:write", text),
  },
  secrets: {
    get: (key: string): Promise<string> => ipcRenderer.invoke("secrets:get", key),
    set: (key: string, value: string): Promise<void> => ipcRenderer.invoke("secrets:set", key, value),
  },
  app: {
    info: (): Promise<{ version: string; platform: string; arch: string; userData: string; documents: string; temp: string }> =>
      ipcRenderer.invoke("app:info"),
    pendingFiles: (): Promise<string[]> => ipcRenderer.invoke("app:pendingFiles"),
    addRecent: (path: string): Promise<void> => ipcRenderer.invoke("app:addRecent", path),
    setTheme: (source: "system" | "dark" | "light") => ipcRenderer.send("theme:set", source),
    setMenuState: (state: unknown) => ipcRenderer.send("menu:state", state),
    setTitle: (title: string) => ipcRenderer.send("window:title", title),
    newWindow: (files?: string[]) => ipcRenderer.send("window:new", files),
    closeWindow: () => ipcRenderer.send("window:close"),
    focusWindow: () => ipcRenderer.send("window:focus"),
    onCommand: (handler: (id: string) => void) => { ipcRenderer.on("command", (_e, id: string) => handler(id)); },
    onOpenFiles: (handler: (paths: string[]) => void) => { ipcRenderer.on("open-files", (_e, paths: string[]) => handler(paths)); },
  },
};

export type DiffactlyAPI = typeof api;
contextBridge.exposeInMainWorld("diffactly", api);
