import { useMemo } from 'react';
import { parseCode } from '../chapin';
import { ChapinDiagram } from '../renderers/ChapinDiagram';
import { href } from '../ui/router';

/**
 * El pseudocódigo de un algoritmo dibujado como Chapín, con el bloque de la línea activa
 * resaltado. Se carga aparte (lazy) para no sumar el parser a todas las páginas.
 */
export default function ChapinView({
  lines,
  active,
}: {
  lines: readonly string[];
  active: number;
}) {
  const source = lines.join('\n');
  const program = useMemo(() => parseCode(source, 'pseudo'), [source]);
  const activeLines = useMemo(() => (active > 0 ? [active] : []), [active]);
  return (
    <>
      <ChapinDiagram
        program={program}
        label="Pseudocódigo como diagrama de Chapín"
        active={activeLines}
        followActive
        className="chapin--panel"
      />
      <a
        className="chapin-open small"
        href={href(['chapin'], { lenguaje: 'pseudo', codigo: source })}
      >
        Abrir en el conversor →
      </a>
    </>
  );
}
