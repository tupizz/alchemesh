/** Opening takes a few milliseconds. A busy device can need seconds, some browsers never answer, and the page has to start. */
const OPEN_MS = 1500;

/** What the browser opens in its own time. */
export class Opening<T> {
  /** As long as it takes. Fails when the browser refuses. */
  readonly whole: Promise<T>;
  now: T | null = null;
  isHere = false;
  /** Kept, because the first one that is settled wins the race, and a new one is never first. */
  readonly #come: Promise<true>;
  readonly #wait = new Promise<false>((resolve) => setTimeout(resolve, OPEN_MS, false));

  constructor(whole: Promise<T>) {
    this.whole = whole;
    this.#come = whole.then((opened) => {
      [this.now, this.isHere] = [opened, true];
      return true;
    });
    this.#come.catch(() => {});
  }

  /** `false` when it is late. Fails when the browser refuses. */
  isSoon(): Promise<boolean> {
    return Promise.race([this.#come, this.#wait]);
  }

  /** Fails while it is late too. */
  async soon(): Promise<T> {
    if (!(await this.isSoon())) throw new Error("The browser does not answer.");
    return this.whole;
  }
}

/** `make` gives a new database its stores. Fails when this browser keeps nothing, for example because the person turned that off. */
export function openDatabase(name: string, version: number, make: (data: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => make(request.result);
    request.onsuccess = () => {
      // Another tab has a later version of the page. What this one has to keep fails from here on, and it says so.
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
}

/** Resolves when the browser says that it is on the disk. */
export function whenDone<T>(transaction: IDBTransaction, request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

/** In a private WebKit window IndexedDB aborts writes that contain a Blob, but accepts the same bytes in a buffer. */
let needsBuffers = false;

/** A normal WebKit window can give the same Blob error when its disk is full. A private one also refuses the folder. */
async function refusesDirectory(): Promise<boolean> {
  if (typeof navigator.storage?.getDirectory !== "function") return false;
  return navigator.storage.getDirectory().then(() => false, () => true);
}

/** Retry the whole transaction together. Leave quota and other disk errors to the caller. */
export async function writeWithBlobs(write: () => Promise<unknown>, withBuffers: () => Promise<unknown>): Promise<void> {
  if (!needsBuffers) {
    try {
      await write();
      return;
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "UnknownError" && error.message.includes("Blob"))) throw error;
      if (!(await refusesDirectory())) throw error;
    }
  }
  await withBuffers();
  needsBuffers = true;
}

export type StoredPicture = Blob | { data: ArrayBuffer; type: string };

/** Read the bytes before opening the next transaction, or it can close while we wait. */
export function writePicture(picture: Blob, write: (value: StoredPicture) => Promise<unknown>): Promise<void> {
  return writeWithBlobs(() => write(picture), async () => write({ data: await picture.arrayBuffer(), type: picture.type }));
}

export function asPicture(value: StoredPicture | undefined): Blob | undefined {
  return !value || value instanceof Blob ? value : new Blob([value.data], { type: value.type });
}
