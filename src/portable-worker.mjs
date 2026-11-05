// Linux/macOS preview compositor. Coordinates and operators follow the ACE DSL;
// prepared artwork and paths are exported from ACE by RendererApp.swift.
import { parentPort, workerData } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas, loadImage, GlobalFonts, Path2D } from '@napi-rs/canvas';
import sharp from 'sharp';
import { unzipSync } from 'fflate';
import { parseLayout, validateDocument } from './document.mjs';

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const css = c => '#' + c;
const rad = degrees => degrees * Math.PI / 180;
const ratio = { 'square-1-1': 1, 'portrait-4-5': .8, 'portrait-3-4': .75, 'story-9-16': 9 / 16, 'landscape-191-1': 1.91 };
const linear = v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
const encoded = v => 255 * (v <= .0031308 ? v * 12.92 : 1.055 * Math.max(v, 0) ** (1 / 2.4) - .055);
const lut = Array.from({ length: 256 }, (_, i) => linear(i / 255));
const modeName = mode => ({ normal: 'source-over', plusLighter: 'lighter', plusDarker: 'darken', colorBurn: 'color-burn', colorDodge: 'color-dodge', softLight: 'soft-light', hardLight: 'hard-light' })[mode] ?? mode;
function canvas(w, h) { const c = createCanvas(w, h); c.getContext('2d').imageSmoothingQuality = 'high'; return c; }
function round(ctx, x, y, w, h, radius = 0) { ctx.beginPath(); ctx.roundRect(x, y, w, h, Math.min(radius, w / 2, h / 2)); }
function tint(image, color) { const c = canvas(image.width, image.height), ctx = c.getContext('2d'); ctx.drawImage(image, 0, 0); ctx.globalCompositeOperation = 'source-in'; ctx.fillStyle = css(color); ctx.fillRect(0, 0, c.width, c.height); return c; }
function rectIn(p, W, H, index) { const w = p.size[0] * W, h = p.size[1] * H; return [(p.slide - index) * W + p.at[0] * W - w / 2, p.at[1] * H - h / 2, w, h]; }
function blendChannel(b, s, mode) {
  switch (mode) {
    case 'normal': return s;
    case 'multiply': return b * s;
    case 'screen': return b + s - b * s;
    case 'lighten': return Math.max(b, s);
    case 'darken': return Math.min(b, s);
    case 'overlay': return b <= .5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s);
    case 'softLight': return s <= .5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * ((b <= .25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b)) - b);
    case 'difference': return Math.abs(b - s);
    default: throw new Error('Unsupported exposure blend: ' + mode);
  }
}
// Core Image's exposure operators use linear sRGB; ordinary layer modes use
// the Canvas sRGB compositor. Keep alpha unassociated during the calculations.
export function exposure(base, over, p, box = [0, 0, base.width, base.height]) {
  const W = base.width, H = base.height;
  const b = base.getContext('2d').getImageData(0, 0, W, H), s = over.getContext('2d').getImageData(0, 0, W, H);
  const out = canvas(W, H), result = out.getContext('2d').createImageData(W, H), d = result.data;
  const [x, y, w, h] = box, mode = p.mode ?? 'normal';
  for (let row = 0; row < H; row++) for (let col = 0; col < W; col++) {
    const i = (row * W + col) * 4, inside = col + .5 >= x && col + .5 < x + w && row + .5 >= y && row + .5 < y + h;
    const ba = b.data[i + 3] / 255;
    const sa = s.data[i + 3] / 255 * (inside ? p.opacity ?? 1 : 1);
    const oa = sa + ba * (1 - sa);
    let mask = 1;
    if (inside && p.mask && p.mask !== 'off') {
      let luma = .2126 * lut[b.data[i]] + .7152 * lut[b.data[i + 1]] + .0722 * lut[b.data[i + 2]];
      if (p.mask === 'darkAreas') luma = 1 - luma;
      const softness = Math.max(p.softness ?? .25, .001);
      mask = clamp((luma - ((p.threshold ?? .5) - softness / 2)) / softness);
    }
    const a = inside ? ba * (1 - mask) + oa * mask : oa;
    for (let ch = 0; ch < 3; ch++) {
      // Outside the operator box, source-over is in the slide's sRGB space.
      const B = inside ? lut[b.data[i + ch]] : b.data[i + ch] / 255;
      const S = inside ? lut[s.data[i + ch]] : s.data[i + ch] / 255;
      const mixed = sa * (1 - ba) * S + sa * ba * (inside ? blendChannel(B, S, mode) : S) + (1 - sa) * ba * B;
      const v = a > 0 ? (inside ? mixed * mask + B * ba * (1 - mask) : mixed) / a : 0;
      d[i + ch] = inside ? encoded(v) : v * 255;
    }
    d[i + 3] = a * 255;
  }
  out.getContext('2d').putImageData(result, 0, 0); return out;
}

