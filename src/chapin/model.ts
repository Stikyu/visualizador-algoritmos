/**
 * Modelo de un diagrama de Chapín (Nassi-Shneiderman).
 *
 * Los parsers de cada lenguaje producen este árbol y el motor de diagramación lo dibuja.
 * Nada de este archivo depende de React ni del DOM.
 *
 * Cada bloque recuerda la línea del código fuente de donde salió (`line`, 1-indexada).
 * Eso permite resaltar el bloque que corresponde a la línea activa del pseudocódigo y el
 * resaltado cruzado código ↔ diagrama en el conversor.
 */

/** Acción simple: una asignación, una llamada, una lectura/escritura, un `return`… */
export interface ActionBlock {
  readonly kind: 'action';
  readonly text: string;
  readonly line: number;
  /** Última línea si la sentencia ocupa varias (por defecto, `line`). */
  readonly endLine?: number;
  /** `call`: llamada a un módulo definido en el mismo programa (se dibuja con doble barra). */
  readonly role?: 'call';
}

/** Selección simple o doble (si / si no). `otherwise` vacío = no hay rama falsa. */
export interface IfBlock {
  readonly kind: 'if';
  readonly cond: string;
  readonly then: readonly Block[];
  readonly otherwise: readonly Block[];
  readonly line: number;
  /** Línea del `else` / `si no`, si existe. */
  readonly elseLine?: number;
}

/** Selección múltiple (switch / según / match). */
export interface SwitchBlock {
  readonly kind: 'switch';
  readonly expr: string;
  readonly cases: readonly SwitchCase[];
  readonly line: number;
}

export interface SwitchCase {
  /** Valores del caso, ya unidos ("1, 2") o "otro" para el default. */
  readonly label: string;
  readonly body: readonly Block[];
  readonly line: number;
  readonly isDefault: boolean;
}

/**
 * Repetición con la condición evaluada ANTES del cuerpo: `while` y `for` (incluido el
 * "para cada"). `header` es el encabezado tal como está en el código.
 */
export interface LoopBlock {
  readonly kind: 'loop';
  readonly variant: 'while' | 'for';
  readonly header: string;
  readonly body: readonly Block[];
  readonly line: number;
}

/**
 * Repetición con la condición evaluada DESPUÉS del cuerpo: `do … while` y `repetir … hasta`.
 * `footer` es el texto de la condición tal como está en el código.
 */
export interface RepeatBlock {
  readonly kind: 'repeat';
  readonly footer: string;
  readonly body: readonly Block[];
  readonly line: number;
  /** Línea donde está la condición (el `while (…);` o el `hasta que …`). */
  readonly condLine: number;
}

export type Block = ActionBlock | IfBlock | SwitchBlock | LoopBlock | RepeatBlock;

/** Un módulo (función, procedimiento o el programa principal). */
export interface Module {
  /** Encabezado tal como está en el código. Vacío = programa principal (sentencias sueltas). */
  readonly name: string;
  readonly body: readonly Block[];
  readonly line: number;
}

/** Algo del código que no tiene una representación estructurada en Chapín. */
export interface Warning {
  readonly line: number;
  readonly message: string;
}

export interface Program {
  readonly modules: readonly Module[];
  readonly warnings: readonly Warning[];
}

export type Language = 'c' | 'java' | 'js' | 'python' | 'pseudo';

export const LANGUAGES: readonly { readonly id: Language; readonly label: string }[] = [
  { id: 'c', label: 'C / C++' },
  { id: 'java', label: 'Java' },
  { id: 'js', label: 'JavaScript' },
  { id: 'python', label: 'Python' },
  { id: 'pseudo', label: 'Pseudocódigo' },
];

/** Líneas del código que "son" este bloque (las que lo resaltan). */
export function blockLines(b: Block): number[] {
  switch (b.kind) {
    case 'action': {
      const out: number[] = [];
      for (let l = b.line; l <= (b.endLine ?? b.line); l++) out.push(l);
      return out;
    }
    case 'if':
      return b.elseLine !== undefined ? [b.line, b.elseLine] : [b.line];
    case 'repeat':
      return b.condLine === b.line ? [b.line] : [b.line, b.condLine];
    default:
      return [b.line];
  }
}

/** Recorre todos los bloques del programa (preorden). */
export function* walk(blocks: readonly Block[]): Generator<Block> {
  for (const b of blocks) {
    yield b;
    switch (b.kind) {
      case 'if':
        yield* walk(b.then);
        yield* walk(b.otherwise);
        break;
      case 'switch':
        for (const c of b.cases) yield* walk(c.body);
        break;
      case 'loop':
      case 'repeat':
        yield* walk(b.body);
        break;
    }
  }
}

/**
 * Marca como `call` las acciones que invocan a un módulo del mismo programa
 * (por ejemplo `quickSort(A, lo, p - 1)` o `x = maximo(v, n)`).
 */
export function markCalls(program: Program): Program {
  const names = new Set<string>();
  for (const m of program.modules) {
    const name = moduleIdentifier(m.name);
    if (name) names.add(name);
  }
  if (names.size === 0) return program;
  const callRe = /([A-Za-z_À-ɏ][\wÀ-ɏ]*)\s*\(/g;
  const mark = (blocks: readonly Block[]): Block[] =>
    blocks.map((b): Block => {
      switch (b.kind) {
        case 'action': {
          for (const m of b.text.matchAll(callRe)) {
            if (names.has(m[1])) return { ...b, role: 'call' };
          }
          return b;
        }
        case 'if':
          return { ...b, then: mark(b.then), otherwise: mark(b.otherwise) };
        case 'switch':
          return { ...b, cases: b.cases.map((c) => ({ ...c, body: mark(c.body) })) };
        case 'loop':
        case 'repeat':
          return { ...b, body: mark(b.body) };
      }
    });
  return { ...program, modules: program.modules.map((m) => ({ ...m, body: mark(m.body) })) };
}

/** Nombre del módulo a partir de su encabezado: `int maximo(int v[], int n)` → `maximo`. */
export function moduleIdentifier(header: string): string | null {
  // `const suma = (a, b) =>`, `let f = function (x)`, `g = async x =>`
  const assign =
    /([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:functionb|\(|[A-Za-z_$][\w$]*\s*=>)/.exec(header);
  if (assign) return assign[1];
  const m = /([A-Za-z_À-ɏ][\wÀ-ɏ]*)\s*\(/.exec(header);
  if (m) return m[1];
  const words = header.trim().split(/\s+/);
  return words.length > 0 && words[words.length - 1] ? words[words.length - 1] : null;
}

/** Separa por `sep` fuera de paréntesis, corchetes, llaves y strings. */
export function splitTopLevel(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (depth === 0 && text.startsWith(sep, i)) {
      out.push(text.slice(start, i));
      start = i + sep.length;
      i += sep.length - 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

/** Saca UN par de paréntesis exteriores si envuelven todo el texto: `(a && b)` → `a && b`. */
export function stripOuterParens(text: string): string {
  const t = text.trim();
  if (!t.startsWith('(') || !t.endsWith(')')) return t;
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '(') depth++;
    else if (t[i] === ')') depth--;
    if (depth === 0 && i < t.length - 1) return t; // el primer paréntesis cierra antes del final
  }
  return t.slice(1, -1).trim();
}
