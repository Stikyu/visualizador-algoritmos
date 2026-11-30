/**
 * Motor de diagramación de Chapín: convierte el árbol de bloques en primitivas posicionadas
 * (rectángulos, líneas y textos) para un ancho dado.
 *
 * El texto va en fuente monoespaciada, así el ancho de cada línea es exactamente
 * `caracteres × ancho de carácter` y el cálculo no necesita medir nada en el navegador
 * (y se puede testear en Node).
 *
 * Convenciones del dibujo (Nassi-Shneiderman estándar):
 *  - acción: un rectángulo; si llama a un módulo propio, con doble barra a los costados.
 *  - si: un encabezado con dos diagonales que bajan hasta el punto donde se separan las
 *    columnas V (verdadero, izquierda) y F (falso, derecha).
 *  - según: lo mismo, con una fila de etiquetas y una columna por caso.
 *  - mientras / para: el encabezado arriba y el cuerpo sangrado a la derecha (forma de "Γ").
 *  - repetir / do-while: el cuerpo sangrado arriba y la condición abajo (forma de "L").
 */
import { blockLines, type Block, type Module, type Program } from './model';

export const METRICS = {
  fontSize: 13,
  /** Ancho de un carácter de JetBrains Mono: 600/1000 em. */
  charW: 13 * 0.6,
  lineH: 18,
  /** Distancia del borde superior de una línea a su línea de base. */
  baseline: 13,
  padX: 8,
  padY: 6,
  /** Sangría del cuerpo de las repeticiones. */
  gutter: 22,
  /** Separación entre módulos. */
  moduleGap: 28,
  /** Ancho máximo de una línea de texto "cómoda" (en caracteres) para el ancho preferido. */
  comfyChars: 46,
  smallSize: 11,
} as const;

const M = METRICS;

export type Prim =
  | {
      readonly t: 'rect';
      x: number;
      y: number;
      w: number;
      h: number;
      cls: 'box' | 'title' | 'head';
    }
  | { readonly t: 'line'; x1: number; y1: number; x2: number; y2: number; cls?: 'thin' }
  | {
      readonly t: 'text';
      x: number;
      y: number;
      lines: readonly string[];
      anchor: 'start' | 'middle' | 'end';
      cls?: 'small' | 'title' | 'muted';
    };

/** Zona sensible de un bloque: lo que se resalta y lo que responde al mouse. */
export interface Zone {
  readonly id: number;
  /** Líneas del código que corresponden a esta zona. */
  readonly lines: readonly number[];
  /** Polígono (lista de puntos) que cubre la zona. */
  readonly points: readonly (readonly [number, number])[];
  /** Descripción para lectores de pantalla y tooltip. */
  readonly label: string;
}

export interface Layout {
  readonly width: number;
  readonly height: number;
  readonly prims: readonly Prim[];
  readonly zones: readonly Zone[];
}

// ---------- texto ----------

/** Corta `text` en líneas de a lo sumo `maxChars` caracteres, prefiriendo los espacios. */
export function wrap(text: string, maxChars: number): string[] {
  const max = Math.max(4, Math.floor(maxChars));
  const chars = Array.from(text);
  if (chars.length <= max) return [text];
  const out: string[] = [];
  let rest = chars;
  while (rest.length > max) {
    let cut = -1;
    for (let k = max; k > max * 0.4; k--) {
      if (rest[k] === ' ') {
        cut = k;
        break;
      }
    }
    if (cut < 0) {
      out.push(rest.slice(0, max).join(''));
      rest = rest.slice(max);
    } else {
      out.push(rest.slice(0, cut).join(''));
      rest = rest.slice(cut + 1);
    }
  }
  if (rest.length) out.push(rest.join(''));
  return out;
}

const len = (s: string) => Array.from(s).length;
const textW = (chars: number) => chars * M.charW;
// El 0.01 absorbe errores de redondeo: un texto que entra justo no se corta.
const charsFor = (width: number) => Math.floor((width - 2 * M.padX) / M.charW + 0.01);
const linesH = (n: number) => n * M.lineH + 2 * M.padY;
const EMPTY_PREF = 40;
const EMPTY_MIN = 28;
const MIN_TEXT_CHARS = 6;

// ---------- anchos preferido y mínimo ----------

function prefText(text: string, extra = 0): number {
  return textW(Math.min(len(text), M.comfyChars)) + 2 * M.padX + extra;
}

function prefSeq(blocks: readonly Block[]): number {
  return blocks.length === 0 ? EMPTY_PREF : Math.max(...blocks.map(pref));
}

