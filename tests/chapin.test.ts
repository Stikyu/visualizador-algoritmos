import { describe, expect, it } from 'vitest';
import { CATALOG } from '../src/algorithms/registry';
import {
  blockLines,
  detectLanguage,
  parseCode,
  walk,
  type Block,
  type IfBlock,
  type LoopBlock,
  type Program,
  type RepeatBlock,
  type SwitchBlock,
} from '../src/chapin';
import { STRUCTURES } from '../src/structures';

/** Representación compacta del árbol para comparar en los tests. */
function shape(blocks: readonly Block[]): unknown[] {
  return blocks.map((b) => {
    switch (b.kind) {
      case 'action':
        return b.role ? `${b.text} [call]` : b.text;
      case 'if':
        return { si: b.cond, v: shape(b.then), f: shape(b.otherwise) };
      case 'loop':
        return { [b.variant]: b.header, body: shape(b.body) };
      case 'repeat':
        return { repeat: shape(b.body), until: b.footer };
      case 'switch':
        return { segun: b.expr, cases: b.cases.map((c) => [c.label, shape(c.body)]) };
    }
  });
}

const only = (p: Program) => {
  expect(p.modules).toHaveLength(1);
  return p.modules[0];
};

describe('C / C++', () => {
  it('función con if/else, for y while', () => {
    const p = parseCode(
      `#include <iostream>
using namespace std;

int maximo(int v[], int n) {
    int max = v[0];
    for (int i = 1; i < n; i++) {
        if (v[i] > max) max = v[i];
    }
    return max;
}`,
      'c',
    );
    const m = only(p);
    expect(m.name).toBe('int maximo(int v[], int n)');
    expect(shape(m.body)).toEqual([
      'int max = v[0]',
      {
        for: 'for (int i = 1; i < n; i++)',
        body: [{ si: 'v[i] > max', v: ['max = v[i]'], f: [] }],
      },
      'return max',
    ]);
    expect(p.warnings).toEqual([]);
  });

  it('else if encadenado, do-while y texto tal cual', () => {
    const p = parseCode(
      `int main() {
  int x;
  do {
    cin >> x;
  } while (x < 0);
  if (x >= 10 && x != 0) cout << "grande";
  else if (x > 5)
    cout << "medio";
  else {
    cout << "chico";
  }
  return 0;
}`,
      'c',
    );
    const m = only(p);
    expect(shape(m.body)).toEqual([
      'int x',
      { repeat: ['cin >> x'], until: 'while (x < 0)' },
      {
        si: 'x >= 10 && x != 0',
        v: ['cout << "grande"'],
        f: [{ si: 'x > 5', v: ['cout << "medio"'], f: ['cout << "chico"'] }],
      },
      'return 0',
    ]);
    const rep = m.body[1] as RepeatBlock;
    expect(rep.line).toBe(3);
    expect(rep.condLine).toBe(5);
  });

  it('switch: agrupa casos, saca el break y avisa la caída', () => {
    const p = parseCode(
      `void menu(int op) {
  switch (op) {
    case 1:
    case 2:
      printf("uno o dos");
      break;
    case 3:
      printf("tres");
    default:
      printf("otro");
  }
}`,
      'c',
    );
    const sw = only(p).body[0] as SwitchBlock;
    expect(shape([sw])).toEqual([
      {
        segun: 'op',
        cases: [
          ['1, 2', ['printf("uno o dos")']],
          ['3', ['printf("tres")']],
          ['default', ['printf("otro")']],
        ],
      },
    ]);
    expect(sw.cases[2].isDefault).toBe(true);
    expect(p.warnings.map((w) => w.line)).toEqual([7]);
  });

  it('marca las llamadas a módulos propios y ordena por línea', () => {
    const p = parseCode(
      `int doble(int x) { return 2 * x; }
int main() {
  int y = doble(4);
  printf("%d", y);
}`,
      'c',
    );
    expect(p.modules.map((m) => m.name)).toEqual(['int doble(int x)', 'int main()']);
    expect(shape(p.modules[1].body)).toEqual(['int y = doble(4) [call]', 'printf("%d", y)']);
  });

  it('break dentro de un bucle y goto generan avisos', () => {
    const p = parseCode(
      `int main() {
  while (1) {
    if (x) break;
  }
  goto fin;
}`,
      'c',
    );
    expect(p.warnings.map((w) => w.line)).toEqual([3, 5]);
  });

  it('struct y variables globales', () => {
    const p = parseCode(
      `struct Punto { int x; int y; };
int total = 0;
int main() { total++; }`,
      'c',
    );
    expect(p.modules.map((m) => m.name)).toEqual(['Declaraciones globales', 'int main()']);
  });
});

