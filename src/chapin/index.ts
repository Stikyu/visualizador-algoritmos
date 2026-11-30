/**
 * Pasaje de código a diagrama de Chapín (Nassi-Shneiderman).
 *
 *   código ──▶ parser (según el lenguaje) ──▶ Program (árbol de bloques) ──▶ layout ──▶ SVG
 */
import type { Language, Program } from './model';
import { parseBraces } from './parseBraces';
import { parsePseudo } from './parsePseudo';
import { parsePython } from './parsePython';

export * from './model';

/** Puntaje de cada lenguaje según señales típicas. Gana el más alto. */
export function detectLanguage(src: string): Language {
  const s = src.replace(/\/\*[\s\S]*?\*\//g, '');
  const score: Record<Language, number> = { c: 0, java: 0, js: 0, python: 0, pseudo: 0 };
  const add = (lang: Language, re: RegExp, pts: number) => {
    const m = s.match(re);
    if (m) score[lang] += pts * Math.min(m.length, 3);
  };
  // C / C++
  add('c', /^\s*#\s*include\b/gm, 5);
  add('c', /\b(cout|cin|endl|printf|scanf|std::|nullptr|malloc)\b/g, 3);
  add('c', /\b(int|void|char|float|double|bool)\s+\**\w+\s*\(/g, 1);
  add('c', /\busing\s+namespace\b/g, 4);
  // Java
  add('java', /\b(public|private|protected)\s+(static\s+)?(class|void|int|String)\b/g, 3);
  add('java', /\bSystem\.(out|in)\b/g, 5);
  add('java', /\b(String\[\]|ArrayList<|Scanner)\b/g, 3);
  // JavaScript
  add('js', /\b(const|let|var)\s+\w+\s*=/g, 2);
  add('js', /\bfunction\b/g, 3);
  add('js', /=>/g, 2);
  add('js', /\b(console\.log|document\.|===|!==|undefined)\b|===|!==/g, 3);
  // Python
  add('python', /^\s*def\s+\w+\s*\(.*\)\s*(->.*)?:\s*$/gm, 5);
  add('python', /^\s*(if|elif|while|for)\b[^{;]*:\s*$/gm, 2);
  add('python', /\b(elif|print\(|range\(|len\(|input\(|None|True|False)\b/g, 2);
  add('python', /^\s*(import|from)\s+\w+/gm, 1);
  // Pseudocódigo en español
  const k = s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const addK = (re: RegExp, pts: number) => {
    const m = k.match(re);
    if (m) score.pseudo += pts * Math.min(m.length, 3);
  };
  addK(/^\s*(si|mientras|para|repetir|segun|hasta|sino|leer|escribir|retornar|devolver)\b/gm, 3);
  addK(/\b(entonces|hacer|fin\s?si|fin\s?mientras|fin\s?para|algoritmo|proceso)\b/g, 3);
  addK(/←|<-/g, 2);
  // Las llaves y el punto y coma descartan Python y pseudocódigo.
  if (/[{};]\s*$/m.test(s)) {
    score.python -= 4;
    score.pseudo -= 2;
  }
  let best: Language = 'pseudo';
  for (const lang of Object.keys(score) as Language[]) if (score[lang] > score[best]) best = lang;
  return best;
}

export function parseCode(src: string, lang: Language): Program {
  if (!src.trim()) return { modules: [], warnings: [] };
  switch (lang) {
    case 'python':
      return parsePython(src);
    case 'pseudo':
      return parsePseudo(src);
    default:
      return parseBraces(src, lang);
  }
}
