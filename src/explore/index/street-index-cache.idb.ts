import { streetIndexDatabaseVersion } from "../assets/street-cache-versions";
import type { ScanSegment } from "./street-index-scan";
import { decodeStreetCheckpoint } from "./street-index-checkpoint";

const encoder = new TextEncoder();

export function openStreetIndexCache() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("terrain-atlas-street-index", streetIndexDatabaseVersion);
    request.onupgradeneeded = () => request.result.createObjectStore("segments");
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () =>
      reject(request.error ?? new Error("Could not open the local index cache."));
  });
}

export async function* readStreetCheckpoints(db: IDBDatabase, key: string, total: number) {
  for (let start = 0; start < total; start += 32) {
    const end = Math.min(total, start + 32);
    const rows = await new Promise<(Uint8Array | ScanSegment)[]>((resolve, reject) => {
      const range = IDBKeyRange.bound([key, start], [key, end], false, true);
      const request = db.transaction("segments").objectStore("segments").getAll(range);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (rows.length !== end - start) throw new Error("The saved world scan has missing segments.");
    for (const row of rows) yield decodeStreetCheckpoint(row);
  }
}

export function saveStreetIndexBundle(
  db: IDBDatabase,
  kind: "spatial" | "bundle",
  key: string,
  file: Blob,
) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("segments", "readwrite", { durability: "relaxed" });
    tx.objectStore("segments").put(file, [kind, key]);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export function restoreStreetCheckpoints(
  db: IDBDatabase,
  key: string,
  apply: (segment: number, result: ScanSegment, size: number, estimated: boolean) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("segments");
    const cursor = tx
      .objectStore("segments")
      .openCursor(IDBKeyRange.bound([key, 0], [key, Number.MAX_SAFE_INTEGER]));
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      try {
        const value = row.value as Uint8Array | ScanSegment;
        const packed = value instanceof Uint8Array;
        const result = decodeStreetCheckpoint(value);
        apply(
          (row.key as [string, number])[1],
          result,
          packed ? value.byteLength : encoder.encode(JSON.stringify(result)).byteLength,
          !packed,
        );
      } catch {
        /* A damaged segment can be rebuilt during the next scan. */
      }
      row.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export function saveStreetCheckpoint(
  db: IDBDatabase,
  key: string,
  segment: number,
  result: Uint8Array,
) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("segments", "readwrite", { durability: "relaxed" });
    tx.objectStore("segments").put(result, [key, segment]);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export function readStreetIndexBundle(db: IDBDatabase, key: string, kind: "spatial" | "bundle") {
  return new Promise<Blob | undefined>((resolve, reject) => {
    const request = db.transaction("segments").objectStore("segments").get([kind, key]);
    request.onsuccess = () => resolve(request.result instanceof Blob ? request.result : undefined);
    request.onerror = () => reject(request.error);
  });
}
