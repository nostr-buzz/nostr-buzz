import type { NostrEvent } from '@nostrify/nostrify';
import { ArrowLeft, Check, Loader2, Play, RotateCcw, Share2 } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { RelativeTime } from '@/components/RelativeTime';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useLibraryRelated, usePublishLibrary } from '@/hooks/useLibrary';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import { addressOf, addressRoute, itemRoute, parseAddress } from '@/lib/social/library';
import { type Answers, QUIZ_RESULT, type Quiz, type QuizOutcome, type QuizResult, type QuizScale, readQuiz, readResult, resultTemplate, scoreQuiz } from '@/lib/social/quiz';
import { cn } from '@/lib/utils';

const RESULTS = 30;

function Scores({ scores }: { scores: readonly (QuizScale & { value: number })[] }) {
  return (
    <dl className="space-y-2.5">
      {scores.map(({ id, label, value, min, max }) => (
        <div key={id}>
          <div className="flex justify-between gap-3 text-sm"><dt dir="auto" className="min-w-0 truncate font-medium">{label}</dt><dd className="shrink-0 text-muted-foreground tabular-nums">{value}{min >= 0 && max > 0 && ` / ${max}`}</dd></div>
          <div aria-hidden="true" className="mt-1 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-700" style={{ width: `${Math.min(100, Math.max(0, ((value - min) / Math.max(1e-9, max - min)) * 100))}%` }} /></div>
        </div>
      ))}
    </dl>
  );
}

function Outcome({ outcome }: { outcome: Pick<QuizOutcome, 'label' | 'description' | 'image'> }) {
  return (
    <div className="text-center">
      {outcome.image && <BlobImage src={outcome.image} variant="photo" className="mx-auto aspect-square w-full max-w-60 overflow-hidden rounded-2xl bg-muted" imgClassName="size-full object-cover" fallback={null} />}
      <p dir="auto" className="mt-3 font-display text-2xl font-extrabold">{outcome.label}</p>
      {outcome.description && <p dir="auto" className="mt-1 whitespace-pre-line text-muted-foreground">{outcome.description}</p>}
    </div>
  );
}

