/** Opening takes a few milliseconds. Some browsers never answer, and the page has to start. */
const OPEN_MS = 1500;

/** `make` gives a new database its stores. Fails when this browser keeps nothing, for example because the person turned that off. */
export function openDatabase(name: string, version: number, make: (data: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The browser does not answer.")), OPEN_MS);
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => make(request.result);
    request.onsuccess = () => {
      clearTimeout(timer);
      // Another tab has a later version of the page. What this one has to keep fails from here on, and it says so.
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error);
    };
  });
}

/** Resolves when the browser says that it is on the disk. */
export function whenDone<T>(transaction: IDBTransaction, request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}
