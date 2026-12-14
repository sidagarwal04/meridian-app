import { THEMES, defaultStyle, type Account, type Project, type ThemeId, type User } from "./types";

function normalizeProject(project: Project): Project {
  const mergedStyle = { ...defaultStyle(), ...(project?.style ?? {}) };
  const rawTheme = mergedStyle.theme as string | undefined;
  const validTheme: ThemeId = rawTheme && rawTheme in THEMES ? (rawTheme as ThemeId) : "earth";
  return {
    ...project,
    style: {
      ...mergedStyle,
      theme: validTheme,
    },
  };
}

/**
 * Strips stop photos before sending to cloud API so photos never leave the user's device.
 */
function stripPhotosForCloud(project: Project): Project {
  return {
    ...project,
    stops: (project.stops ?? []).map((stop) => ({
      ...stop,
      photos: [],
    })),
  };
}

/**
 * Re-attaches any locally stored stop photos on this device onto a cloud-synced project.
 */
function mergeLocalPhotos(base: Project, local: Project | null | undefined): Project {
  if (!local?.stops?.length) return normalizeProject(base);
  const byId = new Map(local.stops.map((s) => [s.id, s.photos ?? []]));
  const byCoord = new Map(
    local.stops.map((s) => [`${s.name}:${s.lat.toFixed(3)}:${s.lon.toFixed(3)}`, s.photos ?? []])
  );

  return normalizeProject({
    ...base,
    stops: (base.stops ?? []).map((stop) => {
      if (stop.photos && stop.photos.length > 0) return stop;
      const localPhotos =
        byId.get(stop.id) ??
        byCoord.get(`${stop.name}:${stop.lat.toFixed(3)}:${stop.lon.toFixed(3)}`) ??
        [];
      return { ...stop, photos: localPhotos };
    }),
  });
}

const SESSION = "meridian-session";
const ACCOUNTS = "meridian-accounts";
const LANG = "meridian-lang";
const SYNCED_IDS = "meridian-synced-ids";
const SNAPSHOT_KEY = "meridian-projects-snapshot";
const LIBRARY_FRESH_MS = 15_000;

let memoryProjects: Project[] | null = null;
let memoryEmail: string | null = null;
let pendingCreation: Project | null = null;
const projectSubscribers = new Set<(projects: Project[]) => void>();
type LibraryLoad = { email: string; changed: Set<string>; task: Promise<void> };
let activeLoad: LibraryLoad | null = null;
let lastSync: { email: string; at: number } | null = null;

function notifySubscribers(projects: Project[]) {
  projectSubscribers.forEach((fn) => {
    try {
      fn(projects);
    } catch {
      // ignore subscriber errors
    }
  });
}

export function subscribeProjects(listener: (projects: Project[]) => void): () => void {
  projectSubscribers.add(listener);
  return () => {
    projectSubscribers.delete(listener);
  };
}

function readSnapshot(email: string | null): Project[] | null {
  if (typeof window === "undefined") return null;
  try {
    const key = email ? `${SNAPSHOT_KEY}:${email}` : SNAPSHOT_KEY;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Project[];
    if (!Array.isArray(parsed)) return null;
    return parsed.map(normalizeProject).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return null;
  }
}

function writeSnapshot(email: string | null, projects: Project[]) {
  if (typeof window === "undefined") return;
  try {
    const key = email ? `${SNAPSHOT_KEY}:${email}` : SNAPSHOT_KEY;
    const stripped = projects.map(stripPhotosForCloud);
    localStorage.setItem(key, JSON.stringify(stripped));
  } catch {
    // ignore storage quota errors
  }
}

function updateMemoryCache(email: string | null, projects: Project[]) {
  const sorted = [...projects].sort((a, b) => b.updatedAt - a.updatedAt);
  const previous = memoryEmail === email ? memoryProjects : null;
  if (previous?.length === sorted.length && sorted.every((project, index) => project === previous[index])) return;
  memoryEmail = email;
  memoryProjects = sorted;
  writeSnapshot(email, sorted);
  notifySubscribers(sorted);
}

function upsertInMemoryCache(project: Project) {
  const email = currentSessionEmail();
  if (activeLoad?.email === email) activeLoad.changed.add(project.id);
  const current = getCachedProjectsSync() ?? [];
  const next = [project, ...current.filter((p) => p.id !== project.id)];
  updateMemoryCache(email, next);
}

