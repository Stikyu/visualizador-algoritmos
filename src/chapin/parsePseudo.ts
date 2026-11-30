/**
 * Parser de pseudocódigo en español.
 *
 * Acepta dos estilos:
 *  - Por sangría (como el pseudocódigo de la app): el cuerpo de un `si`, `mientras`, etc. son
 *    las líneas más sangradas que siguen. El cuerpo también puede ir en la misma línea,
 *    después de ':' (`si lo ≥ hi: retornar`, `mientras x ≠ nulo: si …: …`).
 *  - Con marcadores de cierre al estilo PSeInt (`FinSi`, `FinMientras`, `FinPara`…): si el texto
 *    tiene alguno, la sangría se ignora y los bloques terminan en su marcador.
 *
 * Palabras reconocidas (sin importar mayúsculas ni tildes): si / entonces / si no / sino,
 * mientras, para, para cada, repetir … hasta (que), repetir N veces, hacer … mientras,
 * según / caso / de otro modo, y encabezados de módulo (`Funcion`, `Algoritmo`, `nombre(params):`…).
 */
import {
  markCalls,
  splitTopLevel,
  type Block,
  type Module,
  type Program,
  type SwitchCase,
  type Warning,
} from './model';

interface Line {
  readonly indent: number;
  /** Texto original (sin comentarios). */
  readonly text: string;
  /** Texto normalizado para reconocer palabras clave: minúsculas y sin tildes. */
  readonly k: string;
  readonly line: number;
}

export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const MODULE_KW =
  /^(funcion|procedimiento|subproceso|subalgoritmo|algoritmo|proceso|programa|accion|modulo)\b/;
/** `nombre(params):` con el cuerpo opcionalmente en la misma línea. */
const MODULE_CALL_STYLE = /^([\p{L}_][\p{L}\p{N}_]*\s*\([^()]*\))\s*:(.*)$/u;
const END_NAMED =
  /^fin\s*_?\s*(si|mientras|para|segun|funcion|procedimiento|subproceso|subalgoritmo|algoritmo|proceso|programa|accion|modulo|repetir|hacer)\s*[.;:]?$/;
const END =
  /^(fin\s*_?\s*(si|mientras|para|segun|funcion|procedimiento|subproceso|subalgoritmo|algoritmo|proceso|programa|accion|modulo|repetir|hacer)?|inicio|comienzo)\s*[.;:]?$/;
const ELSE_IF = /^(si\s*no|sino|de lo contrario)\s*[,:]?\s*si\b/;
const ELSE = /^(sino\b|si\s*no\s*([,:]|$|entonces\b)|de lo contrario\b|en otro caso\b)/;
const IF = /^si\b/;
const WHILE = /^mientras\b/;
const FOR = /^para\b/;
const REPEAT_ALONE = /^repetir\s*:?$/;
const REPEAT_TIMES = /^repetir\b/;
const UNTIL = /^hasta(\s+que)?\b/;
const DO = /^hacer\s*:?$/;
const SWITCH = /^segun\b/;
const CASE = /^caso\b/;
const DEFAULT = /^(de otro modo|otro caso|en otro caso|otro|sino|si no|default)\s*:?/;
/** Etiqueta de caso al estilo PSeInt: `1:`, `1, 2:`, `"a":`. */
const PSEINT_LABEL = /^[\p{L}\p{N}_"'.-]+(\s*,\s*[\p{L}\p{N}_"'.-]+)*\s*:/u;
/** Palabras que abren una estructura (y por lo tanto se "comen" el resto de la línea). */
const COMPOUND = /^(si|mientras|para|repetir|segun)\b/;

/** Comentarios: ▹ ▷ y // (fuera de strings). */
function stripComment(s: string): string {
  let quote = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') quote = !quote;
    else if (!quote && (ch === '▹' || ch === '▷' || (ch === '/' && s[i + 1] === '/'))) {
      return s.slice(0, i);
    }
  }
  return s;
}

const mkLine = (text: string, line: number, indent = 0): Line => ({
  indent,
  text,
  k: norm(text),
  line,
});