describe('Java', () => {
  it('métodos de una clase como módulos', () => {
    const p = parseCode(
      `import java.util.Scanner;
public class Main {
  private static int contador = 0;
  public static void main(String[] args) {
    for (int x : datos) {
      System.out.println(x);
    }
  }
  @Override
  public String toString() { return "Main"; }
}`,
      'java',
    );
    expect(p.modules.map((m) => m.name)).toEqual([
      'public static void main(String[] args)',
      'public String toString()',
    ]);
    expect(shape(p.modules[0].body)).toEqual([
      { for: 'for (int x : datos)', body: ['System.out.println(x)'] },
    ]);
  });
});

describe('JavaScript', () => {
  it('sin punto y coma, arrow functions y programa principal', () => {
    const p = parseCode(
      `const suma = (a, b) => {
  return a + b
}
let total = 0
for (const x of lista) {
  total = suma(total,
    x)
}
console.log(total)`,
      'js',
    );
    expect(p.modules.map((m) => m.name)).toEqual(['const suma = (a, b) =>', '']);
    expect(shape(p.modules[0].body)).toEqual(['return a + b']);
    expect(shape(p.modules[1].body)).toEqual([
      'let total = 0',
      { for: 'for (const x of lista)', body: ['total = suma(total, x) [call]'] },
      'console.log(total)',
    ]);
    expect(p.warnings).toEqual([]);
  });

  it('function declarations y lambdas con cuerpo', () => {
    const p = parseCode(
      `function f(n) {
  arr.forEach((x) => { console.log(x); });
}`,
      'js',
    );
    expect(only(p).name).toBe('function f(n)');
    expect(p.warnings).toHaveLength(1);
  });
});

describe('Python', () => {
  it('def, if/elif/else, while y for', () => {
    const p = parsePy(`def clasificar(n):
    """Docstring que se ignora."""
    if n < 0:
        return "negativo"
    elif n == 0:  # comentario
        return "cero"
    else:
        while n > 10:
            n = n // 10
        for i in range(n): print(i)
        return "positivo"`);
    const m = only(p);
    expect(m.name).toBe('def clasificar(n)');
    expect(shape(m.body)).toEqual([
      {
        si: 'n < 0',
        v: ['return "negativo"'],
        f: [
          {
            si: 'n == 0',
            v: ['return "cero"'],
            f: [
              { while: 'while n > 10', body: ['n = n // 10'] },
              { for: 'for i in range(n)', body: ['print(i)'] },
              'return "positivo"',
            ],
          },
        ],
      },
    ]);
    const ifb = m.body[0] as IfBlock;
    expect(ifb.elseLine).toBe(5);
  });

  it('match/case, líneas continuadas y programa principal', () => {
    const p = parsePy(`total = (1 +
         2)
match total:
    case 1 | 2:
        print("chico")
    case _:
        pass`);
    const m = only(p);
    expect(m.name).toBe('');
    expect(shape(m.body)).toEqual([
      'total = (1 + 2)',
      {
        segun: 'total',
        cases: [
          ['1 | 2', ['print("chico")']],
          ['_', []],
        ],
      },
    ]);
    expect((m.body[1] as SwitchBlock).cases[1].isDefault).toBe(true);
  });

  it('try/except avisa', () => {
    const p = parsePy(`try:
    x = int(input())
except ValueError:
    x = 0`);
    expect(shape(only(p).body)).toEqual(['x = int(input())']);
    expect(p.warnings).toHaveLength(1);
  });
});

function parsePy(src: string) {
  return parseCode(src, 'python');
}

