const LETTER_PATTERN = /\p{L}/u;
const LATIN_LETTER_PATTERN = /\p{Script=Latin}/u;
const HAN_PATTERN = /\p{Script=Han}/u;

export function containsHan(value: string): boolean {
  return HAN_PATTERN.test(value);
}

function comparable(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function letterCounts(value: string) {
  let letters = 0;
  let nonLatin = 0;
  let han = 0;
  for (const character of value) {
    if (!LETTER_PATTERN.test(character)) continue;
    letters += 1;
    if (LATIN_LETTER_PATTERN.test(character)) continue;
    nonLatin += 1;
    if (containsHan(character)) han += 1;
  }
  return { letters, nonLatin, han };
}

export function isUsefulChineseTranslation(source: string, translation: string): boolean {
  if (!translation.trim()) return false;
  if (containsHan(translation)) return true;
  // Links, handles, and placeholders can legitimately be the entire selection.
  const prose = source.replace(/(?:^|\s)(?:(?:https?:\/\/|www\.)\S+|[^\s@]*@\S+)|\{[^{}]*\}/gi, '');
  return !LETTER_PATTERN.test(prose) && source.trim() === translation.trim();
}

export function isUsefulEnglishTranslation(source: string, translation: string): boolean {
  const sourceValue = source.trim();
  const translatedValue = translation.trim();
  if (!translatedValue) return false;

  const sourceCounts = letterCounts(sourceValue);
  if (sourceCounts.nonLatin < 2 && sourceCounts.han === 0) return true;
  if (comparable(sourceValue) === comparable(translatedValue)) return false;

  const translatedCounts = letterCounts(translatedValue);
  // One Han character can be an entire label. Long Latin brand names can also
  // hide an untranslated label from the overall non-Latin ratio below.
  if (sourceCounts.han > 0 && translatedCounts.han >= sourceCounts.han) return false;
  return (
    translatedCounts.letters > 0 &&
    translatedCounts.nonLatin / translatedCounts.letters <= 0.35
  );
}
