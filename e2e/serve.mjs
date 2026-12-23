// Serves this repo to a harness page at an http address, with dist/ where the
// hub's plugin asset route puts it. Opened from file:// the pages could not
// fetch the icon files.

import path from 'node:path';
import { readFile } from 'node:fs/promises';

const ORIGIN = 'http://harness.test';
const ASSETS = '/api/plugins/asset/home-assistant/';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };

/** Route the harness's address on a page or browser context, and return the
 *  URL of one of the e2e/ pages. */
export async function serveHarness(target, file, root = process.cwd()) {
  await target.route(`${ORIGIN}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    const local = pathname.startsWith(ASSETS) ? pathname.slice(ASSETS.length) : pathname.slice(1);
    try {
      await route.fulfill({
        body: await readFile(path.join(root, local)),
        contentType: TYPES[path.extname(local)] ?? 'application/octet-stream',
      });
    } catch {
      await route.fulfill({ status: 404 });
    }
  });
  return `${ORIGIN}/e2e/${file}`;
}
