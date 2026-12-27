import { ipcMain } from "electron";

const unfinished = new Set<Promise<unknown>>();

/**
 * Makes quitting wait for this, because the app has already told the user that
 * it is done.
 */
export function finishBeforeQuitting<T>(work: Promise<T>): Promise<T> {
  unfinished.add(work);
  const remove = () => unfinished.delete(work);
  work.then(remove, remove);
  return work;
}

/** Like ipcMain.handle, for requests that quitting has to wait for. */
export const handleToTheEnd: typeof ipcMain.handle = (channel, listener) =>
  ipcMain.handle(channel, (event, ...args) =>
    finishBeforeQuitting(Promise.resolve(listener(event, ...args))),
  );

export function hasUnfinishedWork(): boolean {
  return unfinished.size > 0;
}

/** Resolves once it is all done, or after the limit. */
export async function workFinished(limitMs: number): Promise<void> {
  await Promise.race([
    Promise.allSettled(unfinished),
    new Promise((resolve) => setTimeout(resolve, limitMs)),
  ]);
}
