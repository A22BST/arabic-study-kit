// Recorded clips for one letter with one short vowel (بَ بِ بُ). Everything else uses speech synthesis.
// Clips are numbered in alphabet order. أ إ ء share the alif clips: all four are the hamzah sound.
const LETTERS = 'ابتثجحخدذرزسشصضطظعغفقكلمنوهي';
const HAMZAH = 'أإء';
const VOWELS = { '\u064E': 'a', '\u0650': 'i', '\u064F': 'u' };

export const clipPath = (number, vowel) => `audio/letters/${String(number).padStart(2, '0')}-${vowel}.mp3`;
export const CLIPS = [...LETTERS].flatMap((_, i) => Object.values(VOWELS).map(vowel => clipPath(i + 1, vowel)));

// The clip for a text whose only Arabic is a single letter plus fatḥah, kasrah or ḍammah; otherwise null.
export function clipFor(text) {
  const runs = String(text).normalize('NFC').replace(/[\u0640\u060C\u061B\u061F]/g, '').match(/[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]+/g);
  if (runs?.length !== 1 || runs[0].length !== 2) return null;
  const [letter, mark] = runs[0];
  const number = HAMZAH.includes(letter) ? 1 : LETTERS.indexOf(letter) + 1;
  return number && VOWELS[mark] ? clipPath(number, VOWELS[mark]) : null;
}
