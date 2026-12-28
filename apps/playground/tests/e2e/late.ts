import type { BrowserContext } from "@playwright/test";

/** From the next page on, the browser takes this long to open these databases. The page gives up waiting after 1.5 seconds. */
export const openLate = (context: BrowserContext, ms: number, names: readonly string[] = ["alchemesh", "alchemesh.files"]) =>
  context.addInitScript(
    ([ms, names]) => {
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name, version) {
        if (!names.includes(name)) return open.call(this, name, version);
        const late = {} as { -readonly [key in keyof IDBOpenDBRequest]: IDBOpenDBRequest[key] };
        setTimeout(() => {
          const request = open.call(this, name, version);
          for (const kind of ["onupgradeneeded", "onsuccess", "onerror"] as const)
            request[kind] = (event: Event) => {
              Object.assign(late, { transaction: request.transaction, error: request.error, result: request.error ? undefined : request.result });
              late[kind]?.call(request, event as IDBVersionChangeEvent);
            };
        }, ms);
        return late as IDBOpenDBRequest;
      };
    },
    [ms, names] as const,
  );
