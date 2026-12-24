export const emptyProgress = () => ({ boxes: {}, mistakes: {}, history: [] });
export function inScope(chapters, { mode, from = 1, to }) {
  const start = Math.min(from, to), end = Math.max(from, to);
  return chapters.filter(c => mode === 'range' ? start <= c.chapter && c.chapter <= end : c.chapter === to);
}
export function shuffle(items, random = Math.random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
export function record(progress, id, correct, card = false, now = Date.now()) {
  if (card) {
    const box = correct ? Math.min(5, (progress.boxes[id]?.box || 1) + 1) : 1;
    progress.boxes[id] = { box, due: now + [0, 0, 1, 3, 7, 14][box] * 86400000 };
  }
  if (!correct) progress.mistakes[id] = 0;
  else if (id in progress.mistakes) {
    progress.mistakes[id]++;
    if (progress.mistakes[id] >= 2) delete progress.mistakes[id];
  }
  return progress;
}
export function orderCards(cards, progress, now = Date.now(), random = Math.random) {
  return shuffle(cards, random).sort((a, b) => {
    const x = progress.boxes[a.id] || { box: 1, due: 0 };
    const y = progress.boxes[b.id] || { box: 1, due: 0 };
    return Number(x.due > now) - Number(y.due > now) || x.box - y.box;
  });
}
export function validateProgress(p) {
  const object = x => x && typeof x === 'object' && !Array.isArray(x);
  if (!object(p) || !object(p.boxes) || !object(p.mistakes) || !Array.isArray(p.history)) return false;
  const id = s => /^ch\d{2}-[cq]\d{3}$/.test(s);
  return Object.entries(p.boxes).every(([k,v]) => id(k) && object(v) && Number.isInteger(v.box) && v.box >= 1 && v.box <= 5 && Number.isFinite(v.due) && v.due >= 0)
    && Object.entries(p.mistakes).every(([k,v]) => id(k) && (v === 0 || v === 1))
    && p.history.every(v => object(v) && validScore(v) && Number.isFinite(v.at))
    && (p.best === undefined || (object(p.best) && Object.entries(p.best).every(([k,v]) => /^\d{1,2}$/.test(k) && object(v) && validScore(v))));
}
const validScore = v => Number.isInteger(v.score) && Number.isInteger(v.total) && v.total > 0 && v.score >= 0 && v.score <= v.total;
export function mergeProgress(a, b) {
  const merged = { boxes: { ...a.boxes, ...b.boxes }, mistakes: { ...a.mistakes, ...b.mistakes }, history: [...a.history, ...b.history].sort((x,y) => x.at-y.at).slice(-20) };
  if (a.best || b.best) merged.best = Object.entries(b.best || {}).reduce((best, [chapter, score]) => keepBest(best, chapter, score), { ...a.best });
  return merged;
}
function keepBest(best, chapter, { score, total }) {
  const old = best[chapter];
  if (!old || score / total > old.score / old.total) best[chapter] = { score, total };
  return best;
}
export const chapterOf = item => Number(/^ch(\d{2})-/.exec(item.id)?.[1]);
// A card counts as learned once it has moved past box 1 (answered Good and not Again since).
export const cardsLearned = (chapter, progress) => chapter.cards.filter(c => (progress.boxes[c.id]?.box || 1) >= 2).length;
// Even mix over all chapters; a remainder goes to randomly chosen chapters.
export function finalTest(chapters, total = 40, random = Math.random) {
  const pools = shuffle(chapters.filter(c => c.quiz.length), random);
  const share = Math.floor(total / pools.length), extra = total % pools.length;
  return shuffle(pools.flatMap((c, i) => shuffle(c.quiz, random).slice(0, share + (i < extra ? 1 : 0))), random);
}
export function chapterScores(items, missed) {
  const wrong = new Set(missed.map(x => x.id)), byChapter = new Map();
  for (const item of items) {
    const n = chapterOf(item), row = byChapter.get(n) || { chapter: n, score: 0, total: 0 };
    row.total++; if (!wrong.has(item.id)) row.score++; byChapter.set(n, row);
  }
  return [...byChapter.values()].sort((a, b) => a.chapter - b.chapter);
}
// A run only counts towards a chapter's best score if it asked at least 5 of its questions (or all of them).
export function recordBest(progress, scores, poolSizes) {
  for (const row of scores) {
    if (row.total >= Math.min(5, poolSizes[row.chapter] ?? 5)) progress.best = keepBest(progress.best || {}, String(row.chapter), row);
  }
  return progress;
}
