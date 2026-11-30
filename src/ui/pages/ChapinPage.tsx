import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { EXAMPLES } from '../../chapin/examples';
import { downloadPng, downloadSvg } from '../../chapin/export';
import { detectLanguage, LANGUAGES, parseCode, type Language, type Program } from '../../chapin';
import { ChapinDiagram } from '../../renderers/ChapinDiagram';
import { CodeEditor, type CodeEditorHandle } from '../CodeEditor';
import { replaceQuery, type Route } from '../router';
import { ShareButton } from '../Visualizer';

type LangChoice = Language | 'auto';

/** Más que esto no se guarda en la URL (los links muy largos fallan en algunos lugares). */
const MAX_URL_CODE = 6000;

export function ChapinPage({ route }: { route: Route }) {
  const [code, setCode] = useState<string>(() => route.query.get('codigo') ?? EXAMPLES[0].code);
  const [choice, setChoice] = useState<LangChoice>(() => {
    const q = route.query.get('lenguaje');
    return LANGUAGES.some((l) => l.id === q) ? (q as Language) : 'auto';
  });
  const [hoverFromCode, setHoverFromCode] = useState<number | null>(null);
  const [hoverFromDiagram, setHoverFromDiagram] = useState<number | null>(null);
  const [caretLine, setCaretLine] = useState<number | null>(null);
  const [exporting, setExporting] = useState<'png' | 'svg' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const editor = useRef<CodeEditorHandle>(null);
  const exampleId = useId();

  const deferred = useDeferredValue(code);
  const detected = useMemo(() => detectLanguage(deferred), [deferred]);
  const lang = choice === 'auto' ? detected : choice;
  const program = useMemo(() => parseCode(deferred, lang), [deferred, lang]);
  const tooLong = code.length > MAX_URL_CODE;

  useEffect(() => {
    replaceQuery({
      codigo: tooLong ? undefined : code,
      lenguaje: choice === 'auto' ? undefined : choice,
    });
  }, [code, choice, tooLong]);

  const loadExample = (id: string) => {
    const ex = EXAMPLES.find((e) => e.id === id);
    if (!ex) return;
    setCode(ex.code);
    setChoice('auto');
  };

  const doExport = async (kind: 'png' | 'svg') => {
    setExporting(kind);
    setExportError(null);
    try {
      if (kind === 'png') await downloadPng(program);
      else await downloadSvg(program);
    } catch {
      setExportError('No se pudo generar la imagen en este navegador. Probá con SVG.');
    } finally {
      setExporting(null);
    }
  };

  const active = caretLine ? [caretLine] : [];
  const langLabel = (id: Language) => LANGUAGES.find((l) => l.id === id)?.label ?? id;
  const empty = program.modules.length === 0;

  return (
    <div className="viz chapin-page">
      <header className="algo-header">
        <div className="algo-header__text">
          <h1 className="algo-header__title">Código → Chapín</h1>
          <p className="algo-header__summary">
            Pegá un programa en C, C++, Java, JavaScript, Python o pseudocódigo y miralo como
            diagrama de Chapín (Nassi-Shneiderman). Pasá el mouse por una caja para ver qué línea
            del código le corresponde, o por el código para encontrar su caja.
          </p>
        </div>
        <div className="algo-header__actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => doExport('png')}
            disabled={empty || exporting !== null}
          >
            {exporting === 'png' ? 'Generando…' : 'Descargar PNG'}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => doExport('svg')}
            disabled={empty || exporting !== null}
          >
            {exporting === 'svg' ? 'Generando…' : 'Descargar SVG'}
          </button>
          <ShareButton />
        </div>
      </header>
      {exportError && <p className="field__error">{exportError}</p>}

      <div className="viz__toolbar chapin-page__toolbar">
        <div className="toolbar-row">
          <span className="small muted">Lenguaje</span>
          <div className="segmented" role="group" aria-label="Lenguaje del código">
            <button
              type="button"
              className={choice === 'auto' ? 'is-active' : ''}
              aria-pressed={choice === 'auto'}
              onClick={() => setChoice('auto')}
            >
              Automático
            </button>
            {LANGUAGES.map((l) => (
              <button
                key={l.id}
                type="button"
                className={choice === l.id ? 'is-active' : ''}
                aria-pressed={choice === l.id}
                onClick={() => setChoice(l.id)}
              >
                {l.label}
              </button>
            ))}
          </div>
          {choice === 'auto' && code.trim() && (
            <span className="chip" aria-live="polite">
              <span className="chip__k">detectado</span> {langLabel(detected)}
            </span>
          )}
        </div>
        <div className="toolbar-row">
          <label className="field field--inline" htmlFor={exampleId}>
            <span>Ejemplos</span>
            <select
              id={exampleId}
              value=""
              onChange={(e) => {
                loadExample(e.target.value);
                e.target.value = '';
              }}
            >
              <option value="" disabled>
                Elegí uno…
              </option>
              {EXAMPLES.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.title} ({langLabel(ex.lang)})
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn" onClick={() => setCode('')} disabled={!code}>
            Borrar
          </button>
        </div>
      </div>

      <div className="chapin-page__grid">
        <section className="panel chapin-page__code" aria-labelledby="chapin-code-title">
          <h2 id="chapin-code-title" className="panel__title">
            Código
          </h2>
          <CodeEditor
            ref={editor}
            value={code}
            onChange={setCode}
            label={`Código en ${langLabel(lang)}`}
            highlightLine={hoverFromDiagram}
            warningLines={program.warnings.map((w) => w.line)}
            onHoverLine={setHoverFromCode}
            onCaretLine={setCaretLine}
          />
          <p className="small muted chapin-page__hint">
            <kbd>Tab</kbd> agrega sangría. Para salir del editor con el teclado: <kbd>Esc</kbd> y
            después <kbd>Tab</kbd>.
            {tooLong && ' El código es muy largo para guardarlo en el link de “Compartir”.'}
          </p>
          <Warnings program={program} onSelect={(l) => editor.current?.selectLine(l)} />
        </section>

        <section className="panel chapin-page__diagram" aria-labelledby="chapin-diagram-title">
          <h2 id="chapin-diagram-title" className="panel__title">
            Diagrama de Chapín
          </h2>
          {empty ? (
            <p className="muted chapin-page__empty">
              {code.trim()
                ? 'No encontré sentencias para dibujar. ¿Elegiste bien el lenguaje?'
                : 'Escribí o pegá código a la izquierda, o elegí un ejemplo.'}
            </p>
          ) : (
            <ChapinDiagram
              program={program}
              label={`Diagrama de Chapín del código en ${langLabel(lang)}`}
              active={active}
              hoverLine={hoverFromCode}
              onHoverLine={setHoverFromDiagram}
              onSelectLine={(l) => editor.current?.selectLine(l)}
              className="chapin--page"
            />
          )}
        </section>
      </div>

      <HowToRead />
    </div>
  );
}

