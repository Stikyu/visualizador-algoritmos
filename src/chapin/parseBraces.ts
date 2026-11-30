/**
 * Parser de lenguajes "con llaves": C, C++, Java y JavaScript.
 *
 * No es un compilador: sólo reconoce la ESTRUCTURA de control (funciones, bloques, if/else,
 * while, do-while, for, switch, return…). Las expresiones se tratan como texto opaco y se
 * muestran tal cual las escribió la persona (con los espacios normalizados).
 */
import {
  markCalls,
  stripOuterParens,
  type ActionBlock,
  type Block,
  type Language,
  type Module,
  type Program,
  type SwitchCase,
  type Warning,
} from './model';

interface Token {
  readonly v: string;
  readonly start: number;
  readonly end: number;
  readonly line: number;
  /** Última línea del token (un string o template puede ocupar varias). */
  readonly endLine: number;
  /** Hay un salto de línea entre el token anterior y éste. */
  readonly nl: boolean;
}

const PUNCT = [
  '>>>=', '<<=', '>>=', '>>>', '...', '===', '!==', '**=', '&&=', '||=', '??=',
  '->', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=',
  '%=', '&=', '|=', '^=', '::', '=>', '??', '?.', '**',
]; // prettier-ignore

const IDENT_START = /[A-Za-z_$À-ɏ]/;
const IDENT_PART = /[\w$À-ɏ]/;

export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  let line = 1;
  let nl = true;
  let lineStart = true; // sólo espacios desde el último salto: un '#' acá es del preprocesador
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === '\n') {
      line++;
      i++;
      nl = true;
      lineStart = true;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') {
      i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') {
          line++;
          nl = true;
        }
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === '#' && lineStart) {
      // #include, #define…: se ignoran (respetando la continuación con '\').
      while (i < n && src[i] !== '\n') {
        if (src[i] === '\\' && src[i + 1] === '\n') {
          i++;
          line++;
        }
        i++;
      }
      continue;
    }
    lineStart = false;
    const start = i;
    const startLine = line;
    if (ch === '"' || ch === "'" || ch === '`') {
      i++;
      while (i < n && src[i] !== ch) {
        if (src[i] === '\\') i++;
        else if (src[i] === '\n') {
          line++;
          if (ch !== '`') break; // string sin cerrar: se corta en el fin de línea
        }
        i++;
      }
      i++;
    } else if (IDENT_START.test(ch)) {
      while (i < n && IDENT_PART.test(src[i])) i++;
    } else if (/\d/.test(ch) || (ch === '.' && /\d/.test(src[i + 1] ?? ''))) {
      while (i < n && /[\w.]/.test(src[i])) {
        // exponente con signo: 1e-5
        if ((src[i] === 'e' || src[i] === 'E') && /[+-]/.test(src[i + 1] ?? '')) i++;
        i++;
      }
    } else {
      const p = PUNCT.find((op) => src.startsWith(op, i));
      i += p ? p.length : 1;
    }
    i = Math.min(i, n);
    out.push({ v: src.slice(start, i), start, end: i, line: startLine, endLine: line, nl });
    nl = false;
  }
  return out;
}

const CONTROL = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'try', 'catch', 'finally',
  'return', 'break', 'continue', 'goto', 'throw', 'new', 'delete', 'sizeof', 'typeof',
]); // prettier-ignore
const TYPE_DECL = new Set(['class', 'struct', 'interface', 'enum', 'namespace', 'union']);
const MODIFIERS = new Set([
  'public', 'private', 'protected', 'static', 'final', 'abstract', 'export', 'default',
  'typedef', 'sealed', 'inline', 'virtual', 'async', 'declare',
]); // prettier-ignore
const SKIP_DIRECTIVES = new Set(['using', 'import', 'package']);

