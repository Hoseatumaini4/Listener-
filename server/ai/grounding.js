// Checks AI output against the source speech. Anything that cannot be found is
// FLAGGED for the user to verify. This catches many invented names and numbers,
// but it cannot detect words the speech recogniser itself misheard.

const strip = (s) => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '');
export const normalize = (s) =>
  strip(s).toLowerCase().replace(/(\d)[, ](?=\d{3}\b)/g, '$1').replace(/[^\p{L}\p{N}.:%]+/gu, ' ').replace(/(?<!\d)[.:]|[.:](?!\d)/g, ' ').replace(/\s+/g, ' ').trim();

const SMALL = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALE = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };

// All number values present in a text, including simple English number words.
export function numbersIn(text) {
  const found = new Set();
  const t = strip(text).toLowerCase().replace(/(\d),(?=\d{3}\b)/g, '$1');
  for (const m of t.matchAll(/\d+(?:\.\d+)?/g)) found.add(String(Number(m[0])));
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(thousand|million|billion|trillion)\b/g)) found.add(String(Number(m[1]) * SCALE[m[2]]));
  let total = 0, current = 0, active = false;
  const flush = () => { if (active) found.add(String(total + current)); total = 0; current = 0; active = false; };
  const words = t.split(/[^a-z0-9.]+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w in SMALL) {
      if (active && !(current % 100 === 0 || (current % 10 === 0 && current % 100 >= 20 && SMALL[w] < 10))) flush();
      current += SMALL[w]; active = true;
    } else if (w in TENS) {
      if (active && current % 100 !== 0) {
        // "nineteen ninety" style years
        if (current >= 10 && current < 100) { current *= 100; } else flush();
      }
      current += TENS[w]; active = true;
    } else if (w === 'hundred' && active) current *= 100;
    else if (w in SCALE && active) { total += current * SCALE[w]; current = 0; }
    else if (!(w === 'and' && active)) flush();
  }
  flush();
  return found;
}

export function unsupportedNumbers(text, source, sourceNumbers = numbersIn(source)) {
  const t = String(text).replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/^\s*\d+[.)]\s+/, '');
  const bad = [];
  for (const m of t.matchAll(/\d+(?:\.\d+)?/g)) if (!sourceNumbers.has(String(Number(m[0])))) bad.push(m[0]);
  return [...new Set(bad)];
}

export function appearsIn(phrase, normalizedSource) {
  const p = normalize(phrase);
  if (!p) return true;
  return ` ${normalizedSource} `.includes(` ${p} `);
}

// Capitalised words inside a sentence, and acronyms, that never occur in the speech.
export function unsupportedNames(text, normalizedSource) {
  const vocab = new Set(normalizedSource.split(' '));
  const bad = [];
  for (const sentence of String(text).split(/(?<=[.!?:])\s+|\n+/)) {
    const words = sentence.match(/[\p{L}][\p{L}\p{M}'’-]*/gu) || [];
    words.forEach((word, i) => {
      const acronym = /^\p{Lu}{2,}s?$/u.test(word);
      const proper = i > 0 && /^\p{Lu}\p{Ll}/u.test(word);
      if (!acronym && !proper) return;
      const parts = normalize(word.replace(/['’]s$/, '')).split(' ');
      const known = parts.every((p) => vocab.has(p) || vocab.has(`${p}s`) || vocab.has(p.replace(/s$/, '')));
      if (!known) bad.push(word.replace(/['’]s$/, ''));
    });
  }
  return [...new Set(bad)];
}

export function createChecker(sourceText) {
  const norm = normalize(sourceText);
  const nums = numbersIn(sourceText);
  return {
    flags: (text) => [...new Set([...unsupportedNumbers(text, sourceText, nums), ...unsupportedNames(text, norm)])],
    supports: (phrase) => appearsIn(phrase, norm) && unsupportedNumbers(phrase, sourceText, nums).length === 0,
  };
}