function Warnings({ program, onSelect }: { program: Program; onSelect: (line: number) => void }) {
  if (program.warnings.length === 0) return null;
  return (
    <div className="chapin-warnings" role="status">
      <p className="chapin-warnings__title">
        {program.warnings.length === 1 ? 'Un aviso' : `${program.warnings.length} avisos`}
      </p>
      <ul>
        {program.warnings.map((w, i) => (
          <li key={i}>
            <button
              type="button"
              className="chapin-warnings__line mono"
              onClick={() => onSelect(w.line)}
            >
              línea {w.line}
            </button>{' '}
            {w.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- referencia: cómo leer cada bloque ----------

const one = (body: Program['modules'][number]['body']): Program => ({
  modules: [{ name: '', body, line: 1 }],
  warnings: [],
});

const REFERENCE: readonly {
  title: string;
  text: string;
  c: string;
  py: string;
  program: Program;
}[] = [
  {
    title: 'Acción',
    text: 'Una instrucción que se ejecuta una vez: asignar, leer, escribir. Las cajas se leen de arriba hacia abajo.',
    c: 'total = total + x;',
    py: 'total = total + x',
    program: one([
      { kind: 'action', text: 'Leer x', line: 1 },
      { kind: 'action', text: 'total ← total + x', line: 2 },
    ]),
  },
  {
    title: 'Llamada a un módulo',
    text: 'La doble barra a los costados indica que se ejecuta otro módulo (función o procedimiento) que tiene su propio diagrama.',
    c: 'ordenar(v, n);',
    py: 'ordenar(v, n)',
    program: one([{ kind: 'action', text: 'ordenar(v, n)', line: 1, role: 'call' }]),
  },
  {
    title: 'Si / si no',
    text: 'Se evalúa la condición del triángulo. Si es verdadera se sigue por la columna V; si es falsa, por la F. Una columna puede quedar vacía.',
    c: 'if (nota >= 4) … else …',
    py: 'if nota >= 4: … else: …',
    program: one([
      {
        kind: 'if',
        cond: 'nota ≥ 4',
        then: [{ kind: 'action', text: 'Escribir "Aprobó"', line: 2 }],
        otherwise: [{ kind: 'action', text: 'Escribir "Recursa"', line: 3 }],
        line: 1,
      },
    ]),
  },
  {
    title: 'Según (selección múltiple)',
    text: 'Se compara la expresión con cada caso y se ejecuta sólo la columna que coincide. La última suele ser “otro caso”.',
    c: 'switch (op) { case 1: … }',
    py: 'match op: case 1: …',
    program: one([
      {
        kind: 'switch',
        expr: 'opción',
        cases: [
          {
            label: '1',
            body: [{ kind: 'action', text: 'sumar', line: 2 }],
            line: 2,
            isDefault: false,
          },
          {
            label: '2',
            body: [{ kind: 'action', text: 'restar', line: 3 }],
            line: 3,
            isDefault: false,
          },
          {
            label: 'otro',
            body: [{ kind: 'action', text: 'error', line: 4 }],
            line: 4,
            isDefault: true,
          },
        ],
        line: 1,
      },
    ]),
  },
  {
    title: 'Mientras / para',
    text: 'La condición está ARRIBA: se pregunta antes de cada vuelta, así que el cuerpo (la parte sangrada) puede no ejecutarse nunca.',
    c: 'while (i < n) { … }',
    py: 'while i < n: …',
    program: one([
      {
        kind: 'loop',
        variant: 'while',
        header: 'mientras i < n',
        body: [
          { kind: 'action', text: 'suma ← suma + v[i]', line: 2 },
          { kind: 'action', text: 'i ← i + 1', line: 3 },
        ],
        line: 1,
      },
    ]),
  },
  {
    title: 'Repetir / hacer-mientras',
    text: 'La condición está ABAJO: primero se ejecuta el cuerpo y después se pregunta, así que se hace al menos una vez.',
    c: 'do { … } while (x < 0);',
    py: '(no existe: while True + break)',
    program: one([
      {
        kind: 'repeat',
        footer: 'hasta que x ≥ 0',
        body: [{ kind: 'action', text: 'Leer x', line: 2 }],
        line: 1,
        condLine: 3,
      },
    ]),
  },
];

function HowToRead() {
  return (
    <section className="chapin-ref" aria-labelledby="chapin-ref-title">
      <div className="cat__head">
        <h2 id="chapin-ref-title">Cómo leer un Chapín</h2>
        <p className="muted">
          Cada estructura de control tiene una forma. No hay flechas: el diagrama se lee de arriba
          hacia abajo y cada bloque está metido adentro del que lo contiene.
        </p>
      </div>
      <ul className="chapin-ref__grid">
        {REFERENCE.map((r) => (
          <li key={r.title} className="card chapin-ref__card">
            <h3>{r.title}</h3>
            <ChapinDiagram
              program={r.program}
              label={`Ejemplo de ${r.title}`}
              className="chapin--mini"
            />
            <p>{r.text}</p>
            <dl className="chapin-ref__code">
              <dt>C</dt>
              <dd>
                <code>{r.c}</code>
              </dd>
              <dt>Python</dt>
              <dd>
                <code>{r.py}</code>
              </dd>
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}