// ASI (sólo JavaScript): después de estos tokens la sentencia sigue en la línea siguiente…
const CONT_AFTER = new Set([
  '=', '+', '-', '*', '/', '%', '**', '&&', '||', '??', '?', ':', ',', '.', '?.', '(', '[',
  '{', '=>', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=', '**=', '&&=',
  '||=', '??=', '<', '>', '<=', '>=', '==', '===', '!=', '!==', '&', '|', '^', '<<', '>>',
  '>>>', '!', '~', 'new', 'typeof', 'in', 'of', 'instanceof',
]); // prettier-ignore
// …y si la línea siguiente empieza con estos, también.
const CONT_BEFORE = new Set([
  '.', '?.', ')', ']', '&&', '||', '??', '?', ':', ',', '=', '=>', '*', '/', '%', '**', '<',
  '>', '<=', '>=', '==', '===', '!=', '!==', '&', '|', '^', '<<', '>>', 'in', 'of',
  'instanceof', '+=', '-=', '*=', '/=',
]); // prettier-ignore

const OPEN = new Set(['(', '[', '{']);
const CLOSE = new Set([')', ']', '}']);

class BraceParser {
  private pos = 0;
  readonly warnings: Warning[] = [];
  private readonly extra: Module[] = [];
  /** `break`/`continue` todavía no justificados (los de fin de `case` se sacan de acá). */
  private readonly jumps = new Map<ActionBlock, string>();

  constructor(
    private readonly toks: Token[],
    private readonly lang: Language,
  ) {}

  // ---------- utilidades ----------
  private peek(o = 0): Token | undefined {
    return this.toks[this.pos + o];
  }
  private at(v: string, o = 0): boolean {
    return this.toks[this.pos + o]?.v === v;
  }
  private eof(): boolean {
    return this.pos >= this.toks.length;
  }
  private next(): Token {
    return this.toks[this.pos++];
  }
  private warn(line: number, message: string) {
    if (!this.warnings.some((w) => w.line === line && w.message === message)) {
      this.warnings.push({ line, message });
    }
  }

  /** Texto de los tokens [a, b) tal como está en el fuente, con los espacios normalizados. */
  private text(a: number, b: number): string {
    let s = '';
    for (let k = a; k < b; k++) {
      const t = this.toks[k];
      if (k > a && t.start > this.toks[k - 1].end) s += ' ';
      s += t.v.replace(/\s*\n\s*/g, ' ');
    }
    return s;
  }

  /** Índice del cierre que corresponde al token de apertura en `i` (o el final). */
  private matching(i: number): number {
    let depth = 0;
    for (let k = i; k < this.toks.length; k++) {
      const v = this.toks[k].v;
      if (OPEN.has(v)) depth++;
      else if (CLOSE.has(v) && --depth === 0) return k;
    }
    return this.toks.length;
  }

  /** `( … )` → texto interior. Avanza más allá del paréntesis de cierre. */
  private parenGroup(owner: Token): { inner: string; full: string } {
    if (!this.at('(')) {
      this.warn(owner.line, `Se esperaba "(" después de "${owner.v}".`);
      return { inner: '', full: '' };
    }
    const open = this.pos;
    const close = this.matching(open);
    if (close >= this.toks.length) this.warn(owner.line, 'Falta cerrar un paréntesis.');
    const inner = this.text(open + 1, Math.min(close, this.toks.length));
    const full = this.text(open, Math.min(close + 1, this.toks.length));
    this.pos = Math.min(close + 1, this.toks.length);
    return { inner, full };
  }

  // ---------- programa ----------
  parseProgram(): Program {
    const main: Block[] = [];
    let mainLine = 0;
    const modules: Module[] = [];
    while (!this.eof()) {
      const before = this.pos;
      const t = this.peek()!;
      if (t.v === '}' || t.v === ')' || t.v === ']') {
        this.warn(t.line, `"${t.v}" de más.`);
        this.next();
        continue;
      }
      if (SKIP_DIRECTIVES.has(t.v) && this.isDirective()) {
        this.skipTo(';');
        continue;
      }
      if (this.isTypeDecl()) {
        modules.push(...this.parseTypeDecl());
        continue;
      }
      const fn = this.tryFunction(true);
      if (fn) {
        modules.push(fn);
        continue;
      }
      const blocks = this.parseStatement();
      if (blocks.length > 0 && mainLine === 0) mainLine = t.line;
      main.push(...blocks);
      if (this.pos === before) this.next(); // seguro contra bucles infinitos
    }
    for (const [jump, kw] of this.jumps) {
      this.warn(
        jump.line,
        `"${kw}" corta la repetición por la mitad: en Chapín no tiene un bloque propio (se muestra como acción).`,
      );
    }
    const all = [...modules, ...this.extra];
    if (main.length > 0) {
      const global = this.lang === 'c' || this.lang === 'java';
      all.push({
        name: global && all.length > 0 ? 'Declaraciones globales' : '',
        body: main,
        line: mainLine,
      });
    }
    all.sort((a, b) => a.line - b.line);
    this.warnings.sort((a, b) => a.line - b.line);
    return markCalls({ modules: all, warnings: this.warnings });
  }