function pref(b: Block): number {
  switch (b.kind) {
    case 'action':
      return prefText(b.text, b.role === 'call' ? 10 : 0);
    case 'loop':
      return Math.max(prefText(b.header), M.gutter + prefSeq(b.body));
    case 'repeat':
      return Math.max(prefText(b.footer), M.gutter + prefSeq(b.body));
    case 'if':
      return Math.max(prefText(b.cond) * 1.4, prefSeq(b.then) + prefSeq(b.otherwise));
    case 'switch':
      return Math.max(
        prefText(b.expr) * 1.4,
        b.cases.reduce((s, c) => s + Math.max(prefText(c.label), prefSeq(c.body)), 0),
      );
  }
}

function minSeq(blocks: readonly Block[]): number {
  return blocks.length === 0 ? EMPTY_MIN : Math.max(...blocks.map(minW));
}

function minW(b: Block): number {
  const text = textW(MIN_TEXT_CHARS) + 2 * M.padX;
  switch (b.kind) {
    case 'action':
      return text + (b.role === 'call' ? 10 : 0);
    case 'loop':
    case 'repeat':
      return M.gutter + minSeq(b.body);
    case 'if':
      return Math.max(text, minSeq(b.then) + minSeq(b.otherwise));
    case 'switch':
      return Math.max(
        text,
        b.cases.reduce((s, c) => s + Math.max(textW(3) + 2 * M.padX, minSeq(c.body)), 0),
      );
  }
}

/**
 * Reparte `w` píxeles entre columnas: si sobra espacio, en proporción al ancho preferido;
 * si falta, achica cada una en proporción a lo que le sobra sobre su mínimo.
 */
export function distribute(w: number, prefs: readonly number[], mins: readonly number[]): number[] {
  const P = prefs.reduce((a, b) => a + b, 0);
  const Mn = mins.reduce((a, b) => a + b, 0);
  let raw: number[];
  if (w >= P) raw = prefs.map((p) => p + ((w - P) * p) / P);
  else {
    const slack = prefs.map((p, i) => Math.max(0, p - mins[i]));
    const S = slack.reduce((a, b) => a + b, 0);
    const avail = Math.max(0, w - Mn);
    raw = mins.map((m, i) => m + (S > 0 ? (avail * slack[i]) / S : avail / mins.length));
  }
  // Enteros que suman exactamente w (líneas nítidas).
  const out: number[] = [];
  let acc = 0;
  let accRaw = 0;
  for (let i = 0; i < raw.length; i++) {
    accRaw += raw[i];
    const next = i === raw.length - 1 ? w : Math.round(accRaw);
    out.push(next - acc);
    acc = next;
  }
  return out;
}

// ---------- diagramación ----------

interface Ctx {
  prims: Prim[];
  zones: Zone[];
}

/** Bloque medido para un ancho: su alto y cómo dibujarlo en (x, y). */
interface Measured {
  readonly h: number;
  draw(ctx: Ctx, x: number, y: number): void;
}

const rectPts = (x: number, y: number, w: number, h: number): [number, number][] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

function addZone(ctx: Ctx, b: Block, points: [number, number][], label: string) {
  ctx.zones.push({ id: ctx.zones.length, lines: blockLines(b), points, label });
}

/** Encabezado con diagonales (si / según). Devuelve el alto y dónde va el texto. */
function triangleHead(text: string, w: number, split: number) {
  let best = { H: Infinity, lines: [text], tw: 0 };
  for (const f of [0.9, 0.8, 0.7, 0.6, 0.5, 0.4]) {
    const lines = wrap(text, charsFor(w * f));
    const tw = textW(Math.max(...lines.map(len)));
    const bottom = M.padY + lines.length * M.lineH;
    // Margen a cada lado para que el texto no toque las diagonales.
    const free = 1 - (tw + 4 * M.padX) / w;
    if (free <= 0.05) continue;
    // Alto mínimo: el texto más una línea libre abajo para las letras V y F.
    const H = Math.max(bottom / free, bottom + M.lineH - 2, 2 * M.lineH + M.padY);
    if (H < best.H) best = { H, lines, tw };
  }
  if (!Number.isFinite(best.H)) {
    const lines = wrap(text, charsFor(w));
    best = { H: linesH(lines.length) + M.lineH, lines, tw: textW(Math.max(...lines.map(len))) };
  }
  const H = Math.ceil(best.H);
  const yb = M.padY + best.lines.length * M.lineH;
  const left = (split * yb) / H;
  const right = w - ((w - split) * yb) / H;
  return {
    H,
    lines: best.lines,
    cx: Math.max(M.padX + best.tw / 2, Math.min(w - M.padX - best.tw / 2, (left + right) / 2)),
  };
}

