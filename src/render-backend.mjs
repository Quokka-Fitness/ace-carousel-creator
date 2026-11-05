import { nativeRenderer } from './renderer.mjs';
import { portableRenderer } from './portable-renderer.mjs';

export function configuredRenderer() {
  const backend = process.env.CAROUSEL_RENDERER ?? (process.env.CAROUSEL_RENDERER_CONFIG ? 'native' : process.platform === 'linux' ? 'portable' : 'off');
  if (backend === 'off') return null;
  if (backend === 'native') return nativeRenderer();
  if (backend === 'portable') return portableRenderer();
  throw new Error('CAROUSEL_RENDERER must be native, portable, or off');
}