async function render({ archive, width: W, slideCount, assetsPath }) {
  const files = unzipSync(new Uint8Array(archive));
  const doc = validateDocument(parseLayout(Buffer.from(files['carousel.yaml'] ?? []).toString('utf8')));
  if (doc.slides !== slideCount) throw new Error('Preview slide count does not match the project');
  const H = Math.round(W / ratio[doc.ratio]);
  const resources = JSON.parse(readFileSync(join(assetsPath, 'manifest.json'), 'utf8'));
  const warnings = new Set(['Portable Skia preview. Text metrics and effect edges can differ from native ACE export.']);
  const registered = new Set();
  const register = ps => {
    const entry = resources.fontFiles[ps];
    if (!entry) throw new Error('Portable font face is unavailable: ' + ps);
    if (!registered.has(ps)) {
      if (!GlobalFonts.registerFromPath(join(assetsPath, entry.file), ps)) throw new Error('Cannot load font: ' + ps);
      registered.add(ps);
    }
    return ps;
  };
  const cache = new Map();
  async function image(source, bundled = false) {
    if (!source) return null;
    const key = (bundled ? 'bundle:' : 'photo:') + source;
    if (cache.has(key)) { const img = cache.get(key); cache.delete(key); cache.set(key, img); return img; }
    const bytes = bundled ? readFileSync(join(assetsPath, source)) : files[doc.assets[source]?.file];
    if (!bytes) throw new Error('Preview resource missing: ' + source);
    const safe = await sharp(bytes, { limitInputPixels: 25_000_000 }).resize({ width: 2160, height: 2160, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    const img = await loadImage(safe);
    cache.set(key, img); if (cache.size > 6) cache.delete(cache.keys().next().value);
    return img;
  }
  async function drawPhoto(ctx, photo, r, counterFlip = null) {
    const img = photo._image ?? await image(photo.source);
    if (!img) return;
    const crop = photo.crop ?? [0, 0, 1, 1];
    const sx = crop[0] * img.width, sy = crop[1] * img.height, sw = crop[2] * img.width, sh = crop[3] * img.height;
    const [x, y, w, h] = r, scale = Math.max(w / sw, h / sh) * Math.max(1, photo.zoom ?? 1);
    const dw = sw * scale, dh = sh * scale;
    // ACE clamps pan to keep the photo over its window.
    const dx = clamp((photo.pan?.[0] ?? 0) * w, -(dw - w) / 2, (dw - w) / 2);
    const dy = clamp((photo.pan?.[1] ?? 0) * h, -(dh - h) / 2, (dh - h) / 2);
    ctx.save(); ctx.translate(x + w / 2 + dx, y + h / 2 + dy); ctx.rotate(rad(photo.rotate ?? 0));
    if (counterFlip) ctx.scale(counterFlip[0] ? -1 : 1, counterFlip[1] ? -1 : 1);
    ctx.drawImage(img, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh); ctx.restore();
  }
  function shapePath(kind, w, h) {
    const commands = resources.shapes[kind]; if (!commands) throw new Error('Missing shape: ' + kind);
    const p = new Path2D(commands.map(c => c.join(' ')).join(' '));
    return p.transform({ a: w / 1000, b: 0, c: 0, d: h / 1000, e: -w / 2, f: -h / 2 });
  }
  async function drawLayer(wrapper, index) {
    const [kind, p] = Object.entries(wrapper)[0], c = canvas(W, H), ctx = c.getContext('2d');
    const cx = (p.slide - index + p.at[0]) * W, cy = p.at[1] * H;
    ctx.translate(cx, cy); ctx.rotate(rad(p.rotate ?? 0));
    if (p.flip) ctx.scale(p.flip[0] ? -1 : 1, p.flip[1] ? -1 : 1);
    if (kind === 'shape') {
      const w = p.size[0] * W, h = p.size[1] * H, path = shapePath(p.kind, w, h);
      if (p.gradient) {
        const g = p.gradient, a = rad(g.angle ?? 0), dx = Math.cos(a), dy = Math.sin(a), length = Math.abs(w * dx) + Math.abs(h * dy);
        const grad = g.style === 'radial' ? ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(w, h) / 2)
          : g.style === 'triangle' ? ctx.createConicGradient(a, 0, 0) : ctx.createLinearGradient(-dx * length / 2, -dy * length / 2, dx * length / 2, dy * length / 2);
        for (const stop of g.stops) grad.addColorStop(stop.at, css(stop.color)); ctx.fillStyle = grad;
      } else if (p.fill) ctx.fillStyle = css(p.fill);
      if (p.fill) ctx.fill(path);
      if (p.stroke?.width) {
        ctx.save(); const outside = new Path2D(); outside.rect(-W * 2e6, -H * 2e6, W * 4e6, H * 4e6); outside.addPath(path); ctx.clip(outside, 'evenodd');
        ctx.strokeStyle = css(p.stroke.color); ctx.lineJoin = 'round'; ctx.lineWidth = 2 * p.stroke.width * W; ctx.stroke(path); ctx.restore();
      }
    } else if (kind === 'text') {
      let family = p.font.family;
      if (!family) {
        family = ({ system: 'Onest@1', rounded: 'Onest@1', serif: 'Playfair Display@1', mono: 'DejaVu Sans Mono@portable' })[p.font.design];
        warnings.add(`System font design ${p.font.design} uses bundled ${family.split('@')[0]} in portable previews.`);
      }
      const key = (p.font.weight ?? 'regular') + (p.font.italic ? '-italic' : '');
      const face = resources.fonts[family]?.[key]; if (!face) throw new Error('Missing portable font mapping: ' + family + '/' + key);
      register(face);
      const size = p.font.size * W;
      if (size > 10000) throw new Error('Text size exceeds the portable preview limit');
      // Each registered face has its own alias. Weight selection is done by ACE's
      // exported face map, including its intentional weight substitutions.
      const syntheticItalic = p.font.italic && !/italic|oblique/i.test(face);
      ctx.font = `${syntheticItalic ? 'italic ' : ''}${size}px "${face}"`;
      ctx.letterSpacing = `${(p.tracking ?? 0) * W}px`;
      let text = p.string;
      if (p.case === 'upper') text = text.toLocaleUpperCase();
      if (p.case === 'lower') text = text.toLocaleLowerCase();
      if (p.case === 'title') text = text.replace(/(^|\s)(\S)/gu, (_, a, b) => a + b.toLocaleUpperCase());
      const lines = text.split('\n'), metrics = lines.map(line => ctx.measureText(line || ' '));
      const ascent = Math.max(...metrics.map(m => m.fontBoundingBoxAscent)), descent = Math.max(...metrics.map(m => m.fontBoundingBoxDescent));
      const pitch = ascent + descent + (p.leading ?? 0) * W, total = ascent + descent + pitch * (lines.length - 1);
      const bw = Math.max(...metrics.map(m => m.width));
      if (p.background) { ctx.fillStyle = css(p.background); round(ctx, -bw / 2 - W / 30, -total / 2 - W / 60, bw + W / 15, total + W / 30, W * 8 / 300); ctx.fill(); }
      ctx.fillStyle = css(p.color); ctx.textBaseline = 'alphabetic';
      for (const [i, line] of lines.entries()) {
        const x = p.align === 'left' ? -bw / 2 : p.align === 'right' ? bw / 2 - metrics[i].width : -metrics[i].width / 2;
        const y = -total / 2 + ascent + i * pitch;
        ctx.fillText(line, x, y);
        ctx.lineWidth = Math.max(1, size / 18); ctx.strokeStyle = css(p.color);
        for (const decor of p.decorations ?? []) { const yy = y + (decor === 'underline' ? size * .1 : -size * .3); ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + metrics[i].width, yy); ctx.stroke(); }
      }
    } else if (kind === 'image') {
      const w = p.size[0] * W, h = p.size[1] * H;
      ctx.save(); round(ctx, -w / 2, -h / 2, w, h, (p.corner ?? 0) * W); ctx.clip();
      let photo = p;
      if (p.blend && p.source) {
        const base = await image(p.source), overlay = await image(p.blend.source);
        const b = canvas(base.width, base.height), o = canvas(base.width, base.height);
        b.getContext('2d').drawImage(base, 0, 0); await drawPhoto(o.getContext('2d'), { _image: overlay }, [0, 0, base.width, base.height]);
        photo = { ...p, _image: exposure(b, o, p.blend) };
      }
      await drawPhoto(ctx, photo, [-w / 2, -h / 2, w, h]); ctx.restore();
      if (p.border?.width) { round(ctx, -w / 2, -h / 2, w, h, (p.corner ?? 0) * W); ctx.strokeStyle = css(p.border.color); ctx.lineWidth = p.border.width * W; ctx.stroke(); }
    } else if (kind === 'sticker') {
      const source = p.source?.startsWith('catalog:') ? resources.stickers[p.source] : p.source;
      let img = source ? await image(source, p.source.startsWith('catalog:')) : null;
      if (img) { if (p.color) img = tint(img, p.color); ctx.drawImage(img, -p.size[0] * W / 2, -p.size[1] * H / 2, p.size[0] * W, p.size[1] * H); }
    } else if (kind === 'frame') {
      const f = resources.frames[p.preset]; if (!f) throw new Error('Missing prepared frame: ' + p.preset);
      const w = Math.ceil(p.width * W), h = Math.ceil(w / f.aspect);
      if (w * h > 16_000_000 || w > 8192 || h > 8192) throw new Error('Frame exceeds the portable preview raster limit');
      const art = canvas(w, h), ac = art.getContext('2d');
      let base = await image(f.base, true);
      if (p.ink) base = tint(base, p.ink.color);
      ac.globalAlpha = p.ink ? p.ink.opacity ?? 1 : 1; ac.drawImage(base, 0, 0, w, h); ac.globalAlpha = 1;
      const photos = canvas(w, h), pc = photos.getContext('2d');
      for (const [i, win] of f.windows.entries()) {
        if (!p.photos[i].source) continue;
        const layer = canvas(w, h), lc = layer.getContext('2d'); const [x, y, ww, hh] = win.rect;
        lc.translate((x + ww / 2) * w, (y + hh / 2) * h); lc.rotate(rad(win.angle));
        await drawPhoto(lc, p.photos[i], [-ww * w / 2, -hh * h / 2, ww * w, hh * h], p.flip);
        lc.resetTransform();
        const mask = canvas(w, h), mc = mask.getContext('2d');
        if (win.mask) { const [mx, my, mw, mh] = win.maskRect; mc.drawImage(await image(win.mask, true), mx * w, my * h, mw * w, mh * h); }
        else { mc.beginPath(); for (const [j, point] of win.outline.entries()) { if (!j) mc.moveTo(point[0] * w, point[1] * h); else mc.lineTo(point[0] * w, point[1] * h); } mc.closePath(); mc.fill(); }
        lc.globalCompositeOperation = 'destination-in'; lc.drawImage(mask, 0, 0); pc.drawImage(layer, 0, 0);
      }
      ac.globalCompositeOperation = 'destination-over'; ac.drawImage(photos, 0, 0); ac.globalCompositeOperation = 'source-over';
      if (f.overlay) ac.drawImage(await image(f.overlay, true), 0, 0, w, h);
      ctx.drawImage(art, -w / 2, -h / 2);
    } else if (kind === 'grid') {
      const w = p.size[0] * W, h = p.size[1] * H, o = (p.outside ?? 0) * W, sp = (p.spacing ?? 0) * W, aw = w - 2 * o, ah = h - 2 * o;
      ctx.translate(-w / 2, -h / 2); ctx.fillStyle = css(p.color); ctx.fillRect(0, 0, w, h);
      const rects = p.cells.map(({ rect: [x, y, cw, ch] }) => { const l = x > .000001 ? sp / 2 : 0, t = y > .000001 ? sp / 2 : 0; return [o + x * aw + l, o + y * ah + t, cw * aw - l - (x + cw < .999999 ? sp / 2 : 0), ch * ah - t - (y + ch < .999999 ? sp / 2 : 0)]; });
      const stamp = p.swap?.window === 'stamp' ? await image('stamp.png', true) : null;
      const photos = p.cells.map(({ photo }, i) => photo.source ? photo : stamp && p.cells[1 - i]?.photo.source ? { _image: stamp, zoom: 1.12 } : null);
      for (const [i, r] of rects.entries()) {
        ctx.save(); const radius = (p.corner ?? 0) * W;
        const [x, y, cw, ch] = p.cells[i].rect;
        const corners = p.swap ? [x <= .001 && y <= .001, x + cw >= .999 && y <= .001, x + cw >= .999 && y + ch >= .999, x <= .001 && y + ch >= .999].map(yes => yes ? Math.min(radius, r[2] / 2, r[3] / 2) : 0) : radius;
        ctx.beginPath(); ctx.roundRect(...r, corners); ctx.clip(); if (photos[i]) await drawPhoto(ctx, photos[i], r); ctx.restore();
      }
      if (p.swap) {
        const sw = p.swap, windows = rects.map(([x, y, cw, ch], i) => {
          const aspect = sw.aspect ?? (stamp ? 4 / 3 : 1), area = sw.area ?? .2; let hh = Math.sqrt(area * cw * ch / aspect), ww = hh * aspect; const fit = Math.min(1, cw / ww, ch / hh); ww *= fit; hh *= fit;
          const mirror = i ? -1 : 1;
          return [x + clamp((sw.mode === 'horizontal' ? (i ? 0 : cw - ww) : (cw - ww) / 2) + mirror * (sw.offset?.[0] ?? 0) * cw, 0, cw - ww), y + clamp((ch - hh) / 2 + mirror * (sw.offset?.[1] ?? 0) * ch, 0, ch - hh), ww, hh];
        });
        for (let i = 0; i < 2; i++) {
          if (!photos[i] || !photos[1 - i]) continue;
          const dest = windows[i], src = windows[1 - i], other = rects[1 - i], dx = dest[0] + dest[2] / 2 - src[0] - src[2] / 2, dy = dest[1] + dest[3] / 2 - src[1] - src[3] / 2;
          ctx.save();
          if (stamp) {
            const tw = Math.ceil(dest[2]), th = Math.ceil(dest[3]);
            if (tw * th > 16_000_000) throw new Error('Stamp exceeds preview limit');
            const win = canvas(tw, th), wc = win.getContext('2d');
            await drawPhoto(wc, photos[1 - i], [other[0] + dx - dest[0], other[1] + dy - dest[1], other[2], other[3]]);
            wc.globalCompositeOperation = 'destination-in'; wc.drawImage(stamp, 0, 0, tw, th);
            const side = Math.min(tw, th), outwards = !p.cells[i].photo.source;
            if (!outwards) {
              const edge = canvas(tw, th), ec = edge.getContext('2d');
              ec.fillStyle = '#000'; ec.fillRect(0, 0, tw, th); ec.globalCompositeOperation = 'destination-out'; ec.drawImage(stamp, 0, 0, tw, th);
              wc.globalCompositeOperation = 'source-atop'; wc.shadowColor = '#00000061'; wc.shadowBlur = side * .11; wc.shadowOffsetX = side * .008; wc.shadowOffsetY = side * .022; wc.drawImage(edge, 0, 0);
            } else {
              ctx.shadowColor = '#00000061'; ctx.shadowBlur = side * .11; ctx.shadowOffsetX = side * .008; ctx.shadowOffsetY = side * .022;
            }
            ctx.drawImage(win, ...dest);
          } else { ctx.beginPath(); ctx.rect(...dest); ctx.clip(); await drawPhoto(ctx, photos[1 - i], [other[0] + dx, other[1] + dy, other[2], other[3]]); }
          ctx.restore();
          if (!stamp && sw.border?.width) { ctx.strokeStyle = css(sw.border.color); ctx.lineWidth = sw.border.width * W; ctx.strokeRect(...dest); }
        }
      }
    } else throw new Error('Unsupported content layer: ' + kind);
    ctx.resetTransform();
    let out = c;
    if (p.shadow && p.shadow.enabled !== false) {
      out = canvas(W, H); const sc = out.getContext('2d'), s = p.shadow;
      const opacity = Math.round((s.opacity ?? .5) * 255).toString(16).padStart(2, '0');
      sc.shadowColor = css(s.color + opacity); sc.shadowBlur = (s.blur ?? 0) * W; sc.shadowOffsetX = Math.cos(rad(s.angle ?? 45)) * (s.distance ?? 0) * W; sc.shadowOffsetY = Math.sin(rad(s.angle ?? 45)) * (s.distance ?? 0) * W;
      sc.drawImage(c, 0, 0);
    }
    if (p.opacity !== undefined && p.opacity < 1) { const faded = canvas(W, H), fc = faded.getContext('2d'); fc.globalAlpha = p.opacity; fc.drawImage(out, 0, 0); out = faded; }
    return out;
  }
  const content = w => !w.mask && !w.blender;
  const pairs = new Map(), consumed = new Set();
  for (let i = 0; i < doc.layers.length; i++) if (doc.layers[i].mask) {
    let below = i - 1, above = i + 1;
    while (below >= 0 && !content(doc.layers[below])) below--;
    while (above < doc.layers.length && !content(doc.layers[above])) above++;
    if (below >= 0 && above < doc.layers.length) { pairs.set(i, [below, above]); consumed.add(above); }
  }
  async function stencil(mask, pair, index) {
    const a = await drawLayer(doc.layers[pair[0]], index), tex = await drawLayer(doc.layers[pair[1]], index);
    const ad = a.getContext('2d').getImageData(0, 0, W, H), td = tex.getContext('2d').getImageData(0, 0, W, H);
    const target = mask.color.slice(0, 6).match(/../g).map(v => lut[parseInt(v, 16)]), matte = new Uint8Array(W * H), grown = new Uint8Array(W * H);
    for (let j = 0; j < matte.length; j++) { const i = j * 4; const distance = (Math.abs(lut[ad.data[i]] - target[0]) + Math.abs(lut[ad.data[i + 1]] - target[1]) + Math.abs(lut[ad.data[i + 2]] - target[2])) / 3; matte[j] = Math.round(255 * clamp(1 - distance / .25) * (mask.strength ?? 1) * ad.data[i + 3] / 255); }
    // Core Image grows the colour matte by 2.5 output pixels before cutting.
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { if (dx * dx + dy * dy <= 6.25 && x + dx >= 0 && x + dx < W && y + dy >= 0 && y + dy < H) v = Math.max(v, matte[(y + dy) * W + x + dx]); } grown[y * W + x] = v; }
    const box = rectIn(mask, W, H, index);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const j = y * W + x; td.data[j * 4 + 3] *= (x + .5 >= box[0] && x + .5 < box[0] + box[2] && y + .5 >= box[1] && y + .5 < box[1] + box[3] ? grown[j] / 255 : 0); }
    tex.getContext('2d').putImageData(td, 0, 0); return tex;
  }
  const slides = [];
  for (let index = 1; index <= doc.slides; index++) {
    let result = canvas(W, H), segment = result, operator = null;
    result.getContext('2d').fillStyle = css(doc.background); result.getContext('2d').fillRect(0, 0, W, H);
    for (const [i, wrapper] of doc.layers.entries()) {
      if (wrapper.blender) {
        if (operator) result = exposure(result, segment, operator, rectIn(operator, W, H, index));
        operator = wrapper.blender; segment = canvas(W, H); continue;
      }
      if (consumed.has(i)) continue;
      const [kind, p] = Object.entries(wrapper)[0];
      const layer = kind === 'mask' ? pairs.has(i) ? await stencil(p, pairs.get(i), index) : null : await drawLayer(wrapper, index);
      if (!layer) continue;
      const ctx = segment.getContext('2d');
      if (p.blendMode === 'plusDarker') {
        // Canvas has no plus-darker operation; use its exact clamped sum.
        const b = ctx.getImageData(0, 0, W, H), s = layer.getContext('2d').getImageData(0, 0, W, H);
        for (let j = 0; j < b.data.length; j += 4) {
          const ba = b.data[j + 3] / 255, sa = s.data[j + 3] / 255, a = sa + ba * (1 - sa);
          for (let ch = 0; ch < 3; ch++) b.data[j + ch] = a ? ((1 - sa) * ba * b.data[j + ch] + (1 - ba) * sa * s.data[j + ch] + ba * sa * Math.max(0, b.data[j + ch] + s.data[j + ch] - 255)) / a : 0;
          b.data[j + 3] = a * 255;
        }
        ctx.putImageData(b, 0, 0);
      } else { ctx.globalCompositeOperation = modeName(p.blendMode ?? 'normal'); ctx.drawImage(layer, 0, 0); ctx.globalCompositeOperation = 'source-over'; }
    }
    if (operator) result = exposure(result, segment, operator, rectIn(operator, W, H, index));
    slides.push({ file: `slide-${String(index).padStart(2, '0')}.png`, slide: index, width: W, height: H, bytes: await result.encode('png') });
  }
  return { slides, warnings: [...warnings] };
}

if (parentPort) render(workerData).then(result => parentPort.postMessage({ ok: true, result }), error => parentPort.postMessage({ ok: false, error: error.message }));
