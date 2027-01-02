import { Copy, FileText, ImagePlus, MessageCircle, MessageSquareText, RotateCcw, SendHorizontal, Sparkles, Square, SquarePen, Volume2, VolumeX, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';

import { AiSetup } from '@/components/assistant/AiSetup';
import { AnswerText } from '@/components/assistant/AnswerText';
import { BlobPicture } from '@/components/assistant/BlobPicture';
import { DictationBar } from '@/components/dictation/DictationBar';
import { DictationButton } from '@/components/dictation/DictationButton';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { useAi } from '@/hooks/useAi';
import { useDictation } from '@/hooks/useDictation';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { type AssistantRequest, assistantPrompt, cleanDraft, FOLLOW_UPS, isReplies, plainAnswer, putInChat, readSubject, repliesIn, sameQuestion, type Subject, taskFor } from '@/lib/ai/assistant';
import { unreadSubject } from '@/lib/ai/chatSubject';
import { aiSeesPictures, askAi, isTooLong, type ModelMessage, warmAi } from '@/lib/ai/model';
import { pictureToShow } from '@/lib/ai/picture';
import { canReadAloud, readAloud, subscribeVoices } from '@/lib/ai/speech';
import { chatPath } from '@/lib/chatPath';
import { insertSpoken } from '@/lib/dictation/text';
import { t } from '@/lib/i18n';

interface Turn {
  id: number;
  /** As the person reads it: their own words, or a ready-made question in English. */
  ask: string;
  answer: string;
  state: 'busy' | 'done' | 'stopped' | 'failed';
  /** What was read for this answer. */
  subject?: Subject;
  /** The picture shown with the question. */
  picture?: Blob;
  /** The picture it was about: that one, or the one of an earlier question. */
  seen?: Blob;
}

const SUGGESTIONS: Record<Subject['kind'] | 'none', string[]> = {
  chat: ['Summarize this chat', 'Suggest a reply', 'What was I asked to do?'],
  message: ['Explain it simply', 'Suggest a reply', 'What was I asked to do?'],
  post: ['Summarize this post', 'Explain it simply', 'Suggest a reply'],
  page: ['Summarize this page', 'Explain it simply', 'What can I do here?'],
  unread: ['What did I miss?'],
  none: ['How do I back up my key?', 'What is a zap?', 'How do I start a group call?'],
};

const READY_MADE = new Set(Object.values(SUGGESTIONS).flat());

/** Earlier turns that go along with a question: the model's memory is small. */
const REMEMBERED = 4;

export function AssistantPanel({ request, open, onOpenChange }: { request: AssistantRequest; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { status, progress, loaded } = useAi();
  const ready = status === 'available' && progress === undefined;
  const { toast } = useToast();
  const navigate = useNavigate();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [subject, setSubject] = useState<Subject>();
  const [text, setText] = useState('');
  const running = useRef<AbortController | undefined>(undefined);
  const nextId = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const busy = turns.at(-1)?.state === 'busy';

  const ask = useCallback(async (question: string, about: Subject | undefined, before: Turn[], shown?: Blob) => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    const id = nextId.current++;
    const change = (next: Partial<Turn>) => setTurns((all) => all.map((turn) => turn.id === id ? { ...turn, ...next } : turn));
    const history: ModelMessage[] = before.filter((turn) => turn.answer && turn.state !== 'failed').slice(-REMEMBERED)
      .flatMap((turn) => [{ role: 'user' as const, content: taskFor(turn.ask, turn.subject) }, { role: 'assistant' as const, content: turn.answer }]);
    // A question after a picture is about that picture too, unless it is a ready-made one about something else.
    const last = before.at(-1);
    const image = shown ?? (FOLLOW_UPS.some((item) => item === question) || !READY_MADE.has(question) ? last?.seen : undefined);
    setTurns([...before.map((turn) => turn.state === 'busy' ? { ...turn, state: 'stopped' as const } : turn), { id, ask: question, answer: '', state: 'busy', subject: about, picture: shown, seen: image }]);
    const half = about && { ...about, text: about.kind === 'chat' ? about.text.slice(-about.text.length / 2) : about.text.slice(0, about.text.length / 2) };
    const run = (read: Subject | undefined, earlier: ModelMessage[]) => askAi({
      system: assistantPrompt(read, question), history: earlier, prompt: taskFor(question, read), image, signal: controller.signal, onText: (answer) => change({ answer }),
    });
    try {
      const answer = await run(about, history).catch((error: unknown) => {
        // Too much at once for the model: less to read, and only this question.
        if (isTooLong(error)) return run(half, []);
        throw error;
      });
      change({ answer, state: answer ? 'done' : 'failed' });
    } catch {
      change({ state: controller.signal.aborted ? 'stopped' : 'failed' });
    }
  }, []);

  // Each opening brings what is on the screen; a question that came along is asked at once.
  const [taken, setTaken] = useState<AssistantRequest>();
  if (taken !== request) {
    setTaken(request);
    setSubject(request.subject);
  }
  const asked = useRef<AssistantRequest>(undefined);
  useEffect(() => {
    if (!ready || !request.ask || asked.current === request) return;
    asked.current = request;
    void ask(request.ask, request.subject, []);
  }, [ready, request, ask]);
  // The first answer after the browser starts waits for the model to load: that begins at once.
  useEffect(() => { if (open && ready) warmAi(); }, [open, ready]);
  useEffect(() => () => running.current?.abort(), []);

  // The newest words stay in view.
  const answered = turns.at(-1)?.answer;
  useEffect(() => {
    const view = scroller.current;
    if (view) view.scrollTop = view.scrollHeight;
  }, [turns.length, answered]);

  // Speaking instead of typing. Send waits for the last words.
  const dictation = useDictation((words) => insertSpoken(field.current, words, setText));
  const sendSpoken = useRef(false);

  const client = useQueryClient();
  const { conversations, isMuted, isArchived, isChatLocked } = useDM();
  const news = open ? conversations.filter((chat) => chat.unreadCount > 0 && !chat.isRequest && !isMuted(chat.id) && !isArchived(chat.id) && !isChatLocked(chat.id)) : [];

  const [picture, setPicture] = useState<Blob>();
  const [sees, setSees] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let gone = false;
    if (ready) void aiSeesPictures().then((can) => { if (!gone) setSees(can); });
    return () => { gone = true; };
  }, [ready]);
  const show = (files: Iterable<File>) => {
    const file = [...files].find((item) => item.type.startsWith('image/'));
    if (!file || !sees) return false;
    void pictureToShow(file).then((small) => { setPicture(small); field.current?.focus(); }, () => toast({ title: t('This picture does not open'), variant: 'destructive' }));
    return true;
  };

  const voiceHere = useSyncExternalStore(subscribeVoices, canReadAloud, () => false);
  const [reading, setReading] = useState<number>();
  const hush = useRef<() => void>(undefined);
  const quiet = () => { hush.current?.(); hush.current = undefined; setReading(undefined); };
  const readOut = (turn: Turn) => {
    if (reading === turn.id) { quiet(); return; }
    setReading(turn.id);
    hush.current = readAloud(plainAnswer(turn.answer), () => setReading((now) => now === turn.id ? undefined : now));
  };
  // Closed is silent: no voice, and no microphone.
  const closed = useEffectEvent(() => { hush.current?.(); dictation.discard(); });
  useEffect(() => { if (!open) closed(); }, [open]);
  useEffect(() => () => hush.current?.(), []);

  const send = (question: string) => {
    if (busy || !ready) return;
    if (dictation.active) {
      sendSpoken.current = true;
      dictation.stop();
      return;
    }
    const words = sameQuestion(question.trim()) || (picture ? 'What is in this picture?' : '');
    if (!words) return;
    quiet();
    setText('');
    setPicture(undefined);
    const missed = words === 'What did I miss?' ? unreadSubject(news, client) : undefined;
    // What is asked next is about those messages too.
    if (missed) setSubject(missed);
    void ask(words, missed ?? subject, turns, picture);
  };
  const spoken = useEffectEvent(() => {
    if (sendSpoken.current) send(text);
    sendSpoken.current = false;
  });
  useEffect(() => { if (!dictation.active) spoken(); }, [dictation.active]);
  const submit = (event: FormEvent) => { event.preventDefault(); send(text); };
  const copy = (answer: string) => void navigator.clipboard.writeText(plainAnswer(answer)).then(
    () => toast({ title: t('Copied') }), () => toast({ title: t('Could not copy'), variant: 'destructive' }));
  const go = (path: string) => { onOpenChange(false); navigate(path); };
  const putIn = (id: string, answer: string) => {
    onOpenChange(false);
    const path = chatPath(id);
    if (decodeURIComponent(window.location.pathname) !== path) navigate(path);
    // After the chat is on the screen and the panel has given the focus back.
    setTimeout(() => putInChat(id, cleanDraft(plainAnswer(answer))), 350);
  };
  const readPage = () => {
    const found = readSubject();
    if (found) setSubject(found);
    else toast({ title: t('Nothing to read here') });
  };

  const SubjectIcon = subject?.conversationId ? MessageCircle : FileText;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 sm:max-w-md" onOpenAutoFocus={(event) => { event.preventDefault(); field.current?.focus(); }}>
        <header className="flex min-h-16 shrink-0 items-center gap-2 border-b ps-4 pe-16 pt-[env(safe-area-inset-top)]">
          <Sparkles aria-hidden="true" className="size-5 text-amber-700 dark:text-amber-400" />
          <SheetTitle className="flex-1 text-xl font-bold">{t('Assistant')}</SheetTitle>
          {turns.length > 0 && (
            <Button variant="ghost" size="icon" className="rounded-full" aria-label={t('Start over')} title={t('Start over')}
              onClick={() => { running.current?.abort(); quiet(); setTurns([]); field.current?.focus(); }}>
              <SquarePen className="size-5" />
            </Button>
          )}
        </header>
        <SheetDescription className="sr-only">{t('It runs in your browser. What you ask stays on this device.')}</SheetDescription>

        <ScrollArea asChild className="min-h-0 flex-1">
          <div ref={scroller} className="overscroll-contain p-4">
            {!ready ? <AiSetup /> : turns.length === 0 ? (
              <div className="space-y-4">
                <p className="text-muted-foreground">{t('Runs on this device. It can be wrong.')}</p>
                <div className="flex flex-col items-start gap-2">
                  {[...(news.length > 0 && !subject?.conversationId && subject?.kind !== 'unread' ? SUGGESTIONS.unread : []), ...SUGGESTIONS[subject?.kind ?? 'none']].map((suggestion) => (
                    <Button key={suggestion} variant="outline" className="h-auto min-h-11 rounded-2xl text-start whitespace-normal" onClick={() => send(suggestion)}>{t(suggestion)}</Button>
                  ))}
                </div>
              </div>
            ) : (
              <ol className="space-y-6">
                {turns.map((turn, index) => {
                  const last = index === turns.length - 1;
                  const chat = turn.subject?.conversationId;
                  const replies = chat && isReplies(turn.ask, turn.subject) ? repliesIn(turn.answer) : undefined;
                  return (
                    <li key={turn.id} className="space-y-3">
                      {turn.picture && <BlobPicture blob={turn.picture} className="ms-auto max-h-48 max-w-[85%] rounded-2xl object-contain" />}
                      <p dir="auto" className="ms-auto w-fit max-w-[85%] rounded-2xl bg-primary px-4 py-2 whitespace-pre-wrap text-primary-foreground wrap-anywhere">{t(turn.ask)}</p>
                      <div aria-live={last ? 'polite' : undefined} aria-busy={turn.state === 'busy'}>
                        {chat && replies?.length ? (
                          <div className="flex flex-col items-start gap-2">
                            {replies.map((reply, place) => (
                              <Button key={place} variant="outline" dir="auto" disabled={turn.state === 'busy'} className="h-auto min-h-11 max-w-full rounded-2xl text-start whitespace-normal wrap-anywhere disabled:opacity-100" onClick={() => putIn(chat, reply)}>{reply}</Button>
                            ))}
                          </div>
                        ) : turn.answer ? <AnswerText text={turn.answer} go={go} /> : turn.state === 'busy' && <p className="text-muted-foreground motion-safe:animate-pulse">{loaded ? t('Thinking…') : t('Getting ready…')}</p>}
                        {turn.state === 'failed' && <p role="alert" className="text-destructive">{t('No answer. Try again.')}</p>}
                        {turn.state === 'stopped' && !turn.answer && <p className="text-muted-foreground">{t('Stopped')}</p>}
                      </div>
                      {turn.state !== 'busy' && (
                        <div className="-ms-2 flex flex-wrap gap-1 text-muted-foreground">
                          {turn.answer && !replies && <Button variant="ghost" size="sm" onClick={() => copy(turn.answer)}><Copy /> {t('Copy')}</Button>}
                          {turn.answer && chat && !replies && <Button variant="ghost" size="sm" onClick={() => putIn(chat, turn.answer)}><MessageSquareText /> {t('Use as message')}</Button>}
                          {turn.answer && !replies && voiceHere && (
                            <Button variant="ghost" size="sm" aria-pressed={reading === turn.id} onClick={() => readOut(turn)}>
                              {reading === turn.id ? <><VolumeX /> {t('Stop')}</> : <><Volume2 /> {t('Listen')}</>}
                            </Button>
                          )}
                          {last && <Button variant="ghost" size="sm" onClick={() => void ask(turn.ask, turn.subject, turns.slice(0, -1), turn.picture)}><RotateCcw /> {t('Try again')}</Button>}
                        </div>
                      )}
                      {last && turn.state === 'done' && !replies && (
                        <div className="flex flex-wrap gap-2">
                          {FOLLOW_UPS.filter((item) => item !== turn.ask).map((item) => (
                            <Button key={item} variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => void ask(item, turn.subject, turns)}>{t(item)}</Button>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </ScrollArea>

        {ready && (
          <form onSubmit={submit} className="shrink-0 space-y-2 border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {subject ? (
              <div className="flex w-fit max-w-full items-center gap-2 rounded-full bg-muted ps-3 text-sm">
                <SubjectIcon aria-hidden="true" className="size-4 shrink-0" />
                <span className="min-w-0 truncate"><span className="sr-only">{t('Reads')} </span><bdi>{subject.title}</bdi></span>
                <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 rounded-full pointer-coarse:size-11" aria-label={t("Don't read this")} title={t("Don't read this")} onClick={() => setSubject(undefined)}><X className="size-4" /></Button>
              </div>
            ) : (
              <Button type="button" variant="ghost" size="sm" className="rounded-full text-muted-foreground" onClick={readPage}><FileText /> {t('Read what is on screen')}</Button>
            )}
            {picture && (
              <div className="relative w-fit">
                <BlobPicture blob={picture} className="max-h-24 rounded-xl object-contain" />
                <Button type="button" variant="secondary" size="icon" className="absolute end-1 top-1 size-7 rounded-full pointer-coarse:size-11" aria-label={t('Remove picture')} title={t('Remove picture')} onClick={() => setPicture(undefined)}><X className="size-4" /></Button>
              </div>
            )}
            {(dictation.active || dictation.choosing) && <DictationBar dictation={dictation} />}
            <div className="flex items-end gap-1">
              {sees && (
                <>
                  <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 rounded-full text-muted-foreground" aria-label={t('Show a picture')} title={t('Show a picture')} onClick={() => picker.current?.click()}><ImagePlus className="size-5" /></Button>
                  <input ref={picker} type="file" accept="image/*" hidden tabIndex={-1} aria-label={t('Show a picture')} onChange={(event) => { show(event.target.files ?? []); event.target.value = ''; }} />
                </>
              )}
              {!dictation.active && <DictationButton dictation={dictation} className="size-11 text-muted-foreground" iconClassName="size-5" />}
              <Textarea ref={field} value={text} rows={1} dir="auto" aria-label={t('Ask anything')} placeholder={t('Ask anything')} className="max-h-40 min-h-11 resize-none rounded-3xl px-4 py-2.5 md:text-base"
                onChange={(event) => setText(event.target.value)}
                onPaste={(event) => { if (show(event.clipboardData.files)) event.preventDefault(); }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  send(text);
                }} />
              {busy ? (
                <Button type="button" size="icon" variant="secondary" className="size-11 shrink-0 rounded-full" aria-label={t('Stop')} onClick={() => running.current?.abort()}><Square className="size-4 fill-current" /></Button>
              ) : (
                <Button type="submit" size="icon" className="size-11 shrink-0 rounded-full" aria-label={t('Send')} disabled={(!text.trim() && !picture && !dictation.partial) || dictation.phase === 'ending'}><SendHorizontal className="size-5 rtl:-scale-x-100" /></Button>
              )}
            </div>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}