export function pseudoLines(src: string): Line[] {
  const out: Line[] = [];
  src
    .replace(/\t/g, '    ')
    .split(/\r?\n/)
    .forEach((raw, idx) => {
      const s = stripComment(raw).trimEnd();
      if (!s.trim()) return;
      out.push(mkLine(s.trim(), idx + 1, s.length - s.trimStart().length));
    });
  // Si todo está sangrado (por ejemplo, copiado de adentro de algo), se normaliza.
  const min = Math.min(...out.map((l) => l.indent));
  return out.map((l) => ({ ...l, indent: l.indent - min }));
}

/** Separa `encabezado: resto` en el primer ':' a profundidad 0. Sin ':', resto = ''. */
function splitColon(text: string): [string, string] {
  const parts = splitTopLevel(text, ':');
  if (parts.length < 2) return [text.trim(), ''];
  return [parts[0].trim(), parts.slice(1).join(':').trim()];
}

/** Quita una palabra clave inicial del texto ORIGINAL usando su largo en el normalizado. */
function after(l: Line, re: RegExp): string {
  const m = re.exec(l.k);
  return m ? l.text.slice(m[0].length).trim() : l.text;
}

class PseudoParser {
  private i = 0;
  readonly warnings: Warning[] = [];

  constructor(
    private readonly lines: Line[],
    private readonly explicit = lines.some((l) => END_NAMED.test(l.k)) ||
      (lines.some((l) => MODULE_KW.test(l.k)) &&
        lines.some((l) => /^fin\b/.test(l.k) && END.test(l.k))),
  ) {}

  private warn(line: number, message: string) {
    if (!this.warnings.some((w) => w.line === line && w.message === message)) {
      this.warnings.push({ line, message });
    }
  }

  private get cur(): Line | undefined {
    return this.lines[this.i];
  }

  private moduleHeader(l: Line): { name: string; inline: string } | null {
    if (MODULE_KW.test(l.k)) return { name: l.text.replace(/\s*:$/, ''), inline: '' };
    if (l.indent > 0) return null;
    const m = MODULE_CALL_STYLE.exec(l.text);
    return m ? { name: m[1], inline: m[2].trim() } : null;
  }

  parseProgram(): Program {
    const modules: Module[] = [];
    const main: Block[] = [];
    let mainLine = 0;
    while (this.cur) {
      const l = this.cur;
      const h = this.moduleHeader(l);
      if (h) {
        this.i++;
        const body = this.inline(h.inline, l.line);
        const next = this.cur;
        if (!this.explicit && next && next.indent <= l.indent) {
          // Cuerpo sin sangría (`push(valor):` y abajo las sentencias al mismo nivel):
          // llega hasta el próximo encabezado de módulo.
          while (this.cur && !this.moduleHeader(this.cur)) body.push(...this.statement());
        } else {
          body.push(...this.block(l, (n) => this.moduleHeader(n) !== null && n.indent <= l.indent));
          this.closeWith(l, /^fin/);
        }
        modules.push({ name: h.name, body, line: l.line });
        continue;
      }
      if (this.explicit && END.test(l.k)) {
        this.i++;
        continue;
      }
      const b = this.statement();
      if (b.length > 0 && mainLine === 0) mainLine = l.line;
      main.push(...b);
    }
    if (main.length > 0) modules.push({ name: '', body: main, line: mainLine });
    modules.sort((a, b) => a.line - b.line);
    this.warnings.sort((a, b) => a.line - b.line);
    return markCalls({ modules, warnings: this.warnings });
  }

  /**
   * Cuerpo de un bloque cuyo encabezado es `header`.
   * - Por sangría: las líneas más sangradas que el encabezado.
   * - Con marcadores: hasta un `fin…` o hasta lo que diga `stop` (un `si no`, un `hasta que`…).
   */
  private block(header: Line, stop: (l: Line) => boolean = () => false): Block[] {
    const body: Block[] = [];
    while (this.cur) {
      const l = this.cur;
      if (this.explicit ? END.test(l.k) || stop(l) : l.indent <= header.indent || stop(l)) break;
      body.push(...this.statement());
    }
    return body;
  }

