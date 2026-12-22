// A Vite plugin that writes the service worker: src/sw.js, with the list of files the app needs to
// open (everything built, plus the icons and manifest) and a version that changes when they do.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export function serviceWorker() {
  let outDir = 'dist';
  return {
    name: 'squish-service-worker',
    apply: 'build',
    configResolved(c) { outDir = join(c.root, c.build.outDir); },
    // after everything is written, public files included
    closeBundle() {
      const list = dir => readdirSync(join(outDir, dir)).map(f => `${dir}/${f}`);
      const files = ['index.html', 'manifest.webmanifest', ...list('icons'), ...list('assets').filter(f => !f.endsWith('.map'))].sort();
      const template = readFileSync(new URL('../src/sw.js', import.meta.url), 'utf8');
      const hash = createHash('sha1').update(template);
      for (const f of files) hash.update(f).update(readFileSync(join(outDir, f)));
      // the page is kept under its folder's address, as it is visited
      const shell = files.map(f => (f === 'index.html' ? './' : f));
      writeFileSync(join(outDir, 'sw.js'), template.replace('__VERSION__', hash.digest('hex').slice(0, 10)).replace('__SHELL__', JSON.stringify(shell)));
    }
  };
}