function removeFromMemoryCache(id: string) {
  const email = currentSessionEmail();
  if (activeLoad?.email === email) activeLoad.changed.add(id);
  const current = getCachedProjectsSync();
  if (!current) return;
  updateMemoryCache(
    email,
    current.filter((p) => p.id !== id)
  );
}

export function getInMemoryProjectsSync(): Project[] | null {
  if (typeof window === "undefined") return null;
  const email = currentSessionEmail();
  if (memoryProjects && memoryEmail === email) {
    return memoryProjects;
  }
  return null;
}

export function getInMemoryProjectSync(id: string): Project | null {
  const list = getInMemoryProjectsSync();
  if (!list) return null;
  return list.find((p) => p.id === id) ?? null;
}

export function getCachedProjectsSync(): Project[] | null {
  if (typeof window === "undefined") return null;
  const email = currentSessionEmail();
  if (memoryProjects && memoryEmail === email) {
    return memoryProjects;
  }
  const snap = readSnapshot(email);
  if (snap) {
    memoryEmail = email;
    memoryProjects = snap;
    return snap;
  }
  return null;
}

export function getCachedProjectSync(id: string): Project | null {
  const list = getCachedProjectsSync();
  if (!list) return null;
  return list.find((p) => p.id === id) ?? null;
}

type Recorded = { user: User; account: Account };

function readAccounts(): Record<string, Recorded> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(ACCOUNTS) || "{}") as Record<string, Recorded>;
  } catch {
    return {};
  }
}

function writeAccounts(all: Record<string, Recorded>) {
  localStorage.setItem(ACCOUNTS, JSON.stringify(all));
}

function currentSessionEmail(): string | null {
  if (typeof window === "undefined") return null;
  const email = localStorage.getItem(SESSION);
  return email ? email.trim().toLowerCase() : null;
}

function readSyncedIds(email: string): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = JSON.parse(localStorage.getItem(`${SYNCED_IDS}:${email}`) || "[]") as string[];
    return new Set(Array.isArray(raw) ? raw : []);
  } catch {
    return new Set();
  }
}

function writeSyncedIds(email: string, ids: Set<string>) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`${SYNCED_IDS}:${email}`, JSON.stringify(Array.from(ids)));
  } catch {
    // ignore storage quota errors
  }
}

function markProjectSynced(email: string | null, id: string) {
  if (!email) return;
  const ids = readSyncedIds(email);
  ids.add(id);
  writeSyncedIds(email, ids);
}

function unmarkProjectSynced(email: string | null, id: string) {
  if (!email) return;
  const ids = readSyncedIds(email);
  ids.delete(id);
  writeSyncedIds(email, ids);
}

export function defaultAccount(): Account {
  return { plan: "free", credits: 5, proUntil: null, purchases: [] };
}

export function accountFor(email: string): Account | null {
  return readAccounts()[email]?.account ?? null;
}

export function loadSession(): { user: User; account: Account } | null {
  if (typeof window === "undefined") return null;
  const email = localStorage.getItem(SESSION);
  if (!email) return null;
  const found = readAccounts()[email];
  return found ?? null;
}

export function persistSession(user: User, account: Account) {
  const all = readAccounts();
  all[user.email] = { user, account };
  writeAccounts(all);
  localStorage.setItem(SESSION, user.email);
}

export function clearSession() {
  memoryProjects = null;
  memoryEmail = null;
  pendingCreation = null;
  activeLoad = null;
  lastSync = null;
  localStorage.removeItem(SESSION);
}

export function loadLang() {
  if (typeof window === "undefined") return "en";
  return localStorage.getItem(LANG) || "en";
}

