// Recorded clips: one letter with one short vowel (بَ بِ بُ), and one letter with sukūn after its carrier (أَبْ).
// Everything else uses speech synthesis. Clips are numbered in alphabet order.
const LETTERS = 'ابتثجحخدذرزسشصضطظعغفقكلمنوهي';
const HAMZAH = 'أإء';
const VOWELS = { '\u064E': 'a', '\u0650': 'i', '\u064F': 'u' };
const CARRIERS = { '\u064E': 'أ', '\u0650': 'إ', '\u064F': 'أ' };
const SUKUN = '\u0652';

// Alif takes no sukūn; wāw and yāʾ are recorded after fatḥah only (aw, ay), since uu and ii are long vowels.
const hasSukunClip = (number, vowel) => number > 1 && (vowel === 'a' || (number !== 26 && number !== 28));
export const clipPath = (number, vowel, sukun = false) => `audio/letters/${String(number).padStart(2, '0')}-${vowel}${sukun ? '-sukun' : ''}.mp3`;
export const CLIPS = [...LETTERS].flatMap((_, i) => Object.values(VOWELS).flatMap(vowel =>
  [clipPath(i + 1, vowel), ...(hasSukunClip(i + 1, vowel) ? [clipPath(i + 1, vowel, true)] : [])]));

// The clip for a text whose only Arabic is one of the two syllable shapes above; otherwise null.
export function clipFor(text) {
  const runs = String(text).normalize('NFC').replace(/[\u0640\u060C\u061B\u061F]/g, '').match(/[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]+/g);
  if (runs?.length !== 1) return null;
  const word = runs[0];
  if (word.length === 2) {
    const [letter, mark] = word;
    const number = HAMZAH.includes(letter) ? 1 : LETTERS.indexOf(letter) + 1;
    return number && VOWELS[mark] ? clipPath(number, VOWELS[mark]) : null;
  }
  if (word.length !== 4) return null;
  const [carrier, mark, letter, sukun] = word, vowel = VOWELS[mark], number = LETTERS.indexOf(letter) + 1;
  return vowel && CARRIERS[mark] === carrier && sukun === SUKUN && hasSukunClip(number, vowel) ? clipPath(number, vowel, true) : null;
}
