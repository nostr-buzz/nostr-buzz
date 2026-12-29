import type { NostrEvent } from '@nostrify/nostrify';

import { sanitizeUrl } from '@/lib/sanitize';

/** A quiz whose answers add points to named scales, and one person's result. */
export const QUIZ = 37849;
export const QUIZ_RESULT = 7849;

const ID = /^[a-zA-Z0-9_-]{1,64}$/;
export const MAX_QUESTIONS = 50;

export interface QuizOption { id: string; label: string; weights: Record<string, number> }
export interface QuizQuestion { id: string; text: string; options: QuizOption[] }
export interface QuizScale { id: string; label: string; min: number; max: number }
export interface QuizOutcome { id: string; label: string; description?: string; image?: string; rules: { scale: string; min: number; max: number }[] }
export interface Quiz {
  title: string;
  scoring: 'argmax' | 'ranges' | 'scores';
  scales: QuizScale[];
  questions: QuizQuestion[];
  outcomes: QuizOutcome[];
}

export function readQuiz(event: NostrEvent): Quiz | undefined {
  if (event.kind !== QUIZ) return;
  const rows = (name: string) => event.tags.filter(([key]) => key === name);
  const title = rows('title')[0]?.[1]?.trim();
  const names = new Map(rows('dimension').filter(([, id]) => ID.test(id ?? '')).slice(0, 20).map(([, id, label]) => [id, label?.trim() || id]));
  const questions = new Map<string, QuizQuestion>();
  for (const [, id, text] of rows('question')) if (ID.test(id ?? '') && text?.trim() && !questions.has(id) && questions.size < MAX_QUESTIONS) questions.set(id, { id, text: text.trim(), options: [] });
  for (const [, question, id, label, ...points] of rows('option')) {
    const target = questions.get(question);
    if (!target || !ID.test(id ?? '') || !label?.trim() || target.options.length >= 12 || target.options.some((option) => option.id === id)) continue;
    const weights: Record<string, number> = {};
    for (const point of points) {
      const [scale, weight] = point.split(':');
      const value = Number(weight);
      if (names.has(scale) && weight?.trim() && Number.isFinite(value)) weights[scale] = (weights[scale] ?? 0) + value;
    }
    target.options.push({ id, label: label.trim(), weights });
  }
  const asked = [...questions.values()].filter(({ options }) => options.length >= 2);
  if (!title || !names.size || !asked.length) return;
  const scales = [...names].map(([id, label]): QuizScale => {
    const bounds = asked.map(({ options }) => options.map(({ weights }) => weights[id] ?? 0));
    return { id, label, min: bounds.reduce((sum, values) => sum + Math.min(...values), 0), max: bounds.reduce((sum, values) => sum + Math.max(...values), 0) };
  });
  const mode = rows('scoring')[0]?.[1];
  const outcomes = rows('outcome').filter(([, id, label]) => ID.test(id ?? '') && label?.trim()).slice(0, 40).map(([, id, label, description, image, ...rules]): QuizOutcome => ({
    id, label: label.trim(), description: description?.trim() || undefined, image: sanitizeUrl(image),
    rules: rules.flatMap((rule) => {
      const [scale, min = '', max = ''] = rule.split(':');
      const [low, high] = [min.trim() ? Number(min) : -Infinity, max.trim() ? Number(max) : Infinity];
      return names.has(scale) && !Number.isNaN(low) && !Number.isNaN(high) ? [{ scale, min: low, max: high }] : [];
    }),
  }));
  return { title, scoring: mode === 'ranges' || mode === 'scores' ? mode : 'argmax', scales, questions: asked, outcomes };
}

/** Question id to the id of the option chosen. */
export type Answers = Record<string, string>;
export interface QuizScore { scores: (QuizScale & { value: number })[]; outcomes: QuizOutcome[] }

export function scoreQuiz(quiz: Quiz, answers: Answers): QuizScore {
  const scores = quiz.scales.map((scale) => ({
    ...scale, value: quiz.questions.reduce((sum, { id, options }) => sum + (options.find((option) => option.id === answers[id])?.weights[scale.id] ?? 0), 0),
  }));
  if (quiz.scoring === 'scores') return { scores, outcomes: [] };
  if (quiz.scoring === 'ranges') {
    const value = new Map(scores.map((score) => [score.id, score.value]));
    return { scores, outcomes: quiz.outcomes.filter(({ rules }) => rules.length > 0 && rules.every(({ scale, min, max }) => value.get(scale)! >= min && value.get(scale)! <= max)) };
  }
  // The first of equals wins: scales stand in the author's order.
  const best = scores.reduce((top, score) => score.value > top.value ? score : top);
  return { scores, outcomes: [quiz.outcomes.find(({ id }) => id === best.id) ?? { id: best.id, label: best.label, rules: [] }] };
}

export function resultTemplate(event: NostrEvent, quiz: Quiz, { scores, outcomes }: QuizScore, comment: string, answers?: Answers) {
  const said = outcomes.length ? outcomes.map(({ label }) => label).join(', ') : scores.map(({ label, value }) => `${label}: ${value}`).join(', ');
  return {
    kind: QUIZ_RESULT, content: comment.trim(), tags: [
      ['a', `${QUIZ}:${event.pubkey}:${event.tags.find(([name]) => name === 'd')?.[1] ?? ''}`], ['e', event.id], ['p', event.pubkey],
      ...outcomes.map(({ id, label, image }) => ['outcome', id, label, ...(image ? [image] : [])]),
      ...scores.map(({ id, value, label, min, max }) => ['score', id, String(value), label, String(min), String(max)]),
      ...(answers ? quiz.questions.flatMap(({ id }) => answers[id] ? [['answer', id, answers[id]]] : []) : []),
      ['alt', `Quiz result: ${said} on "${quiz.title}"`],
    ],
  };
}

