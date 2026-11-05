import { Worker } from 'node:worker_threads';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { DocumentError } from './errors.mjs';
import { contactSheet } from './renderer.mjs';

export function portableRenderer({ assetsPath = fileURLToPath(new URL('../renderer-assets/', import.meta.url)), timeout = 90_000 } = {}) {
  if (!existsSync(assetsPath + '/manifest.json')) throw new Error('Portable renderer assets are missing; export them with scripts/export-render-assets.mjs');
  const manifest = readFileSync(assetsPath + '/manifest.json');
  const metadata = { engine: 'ACE Portable (Skia)', kind: 'portable', protocol: 1, native: false, assets_sha256: createHash('sha256').update(manifest).digest('hex') };
  let pending = 0, tail = Promise.resolve();
  return {
    metadata,
    async render(archive, { width = 720, slideCount } = {}) {
      if (!Number.isInteger(width) || width < 360 || width > 1080) throw new DocumentError('Preview width must be 360…1080 pixels');
      if (!Number.isInteger(slideCount) || slideCount < 1 || slideCount > 20 || archive.byteLength > 100 * 1024 * 1024) throw new DocumentError('Invalid preview project');
      if (pending >= 3) throw new DocumentError('Preview renderer is busy. Retry after the current previews finish.');
      pending++;
      const work = tail.then(async () => {
        // A fresh worker bounds a job's lifetime and frees native raster memory.
        const result = await new Promise((resolve, reject) => {
          const worker = new Worker(new URL('./portable-worker.mjs', import.meta.url), { execArgv: [], workerData: { archive, width, slideCount, assetsPath }, resourceLimits: { maxOldGenerationSizeMb: 256 } });
          const timer = setTimeout(() => finish(new DocumentError('Portable preview timed out')), timeout);
          let done = false;
          async function finish(error, result) {
            if (done) return; done = true; clearTimeout(timer); await worker.terminate();
            error ? reject(error) : resolve(result);
          }
          worker.once('message', message => finish(message.ok ? null : new DocumentError(message.error), message.result));
          worker.once('error', error => finish(error));
          worker.once('exit', code => { if (!done) finish(new Error(`Preview worker exited (${code})`)); });
        });
        result.slides = result.slides.map(s => ({ ...s, bytes: Buffer.from(s.bytes) }));
        return { ...result, sheet: await contactSheet(result.slides), engine: metadata };
      });
      tail = work.catch(() => {});
      try { return await work; } finally { pending--; }
    }
  };
}
