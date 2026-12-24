import { t, setLanguage, applyStaticTexts, setStatus } from './i18n.js';
import { emptyProgress, inScope, shuffle, record, orderCards, validateProgress, mergeProgress, cardsLearned, finalTest, chapterScores, recordBest } from './logic.js';
import { clipFor } from './audio.js';
const $ = id => document.getElementById(id);
const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { setStatus($('backup-status'), 'storageUnavailable'); } };
const root = new URL(new URLSearchParams(location.search).get('root') || '../courses', location.href);
root.pathname = root.pathname.replace(/\/?$/, '/');
if (root.origin !== location.origin) throw new Error('Content root must be on this site.');
const outRoot = new URL('../out/', root);
let sheetChapter, pendingSection, finalRun = false;
let course, chapters = [], progress = emptyProgress(), mode = 'cards', queue = [], pos = 0, flipped = false, answered = false, score = 0, missed = [], voice;
let prefs = read('ask:selection') || {}, loadGeneration = 0;
const key = () => `ask:v1:${course.id}`;
const selection = () => ({ mode: $('scope').value, from: Number($('from').value), to: Number($('chapter').value) });
const scope = () => inScope(chapters, selection());
const pool = type => scope().flatMap(c => c[type]);
function el(tag, text, cls) { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; }
function button(text, action, cls) { const b = el('button', text, cls); b.type = 'button'; b.onclick = action; return b; }
// Content is always inserted as text nodes. Only the documented inline markup is parsed.
export function rich(target, value = '') {
  String(value).replaceAll('->', '→').split(/(\*\*.*?\*\*)/g).forEach(part => {
    const parent = part.startsWith('**') && part.endsWith('**') ? target.appendChild(el('strong')) : target;
    const text = parent === target ? part : part.slice(2,-2);
    text.split(/([\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]+)/g).forEach(run => {
      if (/[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/.test(run)) {
        const span = el('span', run); span.lang = 'ar'; span.dir = 'rtl'; parent.append(span);
      } else parent.append(document.createTextNode(run));
    });
  });
}
// One shared player, so a new clip stops the one before it.
const player = new Audio();
// Courses with letterAudio play a recording for a single letter with a short vowel, even without an Arabic voice.
const recording = text => course?.letterAudio ? clipFor(text) : null;
function clipButton(clip, label, cls) {
  const b = button(label, () => { window.speechSynthesis?.cancel(); player.src = clip; player.play().catch(() => {}); }, cls);
  b.dataset.clip = clip; return b;
}
function speaker(text) {
  const clip = recording(text);
  if (clip) return clipButton(clip, t('listen'), 'speak');
  const runs=String(text).match(/[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]+/g);
  if (!voice || !runs) return null;
  return button(t('listen'), () => {
    player.pause(); speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(runs.join(' ')); u.voice = voice; u.lang = voice.lang; speechSynthesis.speak(u);
  },'speak');
}
function textBlock(parent, text, cls) { if (!text) return; const p = el('p', undefined, cls); rich(p, text); const audio = speaker(text); if (audio) p.append(audio); parent.append(p); }
// Items cite a book page ("p. 88") or, in open courses, a lesson section ("lesson:<id>").
function sourceNote(parent, item) {
  const ref = /^lesson:([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(item.source || '');
  if (!ref) { textBlock(parent, item.source, 'meta'); return; }
  const n = Number(/^ch(\d{2})-/.exec(item.id)?.[1]);
  const section = chapters.find(c => c.chapter === n)?.lesson?.sections?.find(s => s.id === ref[1]);
  const link = button('', () => openLesson(n, ref[1]), 'lesson-link'); rich(link, t('lessonLink', { heading: section?.heading ?? ref[1] }));
  const p = el('p', undefined, 'meta'); p.append(link); parent.append(p);
}
function bilingual(parent, value) {
  if (value.en) textBlock(parent, value.en);
  if (value.ar) {
    textBlock(parent, value.ar);
  }
}
function updateVoices() { const previous = voice; voice = window.speechSynthesis?.getVoices().find(v => /^ar(?:-|$)/i.test(v.lang)); if (!!previous !== !!voice && course && !answered) render(); }
if (window.speechSynthesis) { speechSynthesis.addEventListener('voiceschanged', updateVoices); updateVoices(); }
function save() { write(key(), progress); stats(); }
function stats() {
  $('mistake-count').textContent = Object.keys(progress.mistakes).length;
  $('history').textContent = progress.history.length ? t('recentScores', { scores: progress.history.slice(-5).map(h => `${h.score}/${h.total}`).join(' · ') }) : t('progressSaved');
}
function remember() { prefs = { course: course.id, ...selection() }; write('ask:selection', prefs); }
function updateScope(changed) {
  if (Number($('from').value) > Number($('chapter').value)) {
    if (changed === 'from') $('chapter').value = $('from').value;
    else $('from').value = $('chapter').value;
  }
  const range = $('scope').value === 'range';
  $('from-label').hidden = !range;
  $('chapter-label').textContent = t(range ? 'to' : 'chapter');
}
function start() {
  if (!course) return;
  sheetChapter = Number($('scope').value === 'range' ? $('from').value : $('chapter').value);
  queue = mode === 'quiz' ? [] : orderCards(pool('cards'), progress);
  if (mode === 'mistakes') queue = orderCards([...pool('cards'), ...pool('quiz')].filter(x => x.id in progress.mistakes), progress);
  pos = 0; flipped = false; answered = false; score = 0; missed = []; finalRun = false; render();
}
function advance() { pos++; flipped = false; answered = false; render(); }
function render() {
  const area = $('study'); area.replaceChildren(); stats();
  document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  if (mode === 'start') { renderStart(area); return; }
  if (mode === 'learn') { renderLearn(area); return; }
  if (mode === 'read') { renderRead(area); return; }
  if (mode === 'sheet') { renderSheet(area); return; }
  if (mode === 'quiz' && !queue.length) {
    area.append(el('h2', t('testRecall'))); textBlock(area, t('quizCount', { n: pool('quiz').length }), 'subtle');
    const label = el('label', t('questions')); const select = el('select'); select.id = 'quiz-size';
    for (const [v,label2] of [['10','10'],['20','20'],['all',t('all')]]) { const o = el('option', label2); o.value = v; select.append(o); }
    label.append(select); area.append(label, button(t('startQuiz'), () => {
      queue = shuffle(pool('quiz')).slice(0, select.value === 'all' ? undefined : Number(select.value)).map(prepareQuiz);
      if (queue.length) render(); else textBlock(area, t('noQuizQuestions'));
    }, 'primary')); if (course.edition === 'open') finalTestOffer(area); return;
  }
  if (!queue.length) { area.append(el('h2', t(mode === 'mistakes' ? 'noMistakesTitle' : 'noCardsTitle'))); textBlock(area, t(mode === 'mistakes' ? 'noMistakesText' : 'noCardsText')); return; }
  if (pos >= queue.length) {
    area.append(el('h2', mode === 'quiz' ? t('score', { score, total: queue.length }) : t('sessionComplete')));
    if (mode === 'quiz' && finalRun) perChapter(area);
    if (missed.length) { textBlock(area, t('missedItems')); const list = el('ul'); for (const item of missed) { const li = el('li'); bilingual(li,item.prompt); textBlock(li, t('correctAnswer')); bilingual(li,item.options[item.correct]); textBlock(li,item.explanation); sourceNote(li,item); list.append(li); } area.append(list); }
    area.append(button(t(mode === 'mistakes' ? 'reviewMistakes' : 'anotherSession'), start, 'primary')); return;
  }
  const item = queue[pos];
  textBlock(area, `${pos+1} / ${queue.length}${mode === 'mistakes' ? t('mistakesReview') : ''}`, 'meta');
  const meter = el('progress'); meter.max = queue.length; meter.value = pos; meter.setAttribute('aria-label',t('sessionProgress')); area.append(meter);
  if (item.prompt) { renderQuiz(area, item.optionsShuffled ? item : prepareQuizInPlace(item)); return; }
  const counts = [1,2,3,4,5].map(n => t('boxN', { n, count: pool('cards').filter(c => (progress.boxes[c.id]?.box || 1) === n).length })).join(' · ');
  textBlock(area, counts, 'boxes');
  const face = el('div', undefined, 'card-face'); face.id = 'card'; face.tabIndex = 0; face.setAttribute('role', 'button'); face.setAttribute('aria-label', t(flipped ? 'cardBackAria' : 'cardFrontAria'));
  face.onclick = e => { if (!e.target.closest('button')) { flipped = !flipped; render(); } };
  face.onkeydown = e => { if ((e.key === ' ' || e.key === 'Enter') && e.target === face) { e.preventDefault(); flipped = !flipped; render(); $('card')?.focus(); } };
  bilingual(face, flipped ? item.back : item.front);
  if (flipped) textBlock(face, item.translit, 'translit');
  area.append(face); if (flipped) sourceNote(area, item); else textBlock(area, t('tapReveal'), 'meta');
  if (flipped) { const actions = el('div', undefined, 'actions'); for (const [name,correct] of [[t('again'),false],[t('good'),true]]) actions.append(button(name, () => { record(progress,item.id,correct,true); save(); advance(); }, correct ? 'good' : 'again')); area.append(actions); }
}
// Learn mode (open courses): lesson text of one chapter, built from DOM nodes and textContent only.
const arr = (value) => Array.isArray(value) ? value : [];
function richEl(tag, text, cls) { const e = el(tag, undefined, cls); rich(e, text); return e; }
function arabicLine(parent, item) {
  if (!item.ar && !item.arFrom) return;
  const line = el('div', undefined, 'card-ar');
  if (item.arFrom) { const from = el('span'); rich(from, item.arFrom); line.append(from); if (item.ar) line.append(el('span', '→', 'arrow')); }
  if (item.ar) { const to = el('span'); rich(to, item.ar); line.append(to); }
  const audio = speaker(item.ar || item.arFrom); if (audio) line.append(audio);
  parent.append(line);
}
function renderCards(parent, block) {
  const grid = el('div', undefined, 'lesson-cards'); grid.dataset.columns = [2, 3, 4].includes(block.columns) ? block.columns : 3;
  for (const item of arr(block.items)) {
    const card = el('div', undefined, 'lesson-card');
    if (item.title) card.append(richEl('p', item.title, 'card-title'));
    if (item.kicker) card.append(richEl('p', item.kicker, 'card-kicker'));
    arabicLine(card, item);
    if (item.translit) card.append(el('p', item.translit, 'translit'));
    textBlock(card, item.caption, 'card-caption'); textBlock(card, item.note, 'card-note');
    const rows = arr(item.rows);
    if (rows.length) {
      const box = el('div', undefined, 'card-rows');
      for (const r of rows) {
        const row = el('div', undefined, 'card-row'); textBlock(row, r.label, 'row-label'); arabicLine(row, r);
        if (r.translit) row.append(el('p', r.translit, 'translit')); box.append(row);
      }
      card.append(box);
    }
    grid.append(card);
  }
  parent.append(grid);
}
function renderTable(parent, block) {
  const wrap = el('div', undefined, 'table-scroll'); wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', t('tableAria'));
  const table = el('table', undefined, [block.compact ? 'compact' : '', block.bigFirst ? 'bigfirst' : ''].filter(Boolean).join(' ')); const cols = arr(block.columns);
  table.style.setProperty('--cols', Math.max(cols.length, 1));
  if (cols.length) { const tr = el('tr'); for (const c of cols) { const th = el('th'); th.scope = 'col'; rich(th, c); tr.append(th); } const head = el('thead'); head.append(tr); table.append(head); }
  const body = el('tbody');
  for (const r of arr(block.rows)) { const tr = el('tr'); for (const c of arr(r)) {
    const td = el('td'), clip = recording(c);
    // In a "tap" table the syllable itself is the button.
    if (clip && block.tap) { const b = clipButton(clip, '', 'tap'); rich(b, c); td.append(b); }
    // Letter names get no extra button in ordinary tables: the form tables would have one on nearly every cell.
    else { rich(td, c); if (clip && !clip.endsWith('-name.mp3')) td.append(speaker(c)); }
    tr.append(td);
  } body.append(tr); }
  table.append(body); wrap.append(table); parent.append(wrap);
}
function renderCallout(parent, block) {
  const tone = ['info', 'tip', 'warn'].includes(block.tone) ? block.tone : 'info';
  const box = el('div', undefined, `callout callout-${tone}`); box.setAttribute('role', 'note');
  if (block.title) box.append(richEl('p', block.title, 'callout-title'));
  textBlock(box, block.text); parent.append(box);
}
function renderSteps(parent, block) {
  const steps = el('ol', undefined, 'lesson-steps');
  for (const item of arr(block.items)) { const li = el('li'); if (item.title) li.append(richEl('p', item.title, 'step-title')); textBlock(li, item.text, 'step-text'); steps.append(li); }
  parent.append(steps);
}
function renderBlock(parent, block) {
  switch (block?.type) {
    case 'cards': return renderCards(parent, block);
    case 'table': return renderTable(parent, block);
    case 'callout': return renderCallout(parent, block);
    case 'steps': return renderSteps(parent, block);
    case 'text': return textBlock(parent, block.text, 'lesson-text');
  }
}
function renderLearn(area) {
  chapterChooser(area, t('lessonChapter'));
  const data = chapters.find(c => c.chapter === sheetChapter);
  const title = data?.title ?? course.chapters.find(c => c.n === sheetChapter)?.title ?? '';
  const article = el('article', undefined, 'lesson');
  article.append(richEl('h2', t('chapterTitle', { n: sheetChapter, title }), 'lesson-title'));
  if (!data?.lesson) { textBlock(article, t('noLesson'), 'subtle'); area.append(article); return; }
  const lesson = data.lesson;
  textBlock(article, lesson.intro, 'lesson-intro');
  for (const s of arr(lesson.sections)) {
    const section = el('section', undefined, 'lesson-section'); section.id = `lesson-${s.id}`; section.tabIndex = -1;
    section.append(richEl('h2', s.heading));
    for (const block of arr(s.blocks)) renderBlock(section, block);
    article.append(section);
  }
  const recap = arr(lesson.recap);
  if (recap.length) {
    const section = el('section', undefined, 'lesson-section lesson-recap'); section.append(el('h2', t('recap')));
    const ul = el('ul'); for (const line of recap) { const li = el('li'); rich(li, line); const audio = speaker(line); if (audio) li.append(audio); ul.append(li); }
    section.append(ul); article.append(section);
  }
  area.append(article);
  if (chapters.find(c => c.chapter === sheetChapter)?.reading) area.append(button(t('nextRead'), () => goTo('read'), 'primary next-step'));
  if (pendingSection) { const target = document.getElementById(`lesson-${pendingSection}`); pendingSection = null; if (target) { target.scrollIntoView(); target.focus({ preventScroll: true }); } }
}
function openLesson(n, sectionId) { sheetChapter = n; pendingSection = sectionId; mode = 'learn'; render(); }
// Moves on to another study step of the chapter currently shown.
function goTo(next, chapter = sheetChapter) {
  $('scope').value = 'single'; $('chapter').value = String(chapter); updateScope(); remember();
  mode = next; start(); $('study').scrollIntoView();
}
// Overview of an open course: what it covers, how to study it, a plan and progress per chapter.
function renderStart(area) {
  const info = course.start || {};
  area.append(el('h2', t('startTitle')));
  textBlock(area, info.about, 'lesson-intro');
  area.append(button(t('beginChapter'), () => goTo('learn', course.chapters[0].n), 'primary wide'));
  area.append(el('h2', t('howToTitle'), 'sub'));
  const how = el('ol', undefined, 'how-list');
  for (const key of ['howLearn', 'howRead', 'howCards', 'howQuiz', 'howSheet']) how.append(el('li', t(key)));
  area.append(how);
  if (arr(info.plan).length) {
    area.append(el('h2', t('planTitle'), 'sub'));
    const plan = el('ul', undefined, 'plan-list');
    for (const step of info.plan) {
      const li = el('li'), chapter = course.chapters.find(c => c.n === step.chapter);
      const head = el('p'); head.append(el('strong', t('planDay', { days: step.days })));
      if (chapter) rich(head, ` · ${t('chapterTitle', { n: chapter.n, title: chapter.title })}`);
      li.append(head); textBlock(li, step.tip, 'subtle'); plan.append(li);
    }
    area.append(plan); textBlock(area, info.daily);
  }
  area.append(el('h2', t('chapterProgress'), 'sub'));
  const list = el('ul', undefined, 'progress-list');
  for (const ch of course.chapters) {
    const data = chapters.find(c => c.chapter === ch.n); if (!data) continue;
    const li = el('li'), learned = cardsLearned(data, progress), best = progress.best?.[ch.n];
    li.append(richEl('p', t('chapterTitle', { n: ch.n, title: ch.title }), 'progress-title'));
    const meter = el('progress'); meter.max = data.cards.length || 1; meter.value = learned; meter.setAttribute('aria-hidden', 'true'); li.append(meter);
    li.append(el('p', `${t('cardsLearned', { n: learned, total: data.cards.length })} · ${best ? t('quizBest', { percent: Math.round(100 * best.score / best.total) }) : t('quizNone')}`, 'meta'));
    li.append(button(t('openChapter', { n: ch.n }), () => goTo('learn', ch.n), 'lesson-link'));
    list.append(li);
  }
  area.append(list);
}
// Reading practice: Arabic first, tap to reveal transliteration and meaning.
function renderRead(area) {
  chapterChooser(area, t('readChapter'));
  const data = chapters.find(c => c.chapter === sheetChapter);
  area.append(el('h2', t('readTitle', { n: sheetChapter })));
  if (!data?.reading?.length) { textBlock(area, t('noReading'), 'subtle'); return; }
  textBlock(area, t('readHint'), 'subtle'); textBlock(area, data.readingNote, 'subtle');
  const list = el('ol', undefined, 'read-list');
  data.reading.forEach(item => {
    const li = el('li'), answer = el('div', undefined, 'read-answer'); answer.hidden = true; answer.id = item.id;
    const word = button('', () => { answer.hidden = !answer.hidden; word.setAttribute('aria-expanded', String(!answer.hidden)); }, 'read-word');
    rich(word, item.ar); word.setAttribute('aria-expanded', 'false'); word.setAttribute('aria-controls', item.id);
    answer.append(el('p', item.translit, 'translit'));
    textBlock(answer, item.en, 'read-meaning');
    if (item.letters) answer.append(el('p', t('letters', { letters: item.letters }), 'meta'));
    if (item.full) { const full = el('p', undefined, 'read-full'); full.append(el('span', t('withMarks') + ' ', 'meta')); rich(full, item.full); answer.append(full); }
    const audio = speaker(item.full || item.ar); if (audio) answer.append(audio);
    li.append(word, answer); list.append(li);
  });
  area.append(list, button(t('nextCards'), () => goTo('cards'), 'primary next-step'));
}
function finalTestOffer(area) {
  const box = el('div', undefined, 'final-test'), size = finalTest(chapters).length;
  box.append(el('h3', t('finalTitle')));
  textBlock(box, t('finalText', { n: size, chapters: chapters.length }), 'subtle');
  box.append(button(t('startFinal'), () => { queue = finalTest(chapters).map(prepareQuiz); finalRun = true; pos = 0; answered = false; score = 0; missed = []; render(); }, 'primary'));
  area.append(box);
}
function perChapter(area) {
  const rows = chapterScores(queue, missed);
  area.append(el('h2', t('perChapter'), 'sub'));
  const list = el('ul', undefined, 'score-list');
  for (const row of rows) {
    const weak = row.score / row.total < 0.8, li = el('li', undefined, weak ? 'weak' : 'strong');
    li.append(el('p', t('chapterScore', { n: row.chapter, score: row.score, total: row.total })));
    if (weak) li.append(button(t('repeatThis'), () => goTo('learn', row.chapter), 'lesson-link'));
    list.append(li);
  }
  area.append(list);
  if (rows.every(row => row.score / row.total >= 0.8)) textBlock(area, t('allGood'));
}
function openSheet(image) {
  const dialog = el('dialog', undefined, 'sheet-overlay');
  dialog.setAttribute('aria-label', image.alt);
  const close = button(t('close'), () => dialog.close(), 'sheet-close');
  const scroller = el('div', undefined, 'sheet-scroll'); scroller.tabIndex = 0;
  scroller.setAttribute('aria-label', t('zoomAria'));
  const full = el('img'); full.src = image.src; full.alt = image.alt;
  scroller.append(full); dialog.append(close, scroller); document.body.append(dialog);
  dialog.addEventListener('close', () => { dialog.remove(); image.closest('button')?.focus(); }, { once: true });
  dialog.showModal(); close.focus();
}
function chapterChooser(area, label) {
  if ($('scope').value !== 'range') return;
  const row = el('div', undefined, 'sheet-chapters'); row.setAttribute('role', 'group'); row.setAttribute('aria-label', label);
  for (const ch of course.chapters.filter(c => c.n >= Number($('from').value) && c.n <= Number($('chapter').value))) {
    const b = button(String(ch.n), () => { sheetChapter = ch.n; render(); });
    b.setAttribute('aria-label', t('chapterN', { n: ch.n })); b.setAttribute('aria-pressed', String(ch.n === sheetChapter)); row.append(b);
  }
  area.append(row);
}
function renderSheet(area) {
  chapterChooser(area, t('sheetChapter'));
  area.append(el('h2', t('sheetHeading', { n: sheetChapter })));
  const prefix = new URL(`${course.id}/ch${String(sheetChapter).padStart(2,'0')}`, outRoot);
  const pages = el('div', undefined, 'sheet-pages');
  const unavailable = () => {
    const message = el('p', t(navigator.onLine ? 'sheetUnavailable' : 'sheetUnavailableOffline'));
    message.setAttribute('role', 'status'); pages.replaceChildren(message);
  };
  for (const n of [1, 2]) {
    const image = el('img'); image.alt = t('sheetPageAlt', { n: sheetChapter, page: n });
    if (n === 2) image.loading = 'lazy';
    image.onerror = unavailable;
    image.src = new URL(`${course.id}/web/ch${String(sheetChapter).padStart(2,'0')}-p${n}.webp`, outRoot);
    const zoom = button('', () => openSheet(image), 'sheet-page');
    zoom.setAttribute('aria-label', t('enlarge', { alt: image.alt })); zoom.append(image); pages.append(zoom);
  }
  const pdf = el('a', t('openPdf')); pdf.href = `${prefix}.pdf`; pdf.target = '_blank'; pdf.rel = 'noopener'; pdf.hidden = !navigator.onLine;
  area.append(pages, pdf);
  if (chapters.find(c => c.chapter === sheetChapter)?.worksheet) {
    // Precached by the service worker, so the link stays available offline.
    const extra = el('a', t('worksheetPdf'), 'button worksheet-link'); extra.href = `${prefix}-worksheet.pdf`; extra.target = '_blank'; extra.rel = 'noopener'; area.append(extra);
  }
}
for (const event of ['online', 'offline']) window.addEventListener(event, () => { if (course && mode === 'sheet') render(); });
function prepareQuiz(item) { return { ...item, optionsShuffled: shuffle(item.options.map((value,index) => ({ value, correct: index === item.correct }))) }; }
function prepareQuizInPlace(item) { item.optionsShuffled = prepareQuiz(item).optionsShuffled; return item; }
function renderQuiz(area,item) {
  const prompt = el('div', undefined, 'quiz-prompt'); bilingual(prompt,item.prompt); area.append(prompt);
  const options = el('div', undefined, 'options');
  item.optionsShuffled.forEach((option,index) => {
    const b = button('', () => {
      if (answered) return; answered = true; record(progress,item.id,option.correct); if (option.correct) score++; else missed.push(item);
      if (mode === 'quiz' && pos === queue.length-1) {
        progress.history = [...progress.history,{score,total:queue.length,at:Date.now()}].slice(-20);
        recordBest(progress, chapterScores(queue, missed), Object.fromEntries(chapters.map(c => [c.chapter, c.quiz.length])));
      }
      save();
      [...options.querySelectorAll('.option')].forEach((node,i) => { node.disabled = true; if (item.optionsShuffled[i].correct) node.classList.add('correct'); else if (i === index) node.classList.add('incorrect'); });
      const feedback = el('div',undefined,option.correct ? 'feedback' : 'feedback feedback-bad'); feedback.setAttribute('role','status'); textBlock(feedback,t(option.correct ? 'correct' : 'incorrect')); textBlock(feedback,item.explanation); sourceNote(feedback,item); area.append(feedback,button(t('next'),advance,'primary'));
    },'option');
    // Options contain text spans only, avoiding nested interactive controls.
    if (option.value.en) rich(b,option.value.en);
    if (option.value.ar) { b.append(el('br')); rich(b,option.value.ar); }
    const row=el('div'); row.append(b); const audio=speaker([option.value.en,option.value.ar].filter(Boolean).join(' ')); if(audio) row.append(audio); options.append(row);
  }); area.append(options);
}
async function json(url) { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }
function error(file,e) { textBlock($('errors'),t('errCouldNotLoad', { file, message: e.message })); }
async function loadCourse(id) {
  const generation = ++loadGeneration;
  setStatus($('loading'),'loading'); $('errors').replaceChildren(); $('study').replaceChildren();
  try {
    const metadata = await json(new URL(`${id}/course.json`,root));
    if (generation !== loadGeneration) return;
    if (metadata.id !== id || !Array.isArray(metadata.chapters)) throw new Error(t('errInvalidCourse'));
    course = metadata; setLanguage(course.language); applyStaticTexts(); theme(read('ask:theme'));
    const stored = read(key()); progress = validateProgress(stored) ? stored : emptyProgress();
    const results = await Promise.all(course.chapters.map(async c => {
      const file = `${id}/ch${String(c.n).padStart(2,'0')}.json`;
      try { const data = await json(new URL(file,root)); if (!validChapter(data,c.n)) throw new Error(t('errInvalidChapter')); return data; } catch(e) { if (generation === loadGeneration) error(file,e); return null; }
    }));
    if (generation !== loadGeneration) return;
    chapters = results.filter(Boolean);
    for (const id of ['from', 'chapter']) {
      $(id).replaceChildren();
      for (const c of course.chapters) { const o = el('option',`${c.n}. ${c.title}`); o.value = c.n; $(id).append(o); }
      const saved = id === 'from' ? (prefs.from ?? 1) : (prefs.to ?? prefs.chapter);
      if ([...$(id).options].some(o => o.value === String(saved))) $(id).value = saved;
    }
    $('scope').value = prefs.mode === 'range' || prefs.scope === 'cumulative' ? 'range' : 'single';
    updateScope();
    $('course-title').replaceChildren(); rich($('course-title'),course.title); setStatus($('loading'));
    setEdition(); remember(); start();
  } catch(e) { if (generation === loadGeneration) { error(`${id}/course.json`,e); setStatus($('loading'),'chooseCourse'); } }
}
// Open (no-book) courses get Learn and Read steps and a Start screen (shown on the first visit),
// start in Learn afterwards, and show their own credit line.
function setEdition() {
  const open = course.edition === 'open';
  for (const name of ['learn', 'read']) document.querySelector(`[data-mode=${name}]`)?.remove();
  $('start-here').hidden = !open;
  if (open) {
    const [learn, readStep] = ['learn', 'read'].map(name => { const b = el('button', t(name)); b.type = 'button'; b.dataset.mode = name; b.dataset.i18n = name; return b; });
    document.querySelector('nav').prepend(learn, readStep);
    const seen = `ask:started:${course.id}`;
    mode = read(seen) ? 'learn' : 'start'; write(seen, true);
  } else if (['learn', 'read', 'start'].includes(mode)) mode = 'cards';
  const credit = $('credit'); credit.textContent = open ? (typeof course.credit === 'string' ? course.credit : '') : t('creditBook');
  credit.hidden = !credit.textContent;
}
function validChapter(data,n) {
  const bilingual = value => value && typeof value === 'object' && ['ar','en'].every(k => value[k] === undefined || typeof value[k] === 'string') && Boolean(value.ar || value.en);
  // Source is a book page ("p. 88") or, in open courses, "lesson:<section-id>".
  const source = s => typeof s === 'string' && (!s.startsWith('lesson:') || /^lesson:[a-z0-9]+(-[a-z0-9]+)*$/.test(s));
  const item = (x,kind) => x && new RegExp(`^ch${String(n).padStart(2,'0')}-${kind}\\d{3}$`).test(x.id) && source(x.source);
  const lesson = l => l === undefined || (l && typeof l === 'object' && typeof l.intro === 'string' && Array.isArray(l.sections) && Array.isArray(l.recap)
    && l.recap.every(r => typeof r === 'string') && l.sections.every(s => s && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s.id) && typeof s.heading === 'string' && Array.isArray(s.blocks) && s.blocks.every(b => b && typeof b === 'object')));
  const reading = r => r === undefined || (Array.isArray(r) && r.every(x => x && [x.id, x.ar, x.translit, x.en].every(v => typeof v === 'string')));
  return data && data.chapter === n && lesson(data.lesson) && reading(data.reading) && Array.isArray(data.cards) && Array.isArray(data.quiz)
    && data.cards.every(x => item(x,'c') && bilingual(x.front) && bilingual(x.back))
    && data.quiz.every(x => item(x,'q') && bilingual(x.prompt) && Array.isArray(x.options) && x.options.length >= 3 && x.options.every(bilingual) && Number.isInteger(x.correct) && x.correct >= 0 && x.correct < x.options.length && typeof x.explanation === 'string');
}
for (const id of ['scope', 'from', 'chapter']) $(id).onchange = () => { updateScope(id); remember(); start(); };
$('course').onchange = () => loadCourse($('course').value);
$('start-here').onclick = () => { if (course) { mode = 'start'; start(); } };
document.querySelector('nav').onclick = e => { const b = e.target.closest('[data-mode]'); if (b) { mode = b.dataset.mode; start(); } };
function theme(value) { if (value) document.documentElement.dataset.theme = value; const dark = value ? value === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches; $('theme').textContent = t(dark ? 'lightMode' : 'darkMode'); $('theme').setAttribute('aria-pressed',String(dark)); }
theme(read('ask:theme'));
$('theme').onclick = () => { const next = $('theme').getAttribute('aria-pressed') === 'true' ? 'light' : 'dark'; theme(next); write('ask:theme',next); };
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', () => theme(read('ask:theme')));
$('export').onclick = () => {
  if (!course) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify({version:1,courseId:course.id,progress},null,2)],{type:'application/json'}));
  const a = el('a'); a.href = url; a.download = `arabic-study-${course.id}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
};
$('import').onchange = async () => {
  try {
    if (!course) throw new Error(t('errLoadCourseFirst'));
    const file = $('import').files[0]; if (!file) return; if (file.size > 5000000) throw new Error(t('errBackupTooLarge'));
    const data = JSON.parse(await file.text());
    if (data.version !== 1 || data.courseId !== course.id || !validateProgress(data.progress)) throw new Error(t('errBackupInvalid'));
    const replace = $('import-method').value === 'replace';
    if (!confirm(t(replace ? 'confirmReplace' : 'confirmMerge', { title: course.title }))) return;
    progress = replace ? data.progress : mergeProgress(progress,data.progress); save(); start(); setStatus($('backup-status'),'progressImported');
  } catch(e) { setStatus($('backup-status'),'importFailed',{ message: e.message }); }
  finally { $('import').value = ''; }
};
async function offline() {
  if (!('serviceWorker' in navigator)) { setStatus($('offline-status'),'offlineUnsupported'); return; }
  try {
    // Refresh an already controlled page once when a new cache-first shell takes over.
    const controlled = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (controlled && !reloading) { reloading = true; location.reload(); }
    });
    await navigator.serviceWorker.register('sw.js');
    const registration = await navigator.serviceWorker.ready;
    const worker = registration.active;
    const channel = new MessageChannel();
    channel.port1.onmessage = ({data}) => { data.errors?.length ? setStatus($('offline-status'),'offlineIncomplete',{ files: data.errors.join(', ') }) : setStatus($('offline-status'),'offlineReady'); };
    setStatus($('offline-status'),'offlineSaving');
    worker.postMessage({type:'CACHE_CONTENT',root:root.href},[channel.port2]);
  } catch(e) { setStatus($('offline-status'),'offlineFailed',{ message: e.message }); }
}
try {
  const index = await json(new URL('index.json',root));
  if (!Array.isArray(index.courses) || !index.courses.length || index.courses.some(id => !/^[a-z0-9-]+$/.test(id))) throw new Error(t('errInvalidIndex'));
  for (const id of index.courses) { const o = el('option',id.replaceAll('-',' ')); o.value = id; $('course').append(o); }
  $('course-label').hidden = index.courses.length === 1;
  $('course').value = index.courses.includes(prefs.course) ? prefs.course : index.courses[0];
  await loadCourse($('course').value);
  // Populate friendly course titles without making one broken course block another.
  await Promise.all([...$('course').options].map(async o => { try { const c = await json(new URL(`${o.value}/course.json`,root)); o.textContent = c.title; } catch {} }));
} catch(e) { error(new URL('index.json',root).pathname,e); setStatus($('loading'),'contentUnavailable'); }
offline();
