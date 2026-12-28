/**
 * Forgiving product search: capital and small letters are the same, and one letter wrong, missing,
 * extra or swapped still matches ("coler" and "coaler" find "cooler"). Used by the storefront search
 * suggestions and by the product list's search.
 */

const normalize = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
export const searchWords = (s: string) => normalize(s).split(' ').filter(Boolean);

/** Edit distance with swaps of two neighbouring letters counted as one edit; stops early above max. */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    // One letter replaced, or two neighbouring letters swapped.
    const diff: number[] = [];
    for (let i = 0; i < la; i++) if (a[i] !== b[i]) { diff.push(i); if (diff.length > 2) return false; }
    if (diff.length === 1) return true;
    return diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]];
  }
  // One letter added or missing.
  const [s, l] = la < lb ? [a, b] : [b, a];
  let i = 0, j = 0, skipped = false;
  while (i < s.length && j < l.length) {
    if (s[i] === l[j]) { i++; j++; continue; }
    if (skipped) return false;
    skipped = true; j++;
  }
  return true;
}

/**
 * How well one typed word matches one word of the product (0 = no match).
 * 4 the same word, 3 the word starts with it, 2 the word contains it, 1 off by one letter.
 */
function termScore(term: string, word: string): number {
  if (word === term) return 4;
  if (word.startsWith(term)) return 3;
  if (word.includes(term)) return 2;
  // Typos only from 3 letters on: with 1–2 letters every word would be "one letter off".
  if (term.length < 3) return 0;
  if (withinOneEdit(term, word)) return 1;
  // Still typing: compare with the start of the word, allowing the typed part to be one letter longer or shorter.
  for (const n of [term.length - 1, term.length, term.length + 1]) {
    if (n >= 3 && n < word.length && withinOneEdit(term, word.slice(0, n))) return 1;
  }
  return 0;
}

/**
 * Score of a product for the search text: every typed word must match some word of the product,
 * or the text must appear as it is (e.g. "ram" inside "RAM8GB"). 0 means no match.
 */
export function fuzzyScore(query: string, fields: (string | null | undefined)[]): number {
  const terms = searchWords(query);
  if (terms.length === 0) return 0;
  const text = normalize(fields.filter(Boolean).join(' '));
  const words = text.split(' ').filter(Boolean);
  const compact = text.replace(/ /g, '');
  let total = 0;
  for (const term of terms) {
    let best = 0;
    for (const w of words) { const sc = termScore(term, w); if (sc > best) best = sc; if (best === 4) break; }
    // The letters appear somewhere, even across words or inside a code like "RAM8GB".
    if (best === 0 && compact.includes(term)) best = 0.5;
    if (best === 0) return 0;
    total += best;
  }
  // Several words typed: products holding them in that order rank first.
  if (terms.length > 1 && compact.includes(terms.join(''))) total += 1;
  return total;
}