  /** En modo con marcadores, consume el `fin…` que cierra el bloque. */
  private closeWith(header: Line, re: RegExp) {
    const c = this.cur;
    if (!this.explicit) {
      // En modo sangría se toleran marcadores igual: si hay uno al mismo nivel, se consume.
      if (c && c.indent === header.indent && END_NAMED.test(c.k) && re.test(c.k)) this.i++;
      return;
    }
    if (c && END.test(c.k)) this.i++;
    else
      this.warn(header.line, `Falta el "fin" del bloque que empieza en la línea ${header.line}.`);
  }

  /**
   * Sentencias escritas en una sola línea, separadas por ';'. Si una de ellas abre una
   * estructura (`si …: …`), el resto de la línea pertenece a esa estructura.
   */
  private inline(text: string, line: number): Block[] {
    const out: Block[] = [];
    const parts = splitTopLevel(text, ';');
    for (let p = 0; p < parts.length; p++) {
      const t = parts[p].trim();
      if (!t) continue;
      if (COMPOUND.test(norm(t))) {
        const sub = new PseudoParser([mkLine(parts.slice(p).join(';').trim(), line)], false);
        while (sub.cur) out.push(...sub.statement());
        for (const w of sub.warnings) this.warn(w.line, w.message);
        break;
      }
      out.push({ kind: 'action', text: t, line });
    }
    return out;
  }

  private statement(): Block[] {
    const l = this.lines[this.i++];
    const k = l.k;

    if (ELSE_IF.test(k) || ELSE.test(k)) {
      this.warn(l.line, '"si no" sin un "si" antes.');
      return this.block(l);
    }
    if (IF.test(k)) return [this.parseIf(l, after(l, IF))];
    if (WHILE.test(k) || FOR.test(k) || (REPEAT_TIMES.test(k) && !REPEAT_ALONE.test(k))) {
      const [header, rest] = splitColon(l.text);
      const body = [...this.inline(rest, l.line), ...this.block(l)];
      this.closeWith(l, /mientras|para|repetir/);
      const variant = WHILE.test(k) ? 'while' : 'for';
      return [
        { kind: 'loop', variant, header: header.replace(/\s+hacer$/i, ''), body, line: l.line },
      ];
    }
    if (REPEAT_ALONE.test(k)) {
      return [this.parseRepeat(l, (n) => UNTIL.test(n.k) || /^mientras\s+que\b/.test(n.k))];
    }
    if (DO.test(k)) {
      return [
        this.parseRepeat(
          l,
          (n) => /^mientras\s+que\b/.test(n.k) || (WHILE.test(n.k) && n.indent === l.indent),
        ),
      ];
    }
    if (SWITCH.test(k)) return [this.parseSwitch(l)];
    if (UNTIL.test(k)) {
      this.warn(l.line, '"hasta" sin un "repetir" antes.');
      return [];
    }
    if (!this.explicit && END.test(k)) return []; // "fin" suelto
    return this.inline(l.text, l.line);
  }