export function saveLang(lang: string) {
  localStorage.setItem(LANG, lang);
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("meridian", 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("projects")) {
        req.result.createObjectStore("projects", { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function listLocalProjectsRaw(db: IDBDatabase, email: string): Promise<Project[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("projects", "readonly");
    const req = tx.objectStore("projects").getAll();
    req.onsuccess = () => {
      const rows = (req.result as Project[])
        .filter((p) => !p.ownerEmail || p.ownerEmail.toLowerCase() === email)
        .map(normalizeProject);
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

async function getLocalProjectRaw(id: string): Promise<Project | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction("projects", "readonly").objectStore("projects").get(id);
    req.onsuccess = () => {
      const found = req.result as Project | undefined;
      if (!found) {
        resolve(null);
        return;
      }
      const email = currentSessionEmail();
      if (email && found.ownerEmail && found.ownerEmail.toLowerCase() !== email) {
        resolve(null);
        return;
      }
      resolve(normalizeProject(found));
    };
    req.onerror = () => reject(req.error);
  });
}

async function putLocalProjectRaw(project: Project): Promise<void> {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const req = db.transaction("projects", "readwrite").objectStore("projects").put(project);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function deleteLocalProjectRaw(id: string): Promise<void> {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const req = db.transaction("projects", "readwrite").objectStore("projects").delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function fetchProjects(): Promise<Project[] | null> {
  const res = await fetch("/api/projects", { cache: "no-store" });
  if (!res.ok) return null;
  const { projects } = await res.json();
  return Array.isArray(projects) ? projects : null;
}

async function refreshLibrary(email: string, changed: Set<string>) {
  const current = () => activeLoad?.changed === changed && currentSessionEmail() === email;
  // A save or delete while either read is in flight wins over its older result.
  const publish = (rows: Project[]) => {
    const live = getInMemoryProjectsSync() ?? [];
    updateMemoryCache(email, changed.size
      ? [...rows.filter((p) => !changed.has(p.id)), ...live.filter((p) => changed.has(p.id))]
      : rows);
  };
  const cloud = fetchProjects().catch(() => null);
  const db = await openDb().catch(() => null);
  try {
    const local = db ? await listLocalProjectsRaw(db, email).catch(() => null) : null;
    if (!current()) return;
    if (local?.length) publish(local);

    const remote = await cloud;
    if (!current()) return;
    if (!remote) {
      if (!getCachedProjectsSync()) publish([]);
      return;
    }
    if (!local || !db) {
      // Without a reliable local read, never overwrite device-only photos.
      if (!getCachedProjectsSync()?.length) publish(remote.map(normalizeProject));
      return;
    }

    const remaining = new Map(local.map((p) => [p.id, p]));
    const synced = readSyncedIds(email);
    const merged: Project[] = [];
    const writes: Project[] = [];
    const deletes: string[] = [];
    const uploads: Project[] = [];
    for (const row of remote) {
      if (changed.has(row.id)) continue;
      const saved = remaining.get(row.id);
      remaining.delete(row.id);
      const source = saved && saved.updatedAt >= row.updatedAt ? saved : mergeLocalPhotos(row, saved);
      const next = source.ownerEmail === email ? source : { ...source, ownerEmail: email };
      if (next.updatedAt > row.updatedAt) uploads.push(next);
      if (next !== saved) writes.push(next);
      merged.push(next);
    }
    for (const saved of remaining.values()) {
      if (changed.has(saved.id)) continue;
      if (synced.has(saved.id)) {
        // Previously synced and now absent: deleted on another device.
        deletes.push(saved.id);
      } else {
        const next = saved.ownerEmail === email ? saved : { ...saved, ownerEmail: email };
        if (next !== saved) writes.push(next);
        merged.push(next);
        uploads.push(next);
      }
    }

    // Show the library before persisting changes. One transaction, no rewrites
    // of unchanged projects (which can each contain many local photos).
    publish(merged);
    let persisted = Promise.resolve();
    if (writes.length || deletes.length) {
      persisted = new Promise<void>((resolve, reject) => {
        const tx = db.transaction("projects", "readwrite");
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        const store = tx.objectStore("projects");
        for (const project of writes) store.put(project);
        for (const id of deletes) store.delete(id);
      });
    }
    if (uploads.length) {
      void fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projects: uploads.map(stripPhotosForCloud) }),
      }).then((res) => {
        if (!res.ok) return;
        const ids = readSyncedIds(email);
        for (const project of uploads) ids.add(project.id);
        writeSyncedIds(email, ids);
      }).catch(() => {});
    }
    await persisted;
    if (!current()) return;
    // Keep sync markers from any saves that completed during the transaction.
    const ids = readSyncedIds(email);
    for (const row of remote) if (!changed.has(row.id)) ids.add(row.id);
    for (const id of deletes) if (!changed.has(id)) ids.delete(id);
    writeSyncedIds(email, ids);
    lastSync = { email, at: Date.now() };
  } finally {
    db?.close();
  }
}

// Sign-in and navigation can happen in the same render. Share both reads,
// including the IndexedDB scan, and reuse a just-completed refresh.
export function preloadProjects(): Promise<void> {
  const email = currentSessionEmail();
  if (!email) return Promise.resolve();
  if (activeLoad?.email === email) return activeLoad.task;
  if (lastSync?.email === email && Date.now() - lastSync.at < LIBRARY_FRESH_MS && getInMemoryProjectsSync()) {
    return Promise.resolve();
  }
  const changed = new Set<string>();
  const task = refreshLibrary(email, changed).catch(() => {
    // A blocked or full local store must not make the library unavailable.
    if (activeLoad?.changed === changed && currentSessionEmail() === email && !getCachedProjectsSync()) {
      updateMemoryCache(email, []);
    }
  }).finally(() => {
    if (activeLoad?.changed === changed) activeLoad = null;
  });
  activeLoad = { email, changed, task };
  return task;
}

export async function getProject(
  id: string,
  onUpdate?: (project: Project) => void
): Promise<Project | null> {
  const email = currentSessionEmail();
  const localProj = (await getLocalProjectRaw(id)) ?? getCachedProjectSync(id);

  const reconcileWithCloud = async (): Promise<Project | null> => {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, { cache: "no-store" });
      if (res.ok) {
        const { project: cloudRaw } = (await res.json()) as { project?: Project };
        if (cloudRaw) {
          const cloudProj = normalizeProject(cloudRaw);
          if (localProj && localProj.updatedAt >= cloudProj.updatedAt) {
            if (localProj.updatedAt > cloudProj.updatedAt) {
              void fetch(`/api/projects/${encodeURIComponent(id)}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ project: stripPhotosForCloud(localProj) }),
              }).catch(() => {});
            }
            markProjectSynced(email, id);
            return localProj;
          }
          const combined = mergeLocalPhotos(
            email ? { ...cloudProj, ownerEmail: email } : cloudProj,
            localProj
          );
          await putLocalProjectRaw(combined);
          upsertInMemoryCache(combined);
          markProjectSynced(email, id);
          onUpdate?.(combined);
          return combined;
        }
      } else if (res.status === 404 && localProj) {
        // Exists locally but not yet in cloud -> push to cloud so other devices get it
        void fetch(`/api/projects/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project: stripPhotosForCloud(localProj) }),
        })
          .then((r) => {
            if (r.ok) markProjectSynced(email, id);
          })
          .catch(() => {});
      }
    } catch {
      // Offline or network error -> fall back to local IndexedDB
    }
    return localProj;
  };

  if (localProj) {
    void reconcileWithCloud();
    return localProj;
  }

  return reconcileWithCloud();
}

