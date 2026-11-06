import { openDB } from "idb";
import { useSyncExternalStore } from "react";
import {
  applyOperation,
  seedState,
  type DraftOperation,
  type Operation,
  type State,
} from "./model";

export type Config = {
  name: string;
  email: string;
  sheetUrl: string;
  ai: boolean;
};
type Failed = { operation: Operation; error: string };
type Saved = {
  base: State;
  pending: Operation[];
  failed: Failed[];
  config?: Config;
  lastSynced?: string;
  serverVersion?: number;
};
type View = Saved & {
  state: State;
  ready: boolean;
  status:
    "loading" | "syncing" | "online" | "offline" | "setup" | "login" | "error";
  message: string;
  storageError: boolean;
};
const initial = (): Saved => ({ base: seedState(), pending: [], failed: [] });
const db = openDB("rnd-home", 1, {
  upgrade(db) {
    db.createObjectStore("app");
  },
});
let saved = initial();
let view: View = {
  ...saved,
  state: saved.base,
  ready: false,
  status: "loading",
  message: "",
  storageError: false,
};
const listeners = new Set<() => void>();
const channel =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("rnd-home")
    : undefined;
let syncInProgress = false;
let lockQueue: Promise<unknown> = Promise.resolve();
function localLock<T>(fn: () => Promise<T>): Promise<T> {
  if (navigator.locks)
    return navigator.locks.request(
      "rnd-database",
      async () => await fn(),
    ) as unknown as Promise<T>;
  const result = lockQueue.then(fn);
  lockQueue = result.catch(() => {});
  return result;
}
function project(data: Saved) {
  let state = data.base;
  for (const operation of data.pending) {
    try {
      state = applyOperation(state, operation);
    } catch {
      /* Server returns a recoverable rejection after reconnect. */
    }
  }
  return state;
}
function publish(extra: Partial<View> = {}) {
  view = { ...view, ...saved, state: project(saved), ...extra };
  listeners.forEach((fn) => fn());
}
async function write(update: (data: Saved) => Saved) {
  try {
    await localLock(async () => {
      const database = await db;
      const current =
        ((await database.get("app", "household")) as Saved | undefined) ||
        saved;
      const next = update(current);
      await database.put("app", next, "household");
      saved = next;
    });
    publish({ storageError: false });
    channel?.postMessage("refresh");
  } catch {
    publish({
      storageError: true,
      message:
        "Device storage is unavailable or full. This change was not saved. Free some space and try again.",
    });
    throw new Error("Device storage unavailable.");
  }
}
export async function enqueue(draft: DraftOperation) {
  const operation = { ...draft, id: crypto.randomUUID() } as Operation;
  try {
    applyOperation(project(saved), operation);
    await write((current) => {
      return { ...current, pending: [...current.pending, operation] };
    });
    void sync();
    return true;
  } catch (e) {
    if (!view.storageError)
      publish({
        message: e instanceof Error ? e.message : "Could not save change.",
      });
    return false;
  }
}
async function api(path: string, body?: unknown): Promise<any> {
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "manual",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25_000),
  });
  if (
    response.type === "opaqueredirect" ||
    response.status === 401 ||
    response.status === 403
  )
    throw Object.assign(
      new Error(
        "Sign in to resume syncing. Your changes are saved on this device.",
      ),
      { login: true },
    );
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw new Error(
      "The server is not connected yet. Your lists are saved on this device.",
    );
  const data = (await response.json()) as any;
  if (!response.ok)
    throw Object.assign(new Error(data.error || "Could not sync."), {
      setup:
        response.status === 503 &&
        /setup|locked|connected|configured/i.test(data.error),
    });
  return data;
}
export async function sync() {
  if (syncInProgress || !view.ready) return;
  if (!navigator.onLine) {
    publish({
      status: "offline",
      message: "Offline. Changes are saved on this device.",
    });
    return;
  }
  syncInProgress = true;
  publish({ status: "syncing", message: "" });
  try {
    const config: Config = await api("/api/config");
    const current =
      ((await (await db).get("app", "household")) as Saved | undefined) ||
      saved;
    const operations = current.pending.slice(0, 40);
    const data = (await api(
      "/api/sync",
      operations.length ? { operations } : undefined,
    )) as {
      state: State;
      version: number;
      ack?: string[];
      rejected?: { id: string; error: string }[];
    };
    await write((latest) => {
      const removed = new Set([
        ...(data.ack || []),
        ...(data.rejected || []).map((r) => r.id),
      ]);
      const rejected = (data.rejected || []).flatMap((r) => {
        const operation = latest.pending.find((o) => o.id === r.id);
        return operation ? [{ operation, error: r.error }] : [];
      });
      return {
        ...latest,
        config,
        // A delayed response in another tab must not replace a newer snapshot.
        base:
          data.version >= (latest.serverVersion || 0)
            ? data.state
            : latest.base,
        serverVersion: Math.max(data.version, latest.serverVersion || 0),
        pending: latest.pending.filter((o) => !removed.has(o.id)),
        failed: [...latest.failed, ...rejected],
        lastSynced: new Date().toISOString(),
      };
    });
    publish({ status: "online", message: "" });
  } catch (e: any) {
    publish({
      status: e.login
        ? "login"
        : e.setup
          ? "setup"
          : navigator.onLine
            ? "error"
            : "offline",
      message:
        e.message ||
        "Waiting for a connection. Your changes are saved on this device.",
    });
  } finally {
    syncInProgress = false;
  }
  if (view.status === "online" && saved.pending.length) void sync();
}
export async function retryFailed() {
  await write((s) => ({
    ...s,
    pending: [...s.pending, ...s.failed.map((f) => f.operation)],
    failed: [],
  }));
  void sync();
}
export async function discardFailed() {
  await write((s) => ({ ...s, failed: [] }));
}
export function dismissMessage() {
  publish({ message: "" });
}
export async function forgetDevice() {
  if (saved.pending.length || saved.failed.length)
    throw new Error(
      "Sync or export pending changes before forgetting this device.",
    );
  await localLock(async () => {
    await (await db).delete("app", "household");
    saved = initial();
  });
  channel?.postMessage("refresh");
  const registrations = await navigator.serviceWorker?.getRegistrations();
  for (const registration of registrations || [])
    await registration.unregister();
  for (const key of await caches.keys())
    if (key.startsWith("rnd-")) await caches.delete(key);
  location.assign("/cdn-cgi/access/logout");
}
export function exportData() {
  const blob = new Blob(
    [
      JSON.stringify(
        { ...saved, exportedAt: new Date().toISOString() },
        null,
        2,
      ),
    ],
    { type: "application/json" },
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `rnd-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function useHousehold() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => view,
  );
}
export async function aiCategory(name: string, categories: string[]) {
  try {
    return (await api("/api/categorise", { name, categories })).category as
      string | null;
  } catch {
    return null;
  }
}
channel?.addEventListener("message", async () => {
  await localLock(async () => {
    saved = (await (await db).get("app", "household")) || initial();
  });
  publish();
});
export async function boot() {
  try {
    saved = (await (await db).get("app", "household")) || initial();
    publish({ ready: true });
  } catch {
    publish({
      ready: true,
      storageError: true,
      status: "error",
      message:
        "RnD needs device storage for offline lists. Enable site storage before adding items.",
    });
    return;
  }
  void sync();
  setInterval(() => {
    if (document.visibilityState === "visible" && !view.storageError)
      void sync();
  }, 7000);
  window.addEventListener("online", () => void sync());
  window.addEventListener("offline", () =>
    publish({
      status: "offline",
      message: "Offline. Changes are saved on this device.",
    }),
  );
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void sync();
  });
  window.addEventListener("focus", () => void sync());
  window.addEventListener("pageshow", () => void sync());
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* iOS/browser storage policy may reject persistence. */
  }
}
