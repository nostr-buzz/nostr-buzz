import { useId, useState, type FormEvent } from 'react';
import type { Room } from 'livekit-client';
import { ArrowBigUp, Check, CircleCheck, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { hasHostRole } from '@/lib/meetings/api';
import { cn } from '@/lib/utils';
import { MAX_OPTIONS, OPTION_LENGTH, POLL_LENGTH, QUESTION_LENGTH, askText, type Poll, type Question } from './askProtocol';
import { authorLabel } from './collaborationAuthor';
import type { MeetingCollaborationSession } from './meetingCollaborationSession';

import { t, tf } from '@/lib/i18n';

type Snapshot = ReturnType<MeetingCollaborationSession['snapshot']>;
interface AskProps { session: MeetingCollaborationSession; state: Snapshot; connected: boolean }

function NoHost({ state, connected }: Omit<AskProps, 'session'>) {
  if (!connected || state.keeper) return null;
  return <p role="status" className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">{t('Polls and questions need a host in the meeting.')}</p>;
}

function NewPoll({ session, onDone }: { session: MeetingCollaborationSession; onDone: () => void }) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [sending, setSending] = useState(false);
  const id = useId();
  const ready = !!askText(question, POLL_LENGTH) && options.every(option => askText(option, OPTION_LENGTH));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || sending) return;
    setSending(true);
    const sent = await session.ask({
      k: 'poll', id: crypto.randomUUID(), question: askText(question, POLL_LENGTH),
      options: options.map(option => askText(option, OPTION_LENGTH)),
    });
    setSending(false);
    if (sent) onDone();
  }
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border p-3">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-question`}>{t('Question')}</Label>
        <Input id={`${id}-question`} value={question} onChange={event => setQuestion(event.target.value)} maxLength={POLL_LENGTH}
          dir="auto" required autoFocus className="h-11" />
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-sm font-medium">{t('Choices')}</legend>
        {options.map((option, index) => (
          <div key={index} className="flex gap-2">
            <Input aria-label={tf('Choice {n}', { n: index + 1 })} value={option} maxLength={OPTION_LENGTH} dir="auto" required className="h-11"
              onChange={event => { const value = event.target.value; setOptions(list => list.map((old, at) => at === index ? value : old)); }} />
            {options.length > 2 && (
              <Button type="button" size="icon" variant="ghost" className="size-11 shrink-0" aria-label={tf('Remove choice {n}', { n: index + 1 })}
                onClick={() => setOptions(list => list.filter((_, at) => at !== index))}><X /></Button>
            )}
          </div>
        ))}
        {options.length < MAX_OPTIONS && (
          <Button type="button" variant="ghost" className="h-11" onClick={() => setOptions(list => [...list, ''])}><Plus /> {t('Add choice')}</Button>
        )}
      </fieldset>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" className="h-11" onClick={onDone}>{t('Cancel')}</Button>
        <Button type="submit" className="h-11" disabled={!ready || sending}>{t('Start poll')}</Button>
      </div>
    </form>
  );
}