export async function saveProject(project: Project) {
  const email = currentSessionEmail();
  if (pendingCreation?.id === project.id) pendingCreation = null;
  const next: Project = normalizeProject({
    ...project,
    ownerEmail: email ?? project.ownerEmail,
    updatedAt: Date.now(),
  });

  upsertInMemoryCache(next);
  await putLocalProjectRaw(next);

  // Sync to cloud in background so UI actions & navigation are never blocked
  void fetch(`/api/projects/${encodeURIComponent(next.id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project: stripPhotosForCloud(next) }),
  })
    .then((res) => {
      if (res.ok) {
        markProjectSynced(email, next.id);
      }
    })
    .catch(() => {
      // Offline fallback remains in IndexedDB and will sync on next listProjects/getProject
    });
}

export async function deleteProject(id: string) {
  const email = currentSessionEmail();
  removeFromMemoryCache(id);
  await deleteLocalProjectRaw(id);
  unmarkProjectSynced(email, id);

  void fetch(`/api/projects/${encodeURIComponent(id)}`, {
    method: "DELETE",
  }).catch(() => {
    // Ignore network error on delete
  });
}

// Hand the draft to Studio without publishing a new library card or doing I/O
// on the click path. Studio saves it once the editor has mounted.
export function stageNewProject(project: Project) {
  pendingCreation = { ...project, ownerEmail: currentSessionEmail() ?? undefined };
}

export function getPendingCreation(id: string): Project | null {
  if (pendingCreation?.id !== id || pendingCreation.ownerEmail !== currentSessionEmail()) return null;
  return pendingCreation;
}
