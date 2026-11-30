import {
  forwardRef,
  useImperativeHandle,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';

/** Alto de línea del editor en píxeles (tiene que coincidir con el CSS). */
const LINE_H = 21;
const PAD_TOP = 10;

export interface CodeEditorHandle {
  /** Selecciona una línea, la hace visible y le da foco al editor. */
  selectLine(line: number): void;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  label: string;
  /** Línea a resaltar porque se la señala en el diagrama. */
  highlightLine?: number | null;
  /** Líneas con avisos. */
  warningLines?: readonly number[];
  /** Línea sobre la que está el mouse (null al salir). */
  onHoverLine?: (line: number | null) => void;
  /** Línea donde está el cursor. */
  onCaretLine?: (line: number) => void;
}

/**
 * Editor de código liviano: un textarea de verdad (accesible, con deshacer nativo) sobre una
 * capa que resalta líneas. Todo vive en un mismo contenedor con scroll, así que no hace
 * falta sincronizar desplazamientos.
 *
 * Tab inserta sangría (hace falta para Python y el pseudocódigo). Para salir del editor con
 * el teclado: Esc y después Tab.
 */
export const CodeEditor = forwardRef<CodeEditorHandle, Props>(function CodeEditor(props, ref) {
  const { value, onChange, highlightLine, warningLines, onHoverLine, onCaretLine } = props;
  const area = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const escaped = useRef(false);
  const lines = value.split('\n');
  const maxLen = Math.max(20, ...lines.map((l) => l.length));

  useImperativeHandle(ref, () => ({
    selectLine(line: number) {
      const ta = area.current;
      if (!ta) return;
      const all = ta.value.split('\n');
      const n = Math.max(1, Math.min(line, all.length));
      let start = 0;
      for (let i = 0; i < n - 1; i++) start += all[i].length + 1;
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(start, start + all[n - 1].length);
      const box = scroller.current;
      if (box) {
        const top = PAD_TOP + (n - 1) * LINE_H;
        if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - LINE_H) {
          box.scrollTop = top - box.clientHeight / 3;
        }
      }
    },
  }));

  const caret = () => {
    const ta = area.current;
    if (ta && onCaretLine) onCaretLine(ta.value.slice(0, ta.selectionStart).split('\n').length);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      escaped.current = true;
      return;
    }
    if (e.key === 'Tab' && !escaped.current && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      const ta = e.currentTarget;
      const { selectionStart: s, selectionEnd: en } = ta;
      const v = ta.value;
      const lineStart = v.lastIndexOf('\n', s - 1) + 1;
      if (e.shiftKey) {
        // Quitar hasta 4 espacios al principio de la línea.
        const m = /^ {1,4}/.exec(v.slice(lineStart));
        if (!m) return;
        const next = v.slice(0, lineStart) + v.slice(lineStart + m[0].length);
        onChange(next);
        requestAnimationFrame(() =>
          ta.setSelectionRange(
            Math.max(lineStart, s - m[0].length),
            Math.max(lineStart, en - m[0].length),
          ),
        );
      } else {
        const next = v.slice(0, s) + '    ' + v.slice(en);
        onChange(next);
        requestAnimationFrame(() => ta.setSelectionRange(s + 4, s + 4));
      }
      return;
    }
    escaped.current = false;
  };

  const onMouseMove = (e: MouseEvent<HTMLTextAreaElement>) => {
    if (!onHoverLine) return;
    const r = e.currentTarget.getBoundingClientRect();
    const line = Math.floor((e.clientY - r.top - PAD_TOP) / LINE_H) + 1;
    onHoverLine(line >= 1 && line <= lines.length ? line : null);
  };

  const warn = new Set(warningLines ?? []);

  return (
    <div className="code-editor" ref={scroller}>
      <div className="code-editor__gutter" aria-hidden="true">
        {lines.map((_, i) => (
          <span key={i} className={warn.has(i + 1) ? 'has-warning' : undefined}>
            {i + 1}
          </span>
        ))}
      </div>
      <div className="code-editor__body" style={{ minWidth: `calc(${maxLen + 4}ch + 20px)` }}>
        <div className="code-editor__marks" aria-hidden="true">
          {[...warn].map((l) => (
            <span
              key={`w${l}`}
              className="code-editor__mark code-editor__mark--warn"
              style={{ top: PAD_TOP + (l - 1) * LINE_H }}
            />
          ))}
          {highlightLine ? (
            <span
              className="code-editor__mark code-editor__mark--hl"
              style={{ top: PAD_TOP + (highlightLine - 1) * LINE_H }}
            />
          ) : null}
        </div>
        <textarea
          ref={area}
          className="code-editor__input"
          value={value}
          aria-label={props.label}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          rows={Math.max(lines.length, 12)}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onKeyUp={caret}
          onClick={caret}
          onSelect={caret}
          onMouseMove={onMouseMove}
          onMouseLeave={onHoverLine ? () => onHoverLine(null) : undefined}
        />
      </div>
    </div>
  );
});
