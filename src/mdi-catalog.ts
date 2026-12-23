// Home Assistant's full icon catalog, loaded a small file at a time. The build
// (vite.config.ts) cuts the 2.7 MB of @mdi/js paths into files of neighbouring
// names and gives the bundle an index of them, so drawing `mdi:leaf` costs one
// file of a few dozen icons. Both the display and the editor read it here.

import React from 'react';
import { ICON_FILE_STARTS, ICON_FILES_VERSION } from 'virtual:mdi-index';
import { PLUGIN_ID } from './api';
import { canonicalMdiRef, isSvgPath, mdiExportName, type MdiIcon } from './icons';

/** A wall runs for weeks, so one failed load must not cost an entity its icon
 *  until the next reload. */
const RETRY_MS = 5 * 60_000;
const TIMEOUT_MS = 15_000;
/** Browsers open six connections to the hub. Icons leave some for the rest. */
const MAX_AT_ONCE = 4;

/** An icon, null when Home Assistant has none of that name, or undefined
 *  while its file has not arrived. */
export type MdiLookup = MdiIcon | null | undefined;

/** Which file holds an icon, by its @mdi/js export name. The files are cut
 *  from one sorted list, so it is the last one that starts at or before it. */
export function iconFileOf(exportName: string, starts: readonly string[] = ICON_FILE_STARTS): number {
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= exportName) lo = mid + 1; else hi = mid;
  }
  return lo - 1;
}

export function iconFileUrl(file: number): string {
  return `/api/plugins/asset/${encodeURIComponent(PLUGIN_ID)}/dist/mdi/${file}.json?v=${ICON_FILES_VERSION}`;
}

/** Everything one page knows about the catalog. A class so tests can start
 *  fresh; the app uses the single `mdiCatalog` below. */
export class MdiCatalog {
  private files = new Map<number, Record<string, unknown>>();
  private asked = new Set<number>();
  /** Files whose last try failed, and the timer for the next. */
  private failed = new Map<number, ReturnType<typeof setTimeout>>();
  private queue: number[] = [];
  private active = 0;
  /** The hub will not serve plugin files to this page. Home Screens before
   *  1.16 signs its displays in with a key a plugin never sees. */
  private refused = false;
  private listeners = new Set<() => void>();
  /** Resolved icons, so a render gets the same object every time. */
  private resolved = new Map<string, MdiIcon | null>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** What is known right now. Never starts a download. */
  peek(ref: string): MdiLookup {
    const known = this.resolved.get(ref);
    if (known !== undefined) return known;
    const name = mdiExportName(ref);
    const file = iconFileOf(name);
    const paths = this.files.get(file);
    if (file >= 0 && !paths) return undefined;
    const path = paths && Object.prototype.hasOwnProperty.call(paths, name) ? paths[name] : undefined;
    const icon = isSvgPath(path) ? { ref, path } : null;
    this.resolved.set(ref, icon);
    return icon;
  }

  /** True when the last try at this icon's file failed. */
  unavailable(ref: string): boolean {
    return this.refused || this.failed.has(iconFileOf(mdiExportName(ref)));
  }

  /** Get the file holding this icon, once however many ask. One that failed is
   *  tried again when something new asks for it, or on its own timer. */
  request(ref: string): void {
    const file = iconFileOf(mdiExportName(ref));
    if (file < 0 || this.refused || this.asked.has(file)) return;
    this.enqueue(file);
  }

  private enqueue(file: number): void {
    this.asked.add(file);
    this.queue.push(file);
    this.next();
  }

  private next(): void {
    while (this.active < MAX_AT_ONCE && this.queue.length > 0) {
      this.active++;
      void this.load(this.queue.shift()!);
    }
  }

  private async load(file: number): Promise<void> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(iconFileUrl(file), { signal: abort.signal });
      if (res.status === 401 || res.status === 403) {
        this.refused = true;
        this.queue = [];
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const paths: unknown = await res.json();
      if (typeof paths !== 'object' || paths === null) throw new Error('Not an icon file');
      this.files.set(file, paths as Record<string, unknown>);
      clearTimeout(this.failed.get(file));
      this.failed.delete(file);
    } catch {
      this.asked.delete(file);
      clearTimeout(this.failed.get(file));
      this.failed.set(file, setTimeout(() => {
        if (!this.refused && !this.asked.has(file)) this.enqueue(file);
      }, RETRY_MS));
    } finally {
      clearTimeout(timer);
      this.active--;
      this.next();
      this.listeners.forEach((listener) => listener());
    }
  }
}

export const mdiCatalog = new MdiCatalog();

/** An icon from the catalog, re-rendering when it arrives. Pass undefined to
 *  look nothing up. */
export function useMdiIcon(ref: string | undefined): MdiLookup {
  const read = () => (ref === undefined ? undefined : mdiCatalog.peek(ref));
  const icon = React.useSyncExternalStore(mdiCatalog.subscribe, read, read);
  React.useEffect(() => {
    if (ref !== undefined) mdiCatalog.request(ref);
  }, [ref]);
  return icon;
}

/** The editor's lookup of typed text. Anything typed is read as an `mdi:`
 *  name, so `fan` finds Home Assistant's fan, never the built-in glyph of the
 *  same name. */
export function useTypedMdiIcon(input: string): {
  status: 'empty' | 'loading' | 'error' | 'missing'; icon?: undefined;
} | { status: 'found'; icon: MdiIcon } {
  const typed = input.trim() !== '';
  const ref = typed ? canonicalMdiRef(input) : undefined;
  const icon = useMdiIcon(ref);
  const failed = React.useSyncExternalStore(
    mdiCatalog.subscribe, () => ref !== undefined && mdiCatalog.unavailable(ref), () => false);
  if (!typed) return { status: 'empty' };
  if (ref === undefined || icon === null) return { status: 'missing' };
  if (icon) return { status: 'found', icon };
  return { status: failed ? 'error' : 'loading' };
}