export interface QuizResult { quiz?: string; outcomes: { label: string; image?: string }[]; scores: (QuizScale & { value: number })[] }

export function readResult(event: NostrEvent): QuizResult | undefined {
  if (event.kind !== QUIZ_RESULT) return;
  const outcomes = event.tags.filter(([name, , label]) => name === 'outcome' && label?.trim()).slice(0, 6).map(([, , label, image]) => ({ label: label.trim(), image: sanitizeUrl(image) }));
  const scores = event.tags.filter(([name, id, value]) => name === 'score' && id && value?.trim() && Number.isFinite(Number(value))).slice(0, 20).map(([, id, value, label, min, max]) => {
    const number = Number(value);
    const [low, high] = [min?.trim() ? Number(min) : 0, max?.trim() ? Number(max) : number];
    return { id, value: number, label: label?.trim() || id, min: Number.isFinite(low) ? low : 0, max: Number.isFinite(high) ? high : number };
  });
  const quiz = event.tags.find(([name, value]) => name === 'a' && value?.startsWith(`${QUIZ}:`))?.[1];
  return outcomes.length || scores.length ? { quiz, outcomes, scores } : undefined;
}

/* What the quiz window works on: "Which one are you?" and "How many do you know?". */

export interface DraftOption { label: string; target: number }
export interface QuizDraft {
  type: 'which' | 'test';
  title: string;
  summary: string;
  image: string;
  /** For "which": what one can be. */
  outcomes: { label: string; description: string; image: string }[];
  /** `target` is the outcome an answer speaks for, or 1 for a right answer. */
  questions: { text: string; options: DraftOption[] }[];
}

export const emptyDraft = (): QuizDraft => ({
  type: 'which', title: '', summary: '', image: '',
  outcomes: [{ label: '', description: '', image: '' }, { label: '', description: '', image: '' }],
  questions: [{ text: '', options: [{ label: '', target: 0 }, { label: '', target: 1 }] }],
});

/** A quiz as the window can change it, or undefined when it does more than the window shows. */
export function quizDraft(event: NostrEvent): QuizDraft | undefined {
  const quiz = readQuiz(event);
  if (!quiz) return;
  const tag = (name: string) => event.tags.find(([key]) => key === name)?.[1] ?? '';
  const head = { title: quiz.title, summary: tag('summary') || event.content, image: tag('image') };
  const weights = quiz.questions.flatMap(({ options }) => options.map((option) => Object.entries(option.weights).filter(([, value]) => value !== 0)));
  if (weights.some((list) => list.length > 1 || list.some(([, value]) => value !== 1))) return;
  if (quiz.scoring === 'scores' && quiz.scales.length === 1) {
    return { type: 'test', ...head, outcomes: emptyDraft().outcomes, questions: quiz.questions.map(({ text, options }) => ({ text, options: options.map(({ label, weights: points }) => ({ label, target: points[quiz.scales[0].id] ? 1 : 0 })) })) };
  }
  if (quiz.scoring !== 'argmax' || weights.some((list) => list.length !== 1)) return;
  return {
    type: 'which', ...head,
    outcomes: quiz.scales.map(({ id, label }) => { const found = quiz.outcomes.find((outcome) => outcome.id === id); return { label: found?.label ?? label, description: found?.description ?? '', image: found?.image ?? '' }; }),
    questions: quiz.questions.map(({ text, options }) => ({ text, options: options.map(({ label, weights: points }) => ({ label, target: quiz.scales.findIndex(({ id }) => points[id]) })) })),
  };
}

/** Whether nothing is missing. */
export function draftReady(draft: QuizDraft): boolean {
  const filled = draft.questions.length > 0 && draft.questions.every(({ text, options }) => text.trim() && options.length >= 2 && options.every(({ label }) => label.trim()));
  return !!draft.title.trim() && filled && (draft.type === 'which'
    ? draft.outcomes.length >= 2 && draft.outcomes.every(({ label }) => label.trim())
    : draft.questions.every(({ options }) => options.some(({ target }) => target === 1)));
}

export function quizTemplate(draft: QuizDraft, slug: string, base?: NostrEvent) {
  const which = draft.type === 'which';
  const known = ['d', 'title', 'summary', 'image', 'dimension', 'question', 'option', 'scoring', 'outcome', 'alt', 'client'];
  return {
    kind: QUIZ, content: draft.summary.trim(), tags: [
      ['d', base?.tags.find(([name]) => name === 'd')?.[1] ?? slug], ['title', draft.title.trim()],
      ...(draft.summary.trim() ? [['summary', draft.summary.trim()]] : []), ...(sanitizeUrl(draft.image) ? [['image', sanitizeUrl(draft.image)!]] : []),
      ...(which ? draft.outcomes.map(({ label }, index) => ['dimension', `r${index + 1}`, label.trim()]) : [['dimension', 'right', 'Right answers']]),
      ...draft.questions.flatMap(({ text, options }, at) => [
        ['question', `q${at + 1}`, text.trim()],
        ...options.map(({ label, target }, index) => ['option', `q${at + 1}`, String.fromCharCode(97 + index), label.trim(), which ? `r${target + 1}:1` : `right:${target}`]),
      ]),
      ['scoring', which ? 'argmax' : 'scores'],
      ...(which ? draft.outcomes.map(({ label, description, image }, index) => ['outcome', `r${index + 1}`, label.trim(), description.trim(), sanitizeUrl(image) ?? '']) : []),
      ...(base?.tags.filter(([name]) => !known.includes(name)) ?? []),
      ['alt', `Quiz: ${draft.title.trim()}`],
    ],
  };
}
