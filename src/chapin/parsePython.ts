/**
 * Parser de Python. Los bloques se reconocen por la sangría, como hace el propio intérprete.
 * Igual que el de llaves, sólo mira la estructura: el texto de cada sentencia queda tal cual.
 */
import {
  markCalls,
  splitTopLevel,
  stripOuterParens,
  type Block,
  type Module,
  type Program,
  type SwitchCase,
  type Warning,
} from './model';

interface Line {
  readonly indent: number;
  readonly text: string;
  readonly line: number;
  readonly endLine: number;
}

/**
 * Convierte el fuente en líneas lógicas: saca comentarios y docstrings, y une las líneas
 * físicas que siguen dentro de un paréntesis abierto o terminan en '\'.
 */
export function pythonLines(src: string): Line[] {
  const out: Line[] = [];
  const phys = src.replace(/\t/g, '    ').split(/\r?\n/);
  let buf = '';
  let startLine = 0;
  let indent = 0;
  let depth = 0;
  let triple: string | null = null; // dentro de un string con triple comilla
  for (let li = 0; li < phys.length; li++) {
    const raw = phys[li];
    let s = '';
    let k = 0;
    if (!buf && !triple) {
      indent = raw.length - raw.trimStart().length;
      startLine = li + 1;
    }
    while (k < raw.length) {
      const ch = raw[k];
      if (triple) {
        const end = raw.indexOf(triple, k);
        const piece = end < 0 ? raw.slice(k) : raw.slice(k, end + 3);
        s += piece + (end < 0 ? '\n' : '');
        if (end < 0) k = raw.length;
        else {
          k = end + 3;
          triple = null;
        }
        continue;
      }
      if (ch === '#') break;
      if ((ch === '"' || ch === "'") && raw.startsWith(ch.repeat(3), k)) {
        triple = ch.repeat(3);
        s += triple;
        k += 3;
        continue;
      }
      if (ch === '"' || ch === "'") {
        let e = k + 1;
        while (e < raw.length && raw[e] !== ch) e += raw[e] === '\\' ? 2 : 1;
        s += raw.slice(k, e + 1);
        k = e + 1;
        continue;
      }
      if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
      s += ch;
      k++;
    }
    const cont = !triple && /\\\s*$/.test(s);
    if (cont) s = s.replace(/\\\s*$/, '');
    buf += (buf ? ' ' : '') + s.trim();
    if (triple || depth > 0 || cont) continue;
    const text = buf.trim();
    buf = '';
    // Docstrings y strings sueltos no son sentencias.
    if (!text || /^[rbuf]*("""|''')[\s\S]*\1$/i.test(text)) continue;
    out.push({ indent, text: text.replace(/\s+/g, ' '), line: startLine, endLine: li + 1 });
  }
  if (buf.trim()) {
    out.push({
      indent,
      text: buf.trim().replace(/\s+/g, ' '),
      line: startLine,
      endLine: phys.length,
    });
  }
  return out;
}

/** Índice del primer ':' a profundidad 0 fuera de strings (fin del encabezado). */
function headerColon(text: string): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    else if (ch === ':' && depth === 0 && text[i + 1] !== '=') return i;
  }
  return -1;
}

const COMPOUND =
  /^(async\s+)?(if|elif|else|while|for|def|class|try|except|finally|with|match|case)\b/;

class PythonParser {
  private i = 0;
  readonly warnings: Warning[] = [];
  private readonly modules: Module[] = [];

  constructor(private readonly lines: Line[]) {}

  private warn(line: number, message: string) {
    if (!this.warnings.some((w) => w.line === line && w.message === message)) {
      this.warnings.push({ line, message });
    }
  }

  parseProgram(): Program {
    const main: Block[] = [];
    let mainLine = 0;
    while (this.i < this.lines.length) {
      const l = this.lines[this.i];
      const blocks = this.statement('top');
      if (blocks.length > 0 && mainLine === 0) mainLine = l.line;
      main.push(...blocks);
    }
    const all = [...this.modules];
    if (main.length > 0) all.push({ name: '', body: main, line: mainLine });
    all.sort((a, b) => a.line - b.line);
    this.warnings.sort((a, b) => a.line - b.line);
    return markCalls({ modules: all, warnings: this.warnings });
  }

  /** Separa `encabezado: resto` de una sentencia compuesta. */
  private split(l: Line): { head: string; rest: string } {
    const c = headerColon(l.text);
    if (c < 0) {
      this.warn(l.line, 'Falta ":" al final del encabezado.');
      return { head: l.text, rest: '' };
    }
    return { head: l.text.slice(0, c).trim(), rest: l.text.slice(c + 1).trim() };
  }

  /** Cuerpo de una sentencia compuesta: lo que está en la misma línea + las líneas más sangradas. */
  private suite(header: Line, rest: string, ctx: string): Block[] {
    const body: Block[] = rest ? this.simpleList(rest, header) : [];
    while (this.i < this.lines.length && this.lines[this.i].indent > header.indent) {
      body.push(...this.statement(ctx));
    }
    return body;
  }

  private simpleList(text: string, l: Line): Block[] {
    const out: Block[] = [];
    for (const part of splitTopLevel(text, ';')) {
      const t = part.trim();
      if (!t || t === 'pass' || t === '...') continue;
      if (/^(import|from|global|nonlocal)\b/.test(t)) continue;
      if (/^(break|continue)\b/.test(t)) {
        this.warn(
          l.line,
          `"${t}" corta la repetición por la mitad: en Chapín no tiene un bloque propio (se muestra como acción).`,
        );
      }
      out.push({ kind: 'action', text: t, line: l.line, endLine: l.endLine });
    }
    return out;
  }

  /** Una sentencia (simple o compuesta) en la posición actual. */
  private statement(ctx: string): Block[] {
    const l = this.lines[this.i++];
    const t = l.text;
    if (t.startsWith('@')) return []; // decorador
    const kw = COMPOUND.exec(t)?.[2];
    if (!kw) return this.simpleList(t, l);

    const { head, rest } = this.split(l);
    switch (kw) {
      case 'def': {
        const body = this.suite(l, rest, 'def');
        this.modules.push({ name: head, body, line: l.line });
        if (ctx === 'def')
          this.warn(l.line, 'Función definida dentro de otra: se dibuja como un módulo aparte.');
        return [];
      }
      case 'class': {
        // Los métodos se dibujan como módulos; los atributos de clase se ignoran.
        while (this.i < this.lines.length && this.lines[this.i].indent > l.indent) {
          const m = this.lines[this.i];
          if (
            /^(async\s+)?def\b/.test(m.text) ||
            m.text.startsWith('@') ||
            /^class\b/.test(m.text)
          ) {
            this.statement('class');
          } else {
            this.i++;
            this.skipDeeper(m.indent);
          }
        }
        return [];
      }
      case 'if':
        return [this.ifChain(l, head.replace(/^if\s*/, ''), rest, ctx)];
      case 'elif':
      case 'else':
        this.warn(l.line, `"${kw}" sin un "if" antes.`);
        return this.suite(l, rest, ctx);
      case 'while': {
        const body = this.suite(l, rest, ctx);
        this.loopElse(l);
        return [{ kind: 'loop', variant: 'while', header: head, body, line: l.line }];
      }
      case 'for': {
        const body = this.suite(l, rest, ctx);
        this.loopElse(l);
        return [{ kind: 'loop', variant: 'for', header: head, body, line: l.line }];
      }
      case 'match':
        return [this.match(l, head.replace(/^match\s*/, ''), ctx)];
      case 'case':
        this.warn(l.line, '"case" fuera de un "match".');
        return this.suite(l, rest, ctx);
      case 'try': {
        const body = this.suite(l, rest, ctx);
        const extra: Block[] = [];
        let omitted = false;
        while (this.i < this.lines.length && this.lines[this.i].indent === l.indent) {
          const n = this.lines[this.i];
          const m = /^(except|else|finally)\b/.exec(n.text);
          if (!m) break;
          this.i++;
          const s = this.split(n);
          const b = this.suite(n, s.rest, ctx);
          if (m[1] === 'except') omitted = true;
          else extra.push(...b);
        }
        this.warn(
          l.line,
          omitted
            ? 'try/except no existe en Chapín: se muestra el cuerpo del try y se omiten los except.'
            : 'try no existe en Chapín: se muestra su cuerpo.',
        );
        return [...body, ...extra];
      }
      case 'with': {
        this.warn(
          l.line,
          '"with" no existe en Chapín: se muestra el encabezado como acción y luego su cuerpo.',
        );
        const body = this.suite(l, rest, ctx);
        return [{ kind: 'action', text: head, line: l.line }, ...body];
      }
      default:
        return this.simpleList(t, l);
    }
  }

  private skipDeeper(indent: number) {
    while (this.i < this.lines.length && this.lines[this.i].indent > indent) this.i++;
  }

  private loopElse(l: Line) {
    const n = this.lines[this.i];
    if (n && n.indent === l.indent && /^else\s*:/.test(n.text)) {
      this.warn(n.line, 'El "else" de un bucle no existe en Chapín: se omite.');
      this.i++;
      this.skipDeeper(n.indent);
    }
  }

  private ifChain(l: Line, cond: string, rest: string, ctx: string): Block {
    const then = this.suite(l, rest, ctx);
    let otherwise: Block[] = [];
    let elseLine: number | undefined;
    const n = this.lines[this.i];
    if (n && n.indent === l.indent) {
      if (/^elif\b/.test(n.text)) {
        this.i++;
        const s = this.split(n);
        elseLine = n.line;
        otherwise = [this.ifChain(n, s.head.replace(/^elif\s*/, ''), s.rest, ctx)];
      } else if (/^else\s*:/.test(n.text)) {
        this.i++;
        elseLine = n.line;
        otherwise = this.suite(n, this.split(n).rest, ctx);
      }
    }
    return { kind: 'if', cond: stripOuterParens(cond), then, otherwise, line: l.line, elseLine };
  }

  private match(l: Line, subject: string, ctx: string): Block {
    const cases: SwitchCase[] = [];
    while (this.i < this.lines.length && this.lines[this.i].indent > l.indent) {
      const c = this.lines[this.i++];
      if (!/^case\b/.test(c.text)) {
        this.warn(c.line, 'Dentro de un "match" sólo puede haber "case".');
        this.skipDeeper(c.indent);
        continue;
      }
      const s = this.split(c);
      const label = s.head.replace(/^case\s*/, '');
      const body = this.suite(c, s.rest, ctx);
      cases.push({ label, body, line: c.line, isDefault: label === '_' });
    }
    return { kind: 'switch', expr: stripOuterParens(subject), cases, line: l.line };
  }
}

export function parsePython(src: string): Program {
  return new PythonParser(pythonLines(src)).parseProgram();
}
