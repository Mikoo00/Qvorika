const english = document.documentElement.lang === 'en' ? (await import('./en.js')).default : {};

const fragments = /[А-Яа-яЁё][^<>"'=\r\n]*/gu;

export function translate(value, language) {
  if (language !== 'en' || typeof value !== 'string') return value;
  return value.replace(fragments, (fragment) => {
    const phrase = fragment.trimEnd();
    return (english[phrase] ?? phrase) + fragment.slice(phrase.length);
  });
}

export const t = (value) => translate(value, document.documentElement.lang);

// Translate authored interface literals. Values inserted into a template retain their original wording.
export function l(parts, ...values) {
  return parts.reduce((result, part, index) => result + t(part) + (index < values.length ? String(values[index]) : ''), '');
}

export function apiError(message) {
  if (typeof message !== 'string') return t('Не удалось выполнить действие.');
  if (document.documentElement.lang !== 'en') return message;
  const known = english[message];
  if (known) return known;
  const key = /^Проверьте ключ ответа и число пропусков в вопросе (\d+)\.$/.exec(message);
  if (key) return `Check the answer key and number of blanks in question ${key[1]}.`;
  const question = /^Заполните вопрос (\d+), варианты и ключ ответа\.$/.exec(message);
  if (question) return `Complete question ${question[1]}, its choices, and the answer key.`;
  const multiple = /^В вопросе (\d+) отметьте как минимум два правильных варианта\.$/.exec(message);
  return multiple ? `Mark at least two correct choices for question ${multiple[1]}.` : t('Не удалось выполнить действие.');
}