function PollCard({ poll, mine, host, session, connected }: { poll: Poll; mine?: number; host: boolean; session: MeetingCollaborationSession; connected: boolean }) {
  const total = poll.counts.reduce((sum, count) => sum + count, 0);
  const canVote = !poll.closed && mine === undefined;
  return (
    <article className="space-y-3 rounded-lg border p-3">
      <div className="space-y-0.5">
        <p dir="auto" className="font-medium break-words [overflow-wrap:anywhere]">{poll.question}</p>
        <p className="text-xs text-muted-foreground">
          <bdi>{poll.by.name}</bdi> · {total === 1 ? t('1 vote') : tf('{n} votes', { n: total })}{poll.closed && <> · {t('Ended')}</>}
        </p>
      </div>
      {canVote && (
        <ul aria-label={t('Choices')} className="space-y-2">
          {poll.options.map((option, index) => (
            <li key={index}>
              <Button type="button" variant="outline" disabled={!connected}
                className="h-auto min-h-11 w-full justify-start py-2 text-start whitespace-normal"
                onClick={() => void session.ask({ k: 'vote', poll: poll.id, choice: index })}>
                <span dir="auto" className="min-w-0 break-words [overflow-wrap:anywhere]">{option}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {/* Everyone sees the result once they voted or the poll ended; hosts see it as it comes in. */}
      {(!canVote || host) && (
        <ul aria-label={t('Results')} className="space-y-2">
          {poll.options.map((option, index) => {
            const share = total ? Math.round(poll.counts[index] / total * 100) : 0;
            return (
              <li key={index} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="flex min-w-0 items-baseline gap-1">
                    {mine === index && <Check role="img" aria-label={t('Your vote')} className="size-4 shrink-0 self-center" />}
                    <span dir="auto" className="min-w-0 break-words [overflow-wrap:anywhere]">{option}</span>
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">{share}% · {poll.counts[index]}</span>
                </div>
                <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary motion-safe:transition-[width]" style={{ width: `${share}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {host && !poll.closed && (
        <Button type="button" variant="outline" className="h-11" disabled={!connected}
          onClick={() => void session.ask({ k: 'close', poll: poll.id })}>{t('End poll')}</Button>
      )}
    </article>
  );
}

/** Quick polls: hosts ask, everyone answers once, votes are anonymous. */
export function PollsPanel({ session, state, connected, room }: AskProps & { room: Room }) {
  const [making, setMaking] = useState(false);
  const host = hasHostRole(room.localParticipant.metadata);
  const polls = [...state.polls].sort((a, b) => Number(a.closed) - Number(b.closed) || b.at - a.at);
  return (
    <div className="space-y-3">
      <NoHost state={state} connected={connected} />
      {host && (making
        ? <NewPoll session={session} onDone={() => setMaking(false)} />
        : <Button type="button" variant="outline" className="h-11" disabled={!connected || !state.keeper} onClick={() => setMaking(true)}><Plus /> {t('New poll')}</Button>)}
      {polls.length === 0 && !making && (
        <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">
          {host ? t('Ask everyone a quick question. Votes are anonymous.') : t('No polls yet.')}
        </p>
      )}
      <div aria-live="polite" className="space-y-3">
        {polls.map(poll => <PollCard key={poll.id} poll={poll} mine={state.voted[poll.id]} host={host} session={session} connected={connected} />)}
      </div>
    </div>
  );
}

function QuestionItem({ question, room, host, raised, session, connected }: {
  question: Question; room: Room; host: boolean; raised: boolean; session: MeetingCollaborationSession; connected: boolean;
}) {
  const own = question.by.identity === room.localParticipant.identity;
  return (
    <li className={cn('flex items-start gap-3 rounded-lg border p-3', question.answered && 'bg-muted/40')}>
      <Button type="button" variant={raised ? 'default' : 'outline'} aria-pressed={raised}
        disabled={!connected || own || question.answered}
        className="h-auto min-h-11 w-11 shrink-0 flex-col gap-0 px-0 py-1"
        onClick={() => { if (!raised) void session.ask({ k: 'up', question: question.id }); }}>
        <ArrowBigUp aria-hidden="true" /><span className="sr-only">{t('Vote up')}</span>
        <span className="text-xs tabular-nums">{question.votes}</span>
      </Button>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p dir="auto" className="break-words [overflow-wrap:anywhere]">{question.text}</p>
        <p className="text-xs text-muted-foreground">
          <bdi>{authorLabel(question.by, room)}</bdi>
          {question.answered && <> · <span className="font-medium text-emerald-800 dark:text-emerald-300">{t('Answered')}</span></>}
        </p>
      </div>
      {(host || own) && (
        <div className="-my-1 -me-1 flex shrink-0 gap-0.5">
          {host && !question.answered && (
            <Button type="button" size="icon" variant="ghost" className="size-11" disabled={!connected}
              aria-label={t('Mark answered')} title={t('Mark answered')}
              onClick={() => void session.ask({ k: 'answer', question: question.id })}><CircleCheck /></Button>
          )}
          <Button type="button" size="icon" variant="ghost" className="size-11" disabled={!connected}
            aria-label={t('Remove question')} title={t('Remove question')}
            onClick={() => void session.ask({ k: 'remove', question: question.id })}><Trash2 /></Button>
        </div>
      )}
    </li>
  );
}

/** Questions for the host: anyone asks, others vote the ones they want answered up. */
export function QuestionsPanel({ session, state, connected, room }: AskProps & { room: Room }) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const host = hasHostRole(room.localParticipant.metadata);
  const open = state.questions.filter(question => !question.answered).sort((a, b) => b.votes - a.votes || a.at - b.at);
  const answered = state.questions.filter(question => question.answered).sort((a, b) => b.at - a.at);
  const text = askText(draft, QUESTION_LENGTH);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!text || sending) return;
    setSending(true);
    const sent = await session.ask({ k: 'ask', id: crypto.randomUUID(), text });
    setSending(false);
    if (sent) setDraft(value => value === draft ? '' : value);
  }
  return (
    <div className="space-y-3">
      <NoHost state={state} connected={connected} />
      <form onSubmit={submit} className="flex items-end gap-2">
        <Textarea value={draft} onChange={event => setDraft(event.target.value)} aria-label={t('Your question')}
          placeholder={t('Ask a question…')} maxLength={QUESTION_LENGTH} rows={2} dir="auto"
          disabled={!connected || !state.keeper} className="max-h-36 min-h-12 min-w-0 resize-y"
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} />
        <Button type="submit" className="h-12" disabled={!connected || !state.keeper || sending || !text}>{t('Ask')}</Button>
      </form>
      {state.questions.length === 0 && (
        <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">{t('No questions yet.')}</p>
      )}
      <ul aria-label={t('Questions')} aria-live="polite" className="space-y-2">
        {[...open, ...answered].map(question => (
          <QuestionItem key={question.id} question={question} room={room} host={host} session={session} connected={connected}
            raised={state.upvoted.includes(question.id)} />
        ))}
      </ul>
    </div>
  );
}