  /** `using namespace std;`, `import java.util.*;`, `import x from 'y';`, `package a.b;` */
  private isDirective(): boolean {
    const t = this.peek()!;
    if (t.v === 'import' && this.lang === 'js' && this.at('(', 1)) return false; // import() dinámico
    return true;
  }

  private skipTo(v: string) {
    let depth = 0;
    while (!this.eof()) {
      const t = this.next();
      if (OPEN.has(t.v)) depth++;
      else if (CLOSE.has(t.v)) depth--;
      else if (depth <= 0 && t.v === v) return;
      if (depth < 0) return;
    }
  }

  // ---------- clases, structs, enums ----------
  /** ¿Empieza acá un `class X {`, `struct X {`, `enum X {`, `namespace X {`? */
  private isTypeDecl(): boolean {
    let k = this.pos;
    while (
      k < this.toks.length &&
      (MODIFIERS.has(this.toks[k].v) || this.toks[k].v.startsWith('@'))
    ) {
      if (this.toks[k].v === '@') k++; // anotación de Java: @Override
      k++;
    }
    if (!TYPE_DECL.has(this.toks[k]?.v ?? '')) return false;
    // Hasta la '{' no tiene que haber '(' ni '=' (si no, es una variable de tipo struct).
    for (let j = k + 1; j < this.toks.length; j++) {
      const v = this.toks[j].v;
      if (v === '{') return true;
      if (v === '(' || v === '=' || v === ';') return false;
    }
    return false;
  }

  private parseTypeDecl(): Module[] {
    let kind = '';
    while (!this.eof() && !this.at('{')) {
      const v = this.next().v;
      if (TYPE_DECL.has(v) && !kind) kind = v;
    }
    const open = this.pos;
    const close = this.matching(open);
    let modules: Module[] = [];
    if (kind === 'enum') {
      this.pos = Math.min(close + 1, this.toks.length);
    } else if (kind === 'namespace') {
      this.next();
      while (!this.eof() && !this.at('}')) {
        if (this.isTypeDecl()) modules.push(...this.parseTypeDecl());
        else {
          const fn = this.tryFunction(true);
          if (fn) modules.push(fn);
          else this.skipMember();
        }
      }
      if (this.at('}')) this.next();
    } else {
      this.next();
      modules = this.parseClassBody();
      if (this.at('}')) this.next();
    }
    // `};` o `} variable;` (C/C++)
    if (this.at(';')) this.next();
    else if (this.peek()?.v.match(IDENT_START) && this.at(';', 1)) this.pos += 2;
    return modules;
  }

  private parseClassBody(): Module[] {
    const modules: Module[] = [];
    while (!this.eof() && !this.at('}')) {
      const before = this.pos;
      const t = this.peek()!;
      if ((t.v === 'public' || t.v === 'private' || t.v === 'protected') && this.at(':', 1)) {
        this.pos += 2;
        continue;
      }
      if (this.isTypeDecl()) {
        modules.push(...this.parseTypeDecl());
        continue;
      }
      const fn = this.tryFunction(true);
      if (fn) modules.push(fn);
      else this.skipMember();
      if (this.pos === before) this.next();
    }
    return modules;
  }

  /** Saltea un atributo (`int x = 3;`, `private List<X> l = new ArrayList<>();`). */
  private skipMember() {
    let depth = 0;
    while (!this.eof()) {
      const t = this.peek()!;
      if (depth === 0 && t.v === '}') return;
      this.next();
      if (OPEN.has(t.v)) depth++;
      else if (CLOSE.has(t.v)) {
        depth--;
        // bloque `static { … }` de Java: termina en su '}'
        if (depth === 0 && t.v === '}' && !this.at(';')) return;
      } else if (depth === 0 && t.v === ';') return;
    }
  }