describe('Pseudocódigo', () => {
  it('estilo por sangría con cuerpos en la misma línea', () => {
    const p = parseCode(
      `quickSort(A, lo, hi):
  si lo ≥ hi: retornar
  para j ← lo hasta hi − 1
    si A[j] < pivote
      intercambiar A[i] y A[j];  i ← i + 1
  quickSort(A, lo, i − 1)`,
      'pseudo',
    );
    const m = only(p);
    expect(m.name).toBe('quickSort(A, lo, hi)');
    expect(shape(m.body)).toEqual([
      { si: 'lo ≥ hi', v: ['retornar'], f: [] },
      {
        for: 'para j ← lo hasta hi − 1',
        body: [{ si: 'A[j] < pivote', v: ['intercambiar A[i] y A[j]', 'i ← i + 1'], f: [] }],
      },
      'quickSort(A, lo, i − 1) [call]',
    ]);
  });

  it('si / si no en la misma línea y anidados en un mientras', () => {
    const p = parseCode(
      `mientras actual ≠ nulo: si actual.valor = valor: retornar actual
  actual ← actual.siguiente
si lápida ≠ nula: T[lápida] ← clave;  si no: tabla llena`,
      'pseudo',
    );
    expect(shape(only(p).body)).toEqual([
      {
        while: 'mientras actual ≠ nulo',
        body: [
          { si: 'actual.valor = valor', v: ['retornar actual'], f: [] },
          'actual ← actual.siguiente',
        ],
      },
      { si: 'lápida ≠ nula', v: ['T[lápida] ← clave'], f: ['tabla llena'] },
    ]);
  });

  it('estilo PSeInt con marcadores de cierre', () => {
    const p = parseCode(
      `Algoritmo ejemplo
  Leer n
  Si n > 0 Entonces
    Escribir "positivo"
  SiNo
    Escribir "no positivo"
  FinSi
  Repetir
    n <- n - 1
  Hasta Que n = 0
  Segun n Hacer
    1: Escribir "uno"
    2, 3:
      Escribir "dos o tres"
    De Otro Modo:
      Escribir "otro"
  FinSegun
FinAlgoritmo`,
      'pseudo',
    );
    const m = only(p);
    expect(m.name).toBe('Algoritmo ejemplo');
    expect(shape(m.body)).toEqual([
      'Leer n',
      { si: 'n > 0', v: ['Escribir "positivo"'], f: ['Escribir "no positivo"'] },
      { repeat: ['n <- n - 1'], until: 'Hasta Que n = 0' },
      {
        segun: 'n',
        cases: [
          ['1', ['Escribir "uno"']],
          ['2, 3', ['Escribir "dos o tres"']],
          ['De Otro Modo', ['Escribir "otro"']],
        ],
      },
    ]);
    expect(p.warnings).toEqual([]);
  });

  it('"si no" seguido de una condición es un si con negación, no un sino', () => {
    const p = parseCode('si no hay datos: terminar', 'pseudo');
    expect(shape(only(p).body)).toEqual([{ si: 'no hay datos', v: ['terminar'], f: [] }]);
  });

  it('repetir sin "hasta" es una repetición sin condición', () => {
    const p = parseCode('repetir\n  si x: terminar\n  x ← x + 1', 'pseudo');
    const loop = only(p).body[0] as LoopBlock;
    expect(loop.kind).toBe('loop');
    expect(loop.body).toHaveLength(2);
  });
});

describe('pseudocódigo de la app', () => {
  // Todas las fuentes de pseudocódigo: algoritmos y cada operación de las estructuras.
  const sources: { id: string; lines: readonly string[] }[] = [
    ...CATALOG.map((m) => ({ id: m.id, lines: m.pseudocode })),
    ...STRUCTURES.flatMap((s) =>
      s.ops.map((o) => ({ id: `${s.meta.id}/${o.id}`, lines: o.pseudocode })),
    ),
  ];

  it.each(sources)('$id: cada línea queda en algún bloque y sin avisos', ({ lines }) => {
    const p = parseCode(lines.join('\n'), 'pseudo');
    expect(p.warnings).toEqual([]);
    const covered = new Set<number>();
    for (const m of p.modules) {
      covered.add(m.line);
      for (const b of walk(m.body)) for (const l of blockLines(b)) covered.add(l);
    }
    const missing = lines
      .map((text, i) => ({ text, n: i + 1 }))
      // Líneas que son sólo comentario o un "fin" suelto no dibujan nada.
      .filter(({ text }) => text.replace(/[▹▷].*$/, '').trim() && !/^\s*fin\s*$/i.test(text))
      .filter(({ n }) => !covered.has(n));
    expect(missing).toEqual([]);
  });
});

describe('detección de lenguaje', () => {
  it.each([
    ['#include <stdio.h>\nint main() { printf("hola"); }', 'c'],
    ['public class A { public static void main(String[] a) { System.out.println(1); } }', 'java'],
    ['const x = 3;\nconsole.log(x === 3);', 'js'],
    ['def f(x):\n    if x:\n        print(x)', 'python'],
    ['Algoritmo a\n  Leer x\n  Si x > 0 Entonces\n    Escribir x\n  FinSi\nFinAlgoritmo', 'pseudo'],
    ['para i ← 1 hasta n\n  si A[i] > max: max ← A[i]', 'pseudo'],
  ] as const)('%#', (src, lang) => {
    expect(detectLanguage(src)).toBe(lang);
  });
});