function measureSeq(blocks: readonly Block[], w: number): Measured {
  const parts = blocks.map((b) => measure(b, w));
  const h = parts.length === 0 ? linesH(1) : parts.reduce((s, p) => s + p.h, 0);
  return {
    h,
    draw(ctx, x, y) {
      let cy = y;
      for (const p of parts) {
        p.draw(ctx, x, cy);
        cy += p.h;
      }
    },
  };
}

function measure(b: Block, w: number): Measured {
  switch (b.kind) {
    case 'action': {
      const inset = b.role === 'call' ? 5 : 0;
      const lines = wrap(b.text, charsFor(w - 2 * inset));
      const h = linesH(lines.length);
      return {
        h,
        draw(ctx, x, y) {
          addZone(
            ctx,
            b,
            rectPts(x, y, w, h),
            (b.role === 'call' ? 'Llamada: ' : 'Acción: ') + b.text,
          );
          ctx.prims.push({ t: 'rect', x, y, w, h, cls: 'box' });
          if (inset) {
            ctx.prims.push({ t: 'line', x1: x + inset, y1: y, x2: x + inset, y2: y + h });
            ctx.prims.push({ t: 'line', x1: x + w - inset, y1: y, x2: x + w - inset, y2: y + h });
          }
          ctx.prims.push({
            t: 'text',
            x: x + M.padX + inset,
            y: y + M.padY + M.baseline,
            lines,
            anchor: 'start',
          });
        },
      };
    }

    case 'loop':
    case 'repeat': {
      const label = b.kind === 'loop' ? b.header : b.footer;
      const lines = wrap(label || '…', charsFor(w));
      const th = linesH(lines.length);
      const body = measureSeq(b.body, w - M.gutter);
      const h = th + body.h;
      const top = b.kind === 'loop';
      return {
        h,
        draw(ctx, x, y) {
          const g = x + M.gutter;
          const pts: [number, number][] = top
            ? [
                [x, y],
                [x + w, y],
                [x + w, y + th],
                [g, y + th],
                [g, y + h],
                [x, y + h],
              ]
            : [
                [x, y],
                [g, y],
                [g, y + body.h],
                [x + w, y + body.h],
                [x + w, y + h],
                [x, y + h],
              ];
          addZone(ctx, b, pts, (top ? 'Repetición: ' : 'Repetir, condición al final: ') + label);
          ctx.prims.push({ t: 'rect', x, y, w, h, cls: 'box' });
          const ty = top ? y : y + body.h;
          ctx.prims.push({
            t: 'text',
            x: x + M.padX,
            y: ty + M.padY + M.baseline,
            lines,
            anchor: 'start',
          });
          body.draw(ctx, g, top ? y + th : y);
          if (b.body.length === 0) {
            ctx.prims.push({
              t: 'rect',
              x: g,
              y: top ? y + th : y,
              w: w - M.gutter,
              h: body.h,
              cls: 'box',
            });
          }
        },
      };
    }

    case 'if': {
      const [wt, wf] = distribute(
        w,
        [prefSeq(b.then), prefSeq(b.otherwise)],
        [minSeq(b.then), minSeq(b.otherwise)],
      );
      const head = triangleHead(b.cond, w, wt);
      const t = measureSeq(b.then, wt);
      const f = measureSeq(b.otherwise, wf);
      const colH = Math.max(t.h, f.h);
      const h = head.H + colH;
      return {
        h,
        draw(ctx, x, y) {
          addZone(ctx, b, rectPts(x, y, w, head.H), `Si ${b.cond}`);
          ctx.prims.push({ t: 'rect', x, y, w, h, cls: 'box' });
          ctx.prims.push({ t: 'line', x1: x, y1: y, x2: x + wt, y2: y + head.H });
          ctx.prims.push({ t: 'line', x1: x + w, y1: y, x2: x + wt, y2: y + head.H });
          ctx.prims.push({ t: 'line', x1: x, y1: y + head.H, x2: x + w, y2: y + head.H });
          ctx.prims.push({
            t: 'text',
            x: x + head.cx,
            y: y + M.padY + M.baseline,
            lines: head.lines,
            anchor: 'middle',
          });
          ctx.prims.push({
            t: 'text',
            x: x + 5,
            y: y + head.H - 5,
            lines: ['V'],
            anchor: 'start',
            cls: 'small',
          });
          ctx.prims.push({
            t: 'text',
            x: x + w - 5,
            y: y + head.H - 5,
            lines: ['F'],
            anchor: 'end',
            cls: 'small',
          });
          ctx.prims.push({ t: 'line', x1: x + wt, y1: y + head.H, x2: x + wt, y2: y + h });
          t.draw(ctx, x, y + head.H);
          f.draw(ctx, x + wt, y + head.H);
        },
      };
    }

    case 'switch': {
      const cases =
        b.cases.length > 0 ? b.cases : [{ label: '', body: [], line: b.line, isDefault: true }];
      const widths = distribute(
        w,
        cases.map((c) => Math.max(prefText(c.label), prefSeq(c.body))),
        cases.map((c) => Math.max(textW(3) + 2 * M.padX, minSeq(c.body))),
      );
      const xs: number[] = [];
      widths.reduce((acc, cw) => (xs.push(acc), acc + cw), 0);
      const split = xs[xs.length - 1];
      const head = triangleHead(b.expr, w, split);
      const labels = cases.map((c, i) => wrap(c.label, charsFor(widths[i])));
      const labelH = linesH(Math.max(...labels.map((l) => l.length)));
      const bodies = cases.map((c, i) => measureSeq(c.body, widths[i]));
      const colH = Math.max(...bodies.map((m) => m.h));
      const h = head.H + labelH + colH;
      return {
        h,
        draw(ctx, x, y) {
          addZone(ctx, b, rectPts(x, y, w, head.H + labelH), `Según ${b.expr}`);
          ctx.prims.push({ t: 'rect', x, y, w, h, cls: 'box' });
          ctx.prims.push({ t: 'line', x1: x, y1: y, x2: x + split, y2: y + head.H });
          ctx.prims.push({ t: 'line', x1: x + w, y1: y, x2: x + split, y2: y + head.H });
          ctx.prims.push({ t: 'line', x1: x, y1: y + head.H, x2: x + w, y2: y + head.H });
          ctx.prims.push({
            t: 'line',
            x1: x,
            y1: y + head.H + labelH,
            x2: x + w,
            y2: y + head.H + labelH,
          });
          ctx.prims.push({
            t: 'text',
            x: x + head.cx,
            y: y + M.padY + M.baseline,
            lines: head.lines,
            anchor: 'middle',
          });
          cases.forEach((c, i) => {
            const cx = x + xs[i];
            if (i > 0) ctx.prims.push({ t: 'line', x1: cx, y1: y + head.H, x2: cx, y2: y + h });
            ctx.prims.push({
              t: 'text',
              x: cx + widths[i] / 2,
              y: y + head.H + M.padY + M.baseline,
              lines: labels[i],
              anchor: 'middle',
              cls: c.isDefault ? 'muted' : undefined,
            });
            bodies[i].draw(ctx, cx, y + head.H + labelH);
          });
        },
      };
    }
  }
}

