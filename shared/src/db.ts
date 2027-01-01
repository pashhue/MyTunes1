export type Track = { id: string; title: string; artist: string; album: string; genre?: string; year?: number; no?: number; duration: number; added: number; cover?: Blob; path?: string; coverPath?: string };
export type User = { favs: string[]; lists: { id: string; name: string; ids: string[] }[] };

const open = new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open("mytunes", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("tracks", { keyPath: "id" }); r.result.createObjectStore("files"); r.result.createObjectStore("user"); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});

export async function db<T>(store: "tracks" | "files" | "user", f: (s: IDBObjectStore) => IDBRequest<T>, write = false): Promise<T> {
  const t = (await open).transaction(store, write ? "readwrite" : "readonly");
  const r = f(t.objectStore(store));
  return new Promise((ok, no) => { t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); });
}