  private parseIf(l: Line, rest: string): Block {
    // si <cond> entonces <acción>   |   si <cond>: <acción>   |   si <cond>
    let cond: string;
    let inlineText: string;
    const ent = /\s+entonces\b\s*:?/.exec(norm(rest));
    if (ent) {
      cond = rest.slice(0, ent.index);
      inlineText = rest.slice(ent.index + ent[0].length);
    } else {
      [cond, inlineText] = splitColon(rest);
    }
    cond = cond.trim();

    // `si x: a;  si no: b` en una misma línea.
    const parts = splitTopLevel(inlineText, ';');
    const elseAt = parts.findIndex(
      (p) => ELSE.test(norm(p.trim())) || ELSE_IF.test(norm(p.trim())),
    );
    if (elseAt >= 0) {
      const then = this.inline(parts.slice(0, elseAt).join(';'), l.line);
      const elsePart = parts.slice(elseAt).join(';').trim();
      const ek = norm(elsePart);
      let otherwise: Block[];
      if (ELSE_IF.test(ek)) {
        const m = ELSE_IF.exec(ek)!;
        otherwise = [
          this.parseIf(mkLine(elsePart, l.line, l.indent), elsePart.slice(m[0].length).trim()),
        ];
      } else {
        const m = ELSE.exec(ek)!;
        otherwise = this.inline(elsePart.slice(m[0].length).replace(/^[\s,:]+/, ''), l.line);
      }
      return { kind: 'if', cond, then, otherwise, line: l.line, elseLine: l.line };
    }

    const then = [...this.inline(inlineText, l.line), ...this.block(l, (n) => this.isElse(n, l))];
    let otherwise: Block[] = [];
    let elseLine: number | undefined;
    const n = this.cur;
    if (n && this.isElse(n, l)) {
      this.i++;
      elseLine = n.line;
      if (ELSE_IF.test(n.k)) {
        const m = ELSE_IF.exec(n.k)!;
        const nested = mkLine(n.text, n.line, l.indent);
        otherwise = [this.parseIf(nested, n.text.slice(m[0].length).trim())];
        return { kind: 'if', cond, then, otherwise, line: l.line, elseLine };
      }
      const m = ELSE.exec(n.k)!;
      const restElse = n.text.slice(m[0].length).replace(/^[\s,:]+/, '');
      otherwise = [...this.inline(restElse, n.line), ...this.block(n)];
    }
    this.closeWith(l, /si/);
    return { kind: 'if', cond, then, otherwise, line: l.line, elseLine };
  }

  /** ¿`n` es el "si no" del `si` de la línea `header`? */
  private isElse(n: Line, header: Line): boolean {
    if (!(ELSE_IF.test(n.k) || ELSE.test(n.k))) return false;
    return this.explicit || n.indent === header.indent;
  }

  private parseRepeat(l: Line, isFooter: (n: Line) => boolean): Block {
    const footerHere = (n: Line) => isFooter(n) && (this.explicit || n.indent === l.indent);
    const body = this.block(l, footerHere);
    const f = this.cur;
    if (f && footerHere(f)) {
      this.i++;
      return {
        kind: 'repeat',
        footer: f.text.replace(/\s*:$/, ''),
        body,
        line: l.line,
        condLine: f.line,
      };
    }
    // Sin condición: se repite hasta que algo adentro termine (por ejemplo, un "terminar").
    if (this.explicit)
      this.warn(l.line, `A "${l.text}" le falta su condición final ("hasta que …").`);
    return {
      kind: 'loop',
      variant: 'while',
      header: l.text.replace(/\s*:$/, ''),
      body,
      line: l.line,
    };
  }

  private parseSwitch(l: Line): Block {
    const expr = after(l, SWITCH)
      .replace(/\s*:$/, '')
      .replace(/\s+hacer$/i, '')
      .trim();
    const cases: SwitchCase[] = [];
    const isLabel = (n: Line) =>
      this.explicit && (CASE.test(n.k) || DEFAULT.test(n.k) || PSEINT_LABEL.test(n.text));
    while (this.cur) {
      const c = this.cur;
      if (this.explicit ? END.test(c.k) : c.indent <= l.indent) break;
      this.i++;
      let label: string;
      let rest = '';
      let isDefault = false;
      const d = DEFAULT.exec(c.k);
      if (d) {
        isDefault = true;
        label = c.text.slice(0, d[0].length).replace(/\s*:$/, '');
        rest = c.text.slice(d[0].length);
      } else {
        const body = CASE.test(c.k) ? after(c, CASE) : c.text;
        const parts = splitTopLevel(body, ':');
        if (parts.length < 2) {
          this.warn(c.line, 'Cada caso del "según" va con ":" (por ejemplo, "caso 1:").');
          label = body;
        } else {
          label = parts[0].trim();
          rest = parts.slice(1).join(':');
        }
      }
      const body = [...this.inline(rest.trim(), c.line), ...this.block(c, isLabel)];
      cases.push({ label, body, line: c.line, isDefault });
    }
    this.closeWith(l, /segun/);
    return { kind: 'switch', expr, cases, line: l.line };
  }
}

export function parsePseudo(src: string): Program {
  return new PseudoParser(pseudoLines(src)).parseProgram();
}