// ---------- programa ----------

export function moduleTitle(m: Module, program: Program): string | null {
  if (m.name) return m.name;
  return program.modules.length > 1 ? 'Programa principal' : null;
}

/** Ancho preferido y mínimo de todo el programa. */
export function programWidths(program: Program): { pref: number; min: number } {
  let p = 0;
  let mn = 0;
  for (const m of program.modules) {
    p = Math.max(p, prefSeq(m.body), m.name ? prefText(m.name) : 0);
    mn = Math.max(mn, minSeq(m.body));
  }
  // +2 de holgura: los anchos de las columnas se redondean a píxeles enteros.
  return { pref: Math.ceil(p) + 2, min: Math.ceil(mn) };
}

/**
 * Diagrama completo para un ancho disponible. Usa el ancho preferido si entra (un diagrama
 * simple no se estira de lado a lado) y nunca baja del mínimo (en ese caso hay scroll).
 */
export function layoutProgram(program: Program, available: number): Layout {
  const { pref: p, min: mn } = programWidths(program);
  const w = Math.round(Math.max(mn, 200, Math.min(available, Math.max(p, 340))));
  const ctx: Ctx = { prims: [], zones: [] };
  let y = 0;
  program.modules.forEach((m, idx) => {
    if (idx > 0) y += M.moduleGap;
    const title = moduleTitle(m, program);
    if (title) {
      const lines = wrap(title, charsFor(w));
      const th = linesH(lines.length);
      ctx.prims.push({ t: 'rect', x: 0, y, w, h: th, cls: 'title' });
      ctx.prims.push({
        t: 'text',
        x: M.padX,
        y: y + M.padY + M.baseline,
        lines,
        anchor: 'start',
        cls: 'title',
      });
      ctx.zones.push({
        id: ctx.zones.length,
        lines: [m.line],
        points: rectPts(0, y, w, th),
        label: `Módulo ${title}`,
      });
      y += th;
    }
    const body = measureSeq(m.body, w);
    body.draw(ctx, 0, y);
    y += body.h;
  });
  return { width: w, height: y, prims: ctx.prims, zones: ctx.zones };
}
