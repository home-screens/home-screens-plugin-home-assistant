import * as mdi from '@mdi/js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ICON_FILE_STARTS } from 'virtual:mdi-index';
import { iconFileOf, MdiCatalog } from './mdi-catalog';
import { sentIconRef } from './icons';
import type { HAStateObject } from './types';

const names = Object.keys(mdi).filter((n) => n.startsWith('mdi')).sort();
const pathOf = (name: string) => (mdi as unknown as Record<string, string>)[name];
/** Answers like the hub: the file's icons, by number. */
const serve = (url: string) => {
  const file = Number(/\/mdi\/(\d+)\.json/.exec(url)![1]);
  return new Response(JSON.stringify(Object.fromEntries(
    names.filter((n) => iconFileOf(n) === file).map((n) => [n, pathOf(n)]))));
};
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('iconFileOf', () => {
  it('puts every icon in the file the build put it in', () => {
    names.forEach((name, i) => expect(iconFileOf(name)).toBe(Math.floor(i / 60)));
    expect(ICON_FILE_STARTS.length).toBe(Math.ceil(names.length / 60));
  });
  it('has no file for a name before the first', () => {
    expect(iconFileOf('mdi', ['mdiB', 'mdiD'])).toBe(-1);
    expect(iconFileOf('mdiC', ['mdiB', 'mdiD'])).toBe(0);
  });
});

describe('MdiCatalog', () => {
  it('finds an icon after one request, however many ask', async () => {
    const fetch = vi.fn(async (url: string) => serve(url));
    vi.stubGlobal('fetch', fetch);
    const c = new MdiCatalog();
    const heard = vi.fn();
    c.subscribe(heard);
    expect(c.peek('mdi:leaf')).toBeUndefined();
    c.request('mdi:leaf'); c.request('mdi:leaf');
    await flush();
    c.request('mdi:leaf');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(c.peek('mdi:leaf')).toEqual({ ref: 'mdi:leaf', path: pathOf('mdiLeaf') });
    expect(c.peek('mdi:leaf')).toBe(c.peek('mdi:leaf'));
  });

  it('says when there is no such icon', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => serve(url)));
    const c = new MdiCatalog();
    for (const ref of ['mdi:no-such-icon', 'mdi:constructor', 'mdi:to-string']) {
      c.request(ref);
      await flush();
      expect(c.peek(ref)).toBeNull();
    }
  });

  it('asks for at most four files at once', async () => {
    const answers: Array<() => void> = [];
    const fetch = vi.fn((url: string) => new Promise<Response>((done) => { answers.push(() => done(serve(url))); }));
    vi.stubGlobal('fetch', fetch);
    const c = new MdiCatalog();
    for (const n of ['account', 'battery', 'car', 'door', 'eye', 'fan']) c.request(`mdi:${n}`);
    expect(fetch).toHaveBeenCalledTimes(4);
    answers[0]();
    await flush();
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('tries a failed file again on its own, on one timer', async () => {
    const fetch = vi.fn(async (url: string) => serve(url));
    fetch.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fetch);
    const c = new MdiCatalog();
    c.request('mdi:leaf');
    await flush();
    expect(c.unavailable('mdi:leaf')).toBe(true);
    c.request('mdi:leaf'); // a screen coming back asks again
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(c.unavailable('mdi:leaf')).toBe(false);
    expect(c.peek('mdi:leaf')).toBeTruthy();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('gives up on a file that never answers', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_, no) => {
      init.signal!.addEventListener('abort', () => no(new Error('aborted')));
    })));
    const c = new MdiCatalog();
    c.request('mdi:leaf');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(c.unavailable('mdi:leaf')).toBe(true);
  });

  it('stops asking a hub that refuses', async () => {
    const fetch = vi.fn(async () => new Response('', { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    const c = new MdiCatalog();
    c.request('mdi:leaf');
    await flush();
    c.request('mdi:leaf'); c.request('mdi:car');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('will not draw a path that is not one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"mdiLeaf":"<script>"}')));
    const c = new MdiCatalog();
    c.request('mdi:leaf');
    await flush();
    expect(c.peek('mdi:leaf')).toBeNull();
  });
});

describe('sentIconRef', () => {
  const sent = (icon: unknown) => sentIconRef({ entity_id: 'sensor.a', state: '1', attributes: { icon } } as unknown as HAStateObject);
  it('reads Home Assistant names and leaves other sets alone', () => {
    expect(sent('mdi:leaf')).toBe('mdi:leaf');
    expect(sent('mdi:battery-30')).toBe('mdi:battery-30');
    for (const other of ['hue:bulb', 'leaf', '', undefined, 7, 'mdi:../x']) expect(sent(other)).toBeUndefined();
  });
});
