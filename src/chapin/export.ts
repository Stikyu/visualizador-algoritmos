/**
 * Exportar el diagrama como SVG o PNG.
 *
 * La imagen se arma a partir del layout (no copiando el DOM), siempre con la paleta clara
 * para que se pueda imprimir o pegar en un documento, y con la fuente incrustada para que
 * el texto ocupe exactamente lo mismo que en pantalla.
 */
import monoUrl from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2?url';
import monoBoldUrl from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-600-normal.woff2?url';
import { layoutProgram, METRICS, type Layout } from './layout';
import type { Program } from './model';

const PALETTE = {
  bg: '#fffcf5',
  ink: '#1b1915',
  muted: '#5a5448',
  title: '#ece6d9',
};

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function toDataUrl(url: string): Promise<string | null> {
  try {
    const blob = await (await fetch(url)).blob();
    return await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(typeof r.result === 'string' ? r.result : null);
      r.onerror = () => resolve(null);
      r.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

async function fontFaces(): Promise<string> {
  const [regular, bold] = await Promise.all([toDataUrl(monoUrl), toDataUrl(monoBoldUrl)]);
  let css = '';
  if (regular)
    css += `@font-face{font-family:'JetBrains Mono';font-weight:400;src:url(${regular}) format('woff2');}`;
  if (bold)
    css += `@font-face{font-family:'JetBrains Mono';font-weight:600;src:url(${bold}) format('woff2');}`;
  return css;
}

/** SVG autocontenido del layout. */
export function layoutToSvg(layout: Layout, fontCss = ''): string {
  const P = PALETTE;
  const W = layout.width + 2;
  const H = layout.height + 2;
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="-1 -1 ${W} ${H}">`,
    `<style>${fontCss}text{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:${METRICS.fontSize}px;fill:${P.ink};white-space:pre;font-variant-ligatures:none;font-feature-settings:'liga' 0,'calt' 0}</style>`,
    `<rect x="-1" y="-1" width="${W}" height="${H}" fill="${P.bg}"/>`,
    '<g transform="translate(0.5 0.5)">',
  );
  for (const p of layout.prims) {
    if (p.t === 'rect' && p.cls === 'title') {
      parts.push(`<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="${P.title}"/>`);
    }
  }
  for (const p of layout.prims) {
    if (p.t === 'rect') {
      parts.push(
        `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="none" stroke="${P.ink}"/>`,
      );
    } else if (p.t === 'line') {
      parts.push(`<line x1="${p.x1}" y1="${p.y1}" x2="${p.x2}" y2="${p.y2}" stroke="${P.ink}"/>`);
    } else {
      const attrs =
        p.cls === 'small'
          ? ` font-size="${METRICS.smallSize}" fill="${P.muted}" font-weight="600"`
          : p.cls === 'title'
            ? ' font-weight="600"'
            : p.cls === 'muted'
              ? ` fill="${P.muted}"`
              : '';
      const spans = p.lines
        .map((l, k) => `<tspan x="${p.x}" dy="${k === 0 ? 0 : METRICS.lineH}">${esc(l)}</tspan>`)
        .join('');
      parts.push(`<text x="${p.x}" y="${p.y}" text-anchor="${p.anchor}"${attrs}>${spans}</text>`);
    }
  }
  parts.push('</g></svg>');
  return parts.join('');
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Layout para exportar: al ancho preferido, sin depender del tamaño de la pantalla. */
const exportLayout = (program: Program) => layoutProgram(program, Infinity);

export async function downloadSvg(program: Program, filename = 'chapin.svg') {
  const svg = layoutToSvg(exportLayout(program), await fontFaces());
  download(new Blob([svg], { type: 'image/svg+xml' }), filename);
}

export async function downloadPng(program: Program, filename = 'chapin.png', scale = 2) {
  const layout = exportLayout(program);
  const svg = layoutToSvg(layout, await fontFaces());
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('No se pudo dibujar el SVG.'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil((layout.width + 2) * scale);
    canvas.height = Math.ceil((layout.height + 2) * scale);
    const g = canvas.getContext('2d');
    if (!g) throw new Error('Canvas no disponible.');
    g.scale(scale, scale);
    g.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('No se pudo generar el PNG.');
    download(blob, filename);
  } finally {
    URL.revokeObjectURL(url);
  }
}
