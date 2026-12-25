// Отступы в редакторе кода — как в настоящем редакторе:
// просто курсор — Tab вставляет два пробела;
// что-то выделено — сдвигаются целиком все строки выделения (раньше выделенное заменялось пробелами — так пропадал код);
// Enter держит отступ строки (после { — на шаг глубже), а } на пустой строке встаёт на шаг левее.
// Чистая функция без страницы: её легко проверить тестом (test/app/code.test.mjs).

const INDENT = '  ';

/** Что поменять: text вместо value.slice(start, end), потом выделить [selStart, selEnd) */
export type IndentEdit = { start: number; end: number; text: string; selStart: number; selEnd: number };

/** Правка для Tab (outdent = false) или Shift+Tab (outdent = true); null — менять нечего */
export function indentEdit(value: string, selStart: number, selEnd: number, outdent: boolean): IndentEdit | null {
  if (!outdent && selStart === selEnd) {
    return { start: selStart, end: selEnd, text: INDENT, selStart: selStart + INDENT.length, selEnd: selStart + INDENT.length };
  }
  // строки, которых касается выделение; если оно кончилось на переводе строки, следующая строка — не в счёт
  const start = value.lastIndexOf('\n', selStart - 1) + 1;
  const lastChar = selEnd > selStart && value[selEnd - 1] === '\n' ? selEnd - 1 : selEnd;
  const lineEnd = value.indexOf('\n', lastChar);
  const end = lineEnd === -1 ? value.length : lineEnd;
  const lines = value.slice(start, end).split('\n');
  const shifted = lines.map((line) => (outdent ? line.replace(/^ {1,2}/, '') : line && INDENT + line));
  const text = shifted.join('\n');
  if (text === value.slice(start, end)) return null;
  const firstShift = shifted[0].length - lines[0].length;
  const newStart = selStart === start ? start : Math.max(start, selStart + firstShift);
  return { start, end, text, selStart: newStart, selEnd: Math.max(newStart, selEnd + text.length - (end - start)) };
}

/** Пробелы в начале строки, в которой стоит pos */
function indentAt(value: string, pos: number): string {
  const start = value.lastIndexOf('\n', pos - 1) + 1;
  return /^ */.exec(value.slice(start, pos))?.[0] ?? '';
}

const OPENS: Record<string, string> = { '{': '}', '(': ')', '[': ']' };

/** Правка для Enter: новая строка с тем же отступом; между { и } — скобки на разных строках, курсор между ними */
export function newlineEdit(value: string, selStart: number, selEnd: number): IndentEdit {
  const indent = indentAt(value, selStart);
  const before = value.slice(0, selStart).trimEnd().at(-1) ?? '';
  const end = selEnd + (/^ */.exec(value.slice(selEnd))?.[0].length ?? 0); // пробелы справа от курсора не тащим на новую строку
  const after = value[end] ?? '';
  const close = OPENS[before];
  if (!close) {
    const text = '\n' + indent;
    return { start: selStart, end, text, selStart: selStart + text.length, selEnd: selStart + text.length };
  }
  const inner = '\n' + indent + INDENT;
  const text = after === close ? inner + '\n' + indent : inner;
  const caret = selStart + inner.length;
  return { start: selStart, end, text, selStart: caret, selEnd: caret };
}

/** Правка для закрывающей скобки на строке из одних пробелов: убрать один шаг отступа; null — печатать как обычно */
export function closeEdit(value: string, selStart: number, selEnd: number, key: string): IndentEdit | null {
  if (selStart !== selEnd || !Object.values(OPENS).includes(key)) return null;
  const start = value.lastIndexOf('\n', selStart - 1) + 1;
  const line = value.slice(start, selStart);
  if (line.length < INDENT.length || line.trim() !== '') return null;
  const text = line.slice(INDENT.length) + key;
  return { start, end: selStart, text, selStart: start + text.length, selEnd: start + text.length };
}
