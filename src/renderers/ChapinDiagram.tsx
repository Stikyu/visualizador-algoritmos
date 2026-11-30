import { useEffect, useMemo, type ReactNode } from 'react';
import { layoutProgram, METRICS, type Layout, type Prim } from '../chapin/layout';
import type { Program } from '../chapin/model';
import { useElementSize } from './useElementSize';

interface Props {
  program: Program;
  /** Nombre accesible del diagrama. */
  label: string;
  /** Líneas del código que están "activas" (la del paso actual o la del cursor). */
  active?: readonly number[];
  /** Línea sobre la que está el mouse en el editor (resaltado cruzado). */
  hoverLine?: number | null;
  onHoverLine?: (line: number | null) => void;
  onSelectLine?: (line: number) => void;
  /** Hacer scroll dentro del contenedor para que el bloque activo quede a la vista. */
  followActive?: boolean;
  className?: string;
}

/**
 * Dibuja un programa como diagrama de Chapín (Nassi-Shneiderman) en SVG.
 * Se adapta al ancho del contenedor; si el diagrama no entra, aparece scroll horizontal.
 */
export function ChapinDiagram(props: Props) {
  const { program, active, hoverLine, onHoverLine, onSelectLine } = props;
  const [ref, size] = useElementSize<HTMLDivElement>(420);
  const layout = useMemo(() => layoutProgram(program, size.width - 4), [program, size.width]);

  const activeSet = useMemo(() => new Set(active ?? []), [active]);
  const isOn = (lines: readonly number[], set: ReadonlySet<number>) =>
    lines.some((l) => set.has(l));
  const hoverSet = useMemo(() => new Set(hoverLine ? [hoverLine] : []), [hoverLine]);

  // Mantener visible el bloque activo sin mover toda la página.
  const firstActive = layout.zones.find((z) => isOn(z.lines, activeSet));
  useEffect(() => {
    const box = ref.current;
    if (!props.followActive || !box || !firstActive) return;
    const ys = firstActive.points.map((p) => p[1]);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    if (top < box.scrollTop || bottom > box.scrollTop + box.clientHeight) {
      box.scrollTop = Math.max(0, top - box.clientHeight / 3);
    }
  }, [firstActive, props.followActive, ref]);

  const interactive = Boolean(onHoverLine || onSelectLine);

  return (
    <div ref={ref} className={`chapin ${props.className ?? ''}`}>
      <svg
        className="chapin__svg"
        width={layout.width + 2}
        height={layout.height + 2}
        viewBox={`-1 -1 ${layout.width + 2} ${layout.height + 2}`}
        role="img"
        aria-label={props.label}
        onMouseLeave={onHoverLine ? () => onHoverLine(null) : undefined}
      >
        <g transform="translate(0.5 0.5)">
          <rect className="ns-bg" x={0} y={0} width={layout.width} height={layout.height} />
          {layout.prims.map((p, i) =>
            p.t === 'rect' && p.cls !== 'box' ? (
              <rect key={i} className={`ns-${p.cls}`} x={p.x} y={p.y} width={p.w} height={p.h} />
            ) : null,
          )}
          {layout.zones.map((z) => {
            const on = isOn(z.lines, activeSet);
            const hov = isOn(z.lines, hoverSet);
            return (
              <polygon
                key={z.id}
                className={`ns-zone${on ? ' is-active' : ''}${hov ? ' is-hover' : ''}${interactive ? ' is-interactive' : ''}`}
                points={z.points.map((pt) => pt.join(',')).join(' ')}
                onMouseEnter={onHoverLine ? () => onHoverLine(z.lines[0]) : undefined}
                onClick={onSelectLine ? () => onSelectLine(z.lines[0]) : undefined}
              >
                <title>{`${z.label} (línea ${z.lines[0]})`}</title>
              </polygon>
            );
          })}
          <Strokes layout={layout} />
        </g>
      </svg>
    </div>
  );
}

/** Bordes, líneas y textos (encima de las zonas, sin capturar el mouse). */
function Strokes({ layout }: { layout: Layout }) {
  const out: ReactNode[] = [];
  layout.prims.forEach((p, i) => {
    if (p.t === 'rect') {
      if (p.cls === 'box' || p.cls === 'title') {
        out.push(<rect key={i} className="ns-stroke" x={p.x} y={p.y} width={p.w} height={p.h} />);
      }
    } else if (p.t === 'line') {
      out.push(<line key={i} className="ns-stroke" x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} />);
    } else out.push(<SvgText key={i} p={p} />);
  });
  return <g pointerEvents="none">{out}</g>;
}

function SvgText({ p }: { p: Extract<Prim, { t: 'text' }> }) {
  return (
    <text
      className={`ns-text${p.cls ? ` ns-text--${p.cls}` : ''}`}
      x={p.x}
      y={p.y}
      textAnchor={p.anchor}
    >
      {p.lines.map((l, k) => (
        <tspan key={k} x={p.x} dy={k === 0 ? 0 : METRICS.lineH}>
          {l}
        </tspan>
      ))}
    </text>
  );
}