/** Takes the quiz, one question at a time. Nothing leaves the device until the person shares the result. */
function Player({ event, quiz, onClose }: { event: NostrEvent; quiz: Quiz; onClose: () => void }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const publish = usePublishLibrary();
  const [at, setAt] = useState(0);
  const [answers, setAnswers] = useState<Answers>({});
  const [comment, setComment] = useState('');
  const [open, setOpen] = useState(false);
  const [shared, setShared] = useState(false);
  const switchId = useId();
  const question = quiz.questions[at];
  const result = question ? undefined : scoreQuiz(quiz, answers);
  const share = () => result && publish.mutate({ template: resultTemplate(event, quiz, result, comment, open ? answers : undefined) }, {
    onSuccess: () => { setShared(true); toast({ title: t('Shared') }); },
    onError: (error) => toast({ title: t('Could not share'), description: error.message, variant: 'destructive' }),
  });
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle dir="auto">{quiz.title}</DialogTitle>
          <DialogDescription>{question ? tf('Question {n} of {total}', { n: at + 1, total: quiz.questions.length }) : t('Your result')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {question ? <>
            <Progress value={(at / quiz.questions.length) * 100} aria-label={t('Progress')} />
            <h3 key={question.id} dir="auto" className="font-display text-xl leading-snug font-bold">{question.text}</h3>
            <ul className="space-y-2">
              {question.options.map((option) => (
                <li key={option.id}>
                  <button type="button" dir="auto" aria-pressed={answers[question.id] === option.id} onClick={() => { setAnswers({ ...answers, [question.id]: option.id }); setAt(at + 1); }}
                    className={cn('min-h-12 w-full rounded-2xl border px-4 py-3 text-start font-medium wrap-anywhere hover:border-primary hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-safe:transition-colors', answers[question.id] === option.id && 'border-primary bg-primary/10')}>{option.label}</button>
                </li>
              ))}
            </ul>
          </> : result && <>
            {result.outcomes.map((outcome) => <Outcome key={outcome.id} outcome={outcome} />)}
            {(result.scores.length > 1 || !result.outcomes.length) && <Scores scores={result.scores} />}
            {user && !shared && <>
              <Textarea dir="auto" rows={2} maxLength={500} value={comment} aria-label={t('Say something about it')} placeholder={t('Say something about it')} onChange={(change) => setComment(change.target.value)} />
              <label htmlFor={switchId} className="flex min-h-11 items-center justify-between gap-4 text-sm font-medium">{t('Share my answers too')}<Switch id={switchId} checked={open} onCheckedChange={setOpen} /></label>
            </>}
          </>}
        </DialogBody>
        <DialogFooter>
          {question ? at > 0 && <Button type="button" variant="ghost" className="rounded-full" onClick={() => setAt(at - 1)}><ArrowLeft className="rtl:rotate-180" /> {t('Back')}</Button> : <>
            <Button type="button" variant="ghost" className="rounded-full" onClick={() => { setAnswers({}); setAt(0); setShared(false); }}><RotateCcw /> {t('Again')}</Button>
            {user && <Button type="button" className="rounded-full" disabled={shared || publish.isPending} onClick={share}>{publish.isPending ? <Loader2 className="motion-safe:animate-spin" /> : shared ? <Check /> : <Share2 />} {shared ? t('Shared') : t('Share my result')}</Button>}
          </>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResultLine({ event, result }: { event: NostrEvent; result: QuizResult }) {
  return (
    <li>
      <Link to={itemRoute(event)} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring">
        <UserAvatar pubkey={event.pubkey} className="size-9" />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2"><AuthorName pubkey={event.pubkey} className="truncate text-sm font-semibold" /><RelativeTime seconds={event.created_at} short interactive={false} className="shrink-0 text-xs text-muted-foreground" /></span>
          <span dir="auto" className="block truncate text-sm text-muted-foreground">{result.outcomes.map(({ label }) => label).join(', ') || result.scores.map(({ label, value }) => `${label}: ${value}`).join(', ')}</span>
        </span>
      </Link>
    </li>
  );
}

/** Under a quiz: taking it, and what others got. */
export function QuizView({ event }: { event: NostrEvent }) {
  const quiz = useMemo(() => readQuiz(event), [event]);
  const [playing, setPlaying] = useState(false);
  const me = useCurrentUser().user?.pubkey;
  const follows = useFollows(me);
  const { events } = useLibraryRelated(`quiz:${addressOf(event)}`, [{ kinds: [QUIZ_RESULT], '#a': [addressOf(event)!], limit: 300 }]);
  const results = useMemo(() => {
    const near = new Set([...(follows.data ?? []), ...(me ? [me] : [])]);
    const seen = new Set<string>();
    // One per person, the newest. People one follows come first.
    return events.flatMap((item) => { const result = readResult(item); return result && !seen.has(item.pubkey) && seen.add(item.pubkey) ? [{ item, result }] : []; })
      .sort((a, b) => Number(near.has(b.item.pubkey)) - Number(near.has(a.item.pubkey)));
  }, [events, follows.data, me]);
  if (!quiz) return null;
  return (
    <div className="mt-4">
      <Button type="button" size="lg" className="w-full rounded-full sm:w-auto" onClick={() => setPlaying(true)}><Play className="fill-current" /> {results.some(({ item }) => item.pubkey === me) ? t('Take it again') : t('Take the quiz')}</Button>
      {results.length > 0 && (
        <section aria-label={t('Results')} className="mt-4">
          <h2 className="px-2 text-sm font-semibold text-muted-foreground">{t('Results')} <span className="font-normal tabular-nums">{results.length}</span></h2>
          <ul>{results.slice(0, RESULTS).map(({ item, result }) => <ResultLine key={item.id} event={item} result={result} />)}</ul>
        </section>
      )}
      {playing && <Player event={event} quiz={quiz} onClose={() => setPlaying(false)} />}
    </div>
  );
}

/** Someone's result, as a post. */
export function QuizResultView({ event, className }: { event: NostrEvent; className?: string }) {
  const result = readResult(event);
  const quiz = parseAddress(result?.quiz);
  if (!result) return null;
  return (
    <div className={cn('mt-2', className)}>
      {event.content.trim() && <p dir="auto" className="mb-3 whitespace-pre-line wrap-anywhere">{event.content.trim().slice(0, 1000)}</p>}
      <div className="space-y-4 rounded-2xl border p-4">
        {result.outcomes.map((outcome) => <Outcome key={outcome.label} outcome={outcome} />)}
        {(result.scores.length > 1 || !result.outcomes.length) && <Scores scores={result.scores} />}
        {quiz && <Button asChild variant="secondary" className="w-full rounded-full"><Link to={addressRoute(quiz)}><Play className="fill-current" /> {t('Take the quiz')}</Link></Button>}
      </div>
    </div>
  );
}