  // ---------- funciones ----------
  /**
   * Si en la posición actual hay una definición de función, la parsea y la devuelve.
   * Reconoce `tipo nombre(params) {`, `function nombre(params) {`, métodos y
   * `const f = (params) => {` / `const f = function (params) {`.
   */
  private tryFunction(topLevel: boolean): Module | null {
    const start = this.pos;
    const first = this.toks[start];
    if (!first || CONTROL.has(first.v)) return null;
    if (
      !topLevel &&
      first.v !== 'function' &&
      !(this.lang === 'js' && /^(const|let|var|async)$/.test(first.v))
    ) {
      return null;
    }
    // Buscar la '{' que abre el cuerpo, sin cruzar ';' ni '}' a profundidad 0.
    let depth = 0;
    let j = start;
    for (; j < this.toks.length; j++) {
      const v = this.toks[j].v;
      if (depth === 0 && (v === '{' || v === ';' || v === '}')) break;
      if (v === '(' || v === '[') depth++;
      else if (v === ')' || v === ']') depth--;
      if (depth < 0) return null;
    }
    if (this.toks[j]?.v !== '{' || j === start) return null;
    const head = this.toks.slice(start, j).map((t) => t.v);
    const firstParen = head.indexOf('(');
    const hasArrow = head[head.length - 1] === '=>';
    const isFunctionKw = head.includes('function');
    if (firstParen < 0 && !hasArrow) return null;
    const eq = head.indexOf('=');
    if (eq >= 0 && eq < (firstParen < 0 ? head.length : firstParen) && !hasArrow && !isFunctionKw) {
      return null; // `int v[] = {1, 2, 3};`
    }
    if (!hasArrow && !isFunctionKw) {
      // `nombre(` con nombre identificador; después del último ')' sólo calificadores
      const nameTok = head[firstParen - 1];
      if (!nameTok || !IDENT_START.test(nameTok) || CONTROL.has(nameTok)) return null;
      if (firstParen === 0) return null;
      const lastClose = head.lastIndexOf(')');
      if (lastClose < 0) return null;
      const tail = head.slice(lastClose + 1);
      const okTail = tail.every(
        (v) => IDENT_START.test(v) || /^(::|,|<|>|&|\*|->|\.|:|\(|\)|\d+)$/.test(v),
      );
      if (!okTail) return null;
      // Una sola palabra antes del '(' sin tipo: en C/Java es una llamada con bloque (macro), no una función.
      // Excepción: métodos JS dentro de clases (`sumar(a, b) {`), que sí se aceptan.
      if (firstParen === 1 && this.lang !== 'js') return null;
    }
    const headerLine = first.line;
    // Las anotaciones de Java (`@Override`) no son parte del nombre.
    const name = this.text(start, j)
      .replace(/^(@\s*[\w.]+(\s*\([^)]*\))?\s*)+/, '')
      .replace(/\s*=>$/, ' =>');
    this.pos = j + 1;
    const body = this.parseUntilClose();
    return { name, body, line: headerLine };
  }

  /** Sentencias hasta la '}' que cierra el bloque actual (la consume). */
  private parseUntilClose(): Block[] {
    const body: Block[] = [];
    const openLine = this.toks[this.pos - 1]?.line ?? 1;
    while (!this.eof() && !this.at('}')) {
      const before = this.pos;
      body.push(...this.parseStatement());
      if (this.pos === before) this.next();
    }
    if (this.at('}')) this.next();
    else this.warn(openLine, 'Falta cerrar una llave "{".');
    return body;
  }

  // ---------- sentencias ----------
  private parseStatement(): Block[] {
    const t = this.peek();
    if (!t) return [];
    switch (t.v) {
      case '{':
        this.next();
        return this.parseUntilClose();
      case ';':
        this.next();
        return [];
      case 'if':
        return [this.parseIf()];
      case 'while': {
        this.next();
        const g = this.parenGroup(t);
        const body = this.parseStatement();
        return [{ kind: 'loop', variant: 'while', header: `while ${g.full}`, body, line: t.line }];
      }
      case 'for': {
        this.next();
        let kw = 'for';
        if (this.at('await')) {
          this.next();
          kw = 'for await';
        }
        const g = this.parenGroup(t);
        const body = this.parseStatement();
        return [{ kind: 'loop', variant: 'for', header: `${kw} ${g.full}`, body, line: t.line }];
      }
      case 'do': {
        this.next();
        const body = this.parseStatement();
        const w = this.peek();
        if (w?.v !== 'while') {
          this.warn(t.line, 'Al "do" le falta su "while (condición);" final.');
          return [{ kind: 'repeat', footer: '', body, line: t.line, condLine: t.line }];
        }
        this.next();
        const g = this.parenGroup(w);
        if (this.at(';')) this.next();
        return [
          { kind: 'repeat', footer: `while ${g.full}`, body, line: t.line, condLine: w.line },
        ];
      }
      case 'switch':
        return [this.parseSwitch()];
      case 'try': {
        this.next();
        const body = this.parseStatement();
        let omitted = false;
        while (this.at('catch')) {
          omitted = true;
          const c = this.next();
          if (this.at('(')) this.parenGroup(c);
          this.parseStatement();
        }
        let fin: Block[] = [];
        if (this.at('finally')) {
          this.next();
          fin = this.parseStatement();
        }
        this.warn(
          t.line,
          omitted
            ? 'try/catch no existe en Chapín: se muestra el cuerpo del try y se omiten los catch.'
            : 'try no existe en Chapín: se muestra su cuerpo.',
        );
        return [...body, ...fin];
      }
      case 'else':
        this.warn(t.line, '"else" sin un "if" antes.');
        this.next();
        return this.parseStatement();
      case 'case':
      case 'default':
        if (this.at(':', 1) || t.v === 'case') {
          this.warn(t.line, `"${t.v}" fuera de un switch.`);
          this.skipTo(':');
          return [];
        }
        break;
      case 'goto':
        this.warn(
          t.line,
          '"goto" no tiene representación en Chapín (la programación estructurada no lo usa).',
        );
        break;
      case 'function':
        if (this.lang === 'js') {
          const fn = this.tryFunction(false);
          if (fn) {
            this.extra.push(fn);
            return [];
          }
        }
        break;
    }
    // Etiqueta `nombre:` (no `nombre::`).
    if (IDENT_START.test(t.v) && this.at(':', 1) && !CONTROL.has(t.v) && this.lang !== 'js') {
      this.warn(t.line, `La etiqueta "${t.v}:" no tiene representación en Chapín.`);
      this.pos += 2;
      return this.parseStatement();
    }
    if (this.lang === 'js' && /^(const|let|var|async)$/.test(t.v)) {
      const fn = this.tryFunction(false);
      if (fn) {
        this.extra.push(fn);
        return [];
      }
    }
    const a = this.simple();
    if (!a) return [];
    if (t.v === 'break' || t.v === 'continue') this.jumps.set(a, t.v);
    return [a];
  }

  private parseIf(): Block {
    const t = this.next();
    const g = this.parenGroup(t);
    const then = this.parseStatement();
    let otherwise: Block[] = [];
    let elseLine: number | undefined;
    if (this.at('else')) {
      elseLine = this.next().line;
      otherwise = this.parseStatement();
    }
    return { kind: 'if', cond: stripOuterParens(g.inner), then, otherwise, line: t.line, elseLine };
  }

  private parseSwitch(): Block {
    const t = this.next();
    const g = this.parenGroup(t);
    const cases: {
      labels: string[];
      body: Block[];
      line: number;
      isDefault: boolean;
      arrow: boolean;
    }[] = [];
    if (!this.at('{')) {
      this.warn(t.line, 'Al switch le falta el bloque "{ … }".');
      return { kind: 'switch', expr: stripOuterParens(g.inner), cases: [], line: t.line };
    }
    this.next();
    while (!this.eof() && !this.at('}')) {
      const before = this.pos;
      const c = this.peek()!;
      if (c.v === 'case' || (c.v === 'default' && (this.at(':', 1) || this.at('->', 1)))) {
        this.next();
        let label = c.v;
        let arrow = false;
        if (c.v === 'case') {
          const a = this.pos;
          let depth = 0;
          while (!this.eof()) {
            const v = this.peek()!.v;
            if (depth === 0 && (v === ':' || v === '->')) break;
            if (OPEN.has(v)) depth++;
            else if (CLOSE.has(v)) depth--;
            if (depth < 0) break;
            this.next();
          }
          label = this.text(a, this.pos);
        }
        if (this.at('->')) arrow = true;
        if (this.at(':') || this.at('->')) this.next();
        const prev = cases[cases.length - 1];
        if (prev && prev.body.length === 0 && !prev.arrow) {
          prev.labels.push(label);
          prev.isDefault ||= c.v === 'default';
        } else {
          cases.push({
            labels: [label],
            body: [],
            line: c.line,
            isDefault: c.v === 'default',
            arrow,
          });
        }
        if (arrow) cases[cases.length - 1].body.push(...this.parseStatement());
        continue;
      }
      const stmts = this.parseStatement();
      if (cases.length === 0) {
        if (stmts.length > 0)
          this.warn(c.line, 'Sentencia dentro del switch antes del primer "case".');
      } else cases[cases.length - 1].body.push(...stmts);
      if (this.pos === before) this.next();
    }
    if (this.at('}')) this.next();

    const out: SwitchCase[] = cases.map((c, idx) => {
      const body = c.body.slice();
      const last = body[body.length - 1];
      if (last?.kind === 'action' && this.jumps.get(last) === 'break') {
        this.jumps.delete(last);
        body.pop();
      } else if (!c.arrow && idx < cases.length - 1 && !endsWithJump(body)) {
        this.warn(
          c.line,
          `El caso "${c.labels.join(', ')}" no termina en break: en C sigue de largo al caso siguiente, pero en Chapín cada caso es independiente.`,
        );
      }
      return { label: c.labels.join(', '), body, line: c.line, isDefault: c.isDefault };
    });
    return { kind: 'switch', expr: stripOuterParens(g.inner), cases: out, line: t.line };
  }

  /** Sentencia simple: tokens hasta ';' a profundidad 0 (o fin de línea con ASI en JS). */
  private simple(): ActionBlock | null {
    const a = this.pos;
    let depth = 0;
    let end = a;
    let terminated = false;
    while (!this.eof()) {
      const t = this.peek()!;
      if (depth === 0) {
        if (t.v === ';') {
          end = this.pos;
          this.next();
          terminated = true;
          break;
        }
        if (t.v === '}' || t.v === ')' || t.v === ']') {
          end = this.pos;
          break;
        }
        if (this.lang === 'js' && t.nl && this.pos > a) {
          const prev = this.toks[this.pos - 1].v;
          if (!CONT_AFTER.has(prev) && !CONT_BEFORE.has(t.v)) {
            end = this.pos;
            terminated = true;
            break;
          }
        }
      }
      if (OPEN.has(t.v)) depth++;
      else if (CLOSE.has(t.v)) depth--;
      this.next();
      end = this.pos;
    }
    if (end === a) return null;
    const first = this.toks[a];
    const last = this.toks[end - 1];
    if (!terminated && this.lang !== 'js') {
      this.warn(last.endLine, 'Falta ";" al final de la sentencia.');
    }
    const text = this.text(a, end);
    const slice = this.toks.slice(a, end).map((t) => t.v);
    if ((slice.includes('=>') || slice.includes('function')) && slice.includes('{')) {
      this.warn(
        first.line,
        'Función anónima (lambda) con cuerpo: se muestra como una sola acción.',
      );
    }
    return { kind: 'action', text, line: first.line, endLine: last.endLine };
  }
}

function endsWithJump(body: readonly Block[]): boolean {
  const last = body[body.length - 1];
  return (
    last?.kind === 'action' &&
    /^(return|throw|continue|break|exit\s*\(|System\.exit)/.test(last.text)
  );
}

export function parseBraces(src: string, lang: Language): Program {
  const toks = tokenize(src);
  return new BraceParser(toks, lang).parseProgram();
}
