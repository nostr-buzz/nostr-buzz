import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { ConnectionState, type Room } from 'livekit-client';
import { Download, Folder, MessageCircleQuestion, MessageSquare, Paperclip, Pencil, Send, Vote, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsContent, PageTabsList, PageTabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { CHAT_LENGTH, MeetingCollaborationSession } from './meetingCollaborationSession';
import { authorLabel as senderLabel } from './collaborationAuthor';
import { PollsPanel, QuestionsPanel } from './MeetingAsk';
import { MeetingWhiteboard } from './MeetingWhiteboard';

import { t, tf } from '@/lib/i18n';

/** `onActivity` reports chat lines and files from other people, and whether the panel was on screen. */
type ActivityHandler = (count: number, visible: boolean) => void;

function CollaborationPanel({ session, onActivity, audience }: { session: MeetingCollaborationSession; onActivity?: ActivityHandler; audience?: string[] }) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  useEffect(() => session.listen(), [session]);
  const audienceKey = audience?.join('\n');
  useEffect(() => session.setAudience(audienceKey === undefined ? undefined : audienceKey.split('\n').filter(Boolean)), [session, audienceKey]);
  const panel = useRef<HTMLElement>(null);
  const known = useRef(new Set<string>());
  const [tab, setTab] = useState('chat');
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const fileHint = useId();
  const connected = state.connection === ConnectionState.Connected;
  const { room } = session;

  useEffect(() => {
    if (tab === 'chat' && nearBottom.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [tab, state.messages]);

  useEffect(() => {
    let fresh = 0;
    for (const item of [...state.messages, ...state.files, ...state.polls.map(p => ({ id: p.id, sender: p.by })), ...state.questions.map(q => ({ id: q.id, sender: q.by }))]) {
      if (known.current.has(item.id)) continue;
      known.current.add(item.id);
      if (item.sender.identity !== room.localParticipant.identity) fresh++;
    }
    // offsetParent is null while an ancestor is display: none (collapsed, focus or fullscreen).
    if (fresh) onActivity?.(fresh, !!panel.current?.offsetParent);
  }, [state.messages, state.files, state.polls, state.questions, room, onActivity]);

  // Polls and questions this person has not looked at yet get a dot on their tab.
  const [seen, setSeen] = useState({ polls: new Set<string>(), ask: new Set<string>() });
  const me = room.localParticipant.identity;
  const unseen = {
    polls: tab !== 'polls' && state.polls.some(poll => poll.by.identity !== me && !seen.polls.has(poll.id)),
    ask: tab !== 'ask' && state.questions.some(question => question.by.identity !== me && !seen.ask.has(question.id)),
  };
  function switchTab(next: string) {
    nearBottom.current = true;
    if ([tab, next].some(value => value === 'polls' || value === 'ask')) {
      setSeen(previous => ({
        polls: tab === 'polls' || next === 'polls' ? new Set(state.polls.map(poll => poll.id)) : previous.polls,
        ask: tab === 'ask' || next === 'ask' ? new Set(state.questions.map(question => question.id)) : previous.ask,
      }));
    }
    setTab(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await session.sendChat(draft)) {
      setDraft(value => value === draft ? '' : value);
    }
  }
  const fileCount = state.files.length;

  return <section ref={panel} aria-label={t('Meeting collaboration')} className="@container flex min-h-0 w-full min-w-0 flex-col rounded-xl border bg-card p-3 text-card-foreground lg:flex-1">
    <Tabs value={tab} onValueChange={switchTab} className="min-h-0 min-w-0 flex-1 gap-3">
      <PageTabsList aria-label={t('Meeting tools')}>
        {([
          ['chat', t('Chat'), MessageSquare, false], ['files', fileCount ? tf('Files ({n})', { n: fileCount }) : t('Files'), Folder, false],
          ['board', t('Board'), Pencil, false], ['polls', t('Polls'), Vote, unseen.polls], ['ask', t('Q&A'), MessageCircleQuestion, unseen.ask],
        ] as const).map(([value, label, Icon, fresh]) => (
          <PageTabsTrigger key={value} value={value}>
            <Icon aria-hidden="true" className="hidden size-4 shrink-0 @[32rem]:block" />{label}
            {fresh && <span className="size-2 shrink-0 rounded-full bg-primary"><span className="sr-only">{t('New')}</span></span>}
          </PageTabsTrigger>
        ))}
      </PageTabsList>
      {!connected && <p role="status" className="text-sm text-muted-foreground">
        {state.connection === ConnectionState.Disconnected ? t('Room disconnected.') : t('Waiting for the room connection…')}
      </p>}
      {state.error && <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
        <span role="alert" className="text-sm">{state.error}</span>
        <Button size="icon-sm" variant="ghost" aria-label={t('Dismiss error')} onClick={() => session.report('')}><X /></Button>
      </div>}
      <TabsContent value="chat" className="flex min-h-0 min-w-0 flex-col gap-3">
        <ScrollArea asChild className="max-h-[42dvh] min-h-24 lg:max-h-none lg:min-h-0 lg:flex-1" viewportClassName="space-y-3 overscroll-contain">
          <div ref={log} role="log" aria-label={t('Group chat')} aria-live="polite" aria-relevant="additions"
            onScroll={e => { const el = e.currentTarget; nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48; }}>
            {state.messages.length === 0 && <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">{t('Start the room conversation.')}</p>}
            {state.messages.map(message => <div key={message.id} className="min-w-0 rounded-lg bg-muted/60 px-3 py-2">
              <bdi className="block text-xs font-semibold break-all">{senderLabel(message.sender, room)}</bdi>
              <p dir="auto" className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.text}</p>
            </div>)}
          </div>
        </ScrollArea>
        {state.roomOnly && <p className="shrink-0 text-sm text-muted-foreground">{t('Chat goes to your breakout room only.')}</p>}
        <form onSubmit={submit} className="flex shrink-0 items-end gap-2">
          <Textarea value={draft} onChange={e => setDraft(e.target.value)} aria-label={t('Message everyone in the room')}
            placeholder={t('Message everyone…')} maxLength={CHAT_LENGTH} rows={2} disabled={!connected}
            className="max-h-36 min-h-12 min-w-0 resize-y"
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }} />
          <Button type="submit" size="icon-lg" aria-label={t('Send message')} disabled={!connected || state.sendingChat || !draft.trim()}>
            <Send />
          </Button>
        </form>
      </TabsContent>
      <TabsContent value="files" className="flex min-h-0 min-w-0 flex-col">
        <ScrollArea className="lg:flex-1" viewportClassName="space-y-3">
          <Button type="button" variant="outline" disabled={!connected} aria-describedby={fileHint} onClick={() => input.current?.click()}>
            <Paperclip />{t('Share a file')}
          </Button>
          <input type="file" ref={input} hidden onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void session.sendFile(file);
          }} />
          <p id={fileHint} className="text-sm text-muted-foreground">{t('Shared with people here now. Up to 4 MiB per file, 8 files and 16 MiB on this device.')}</p>
          {fileCount === 0 && <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">{t('No files shared yet.')}</p>}
          <ul aria-label={t('Room files')} aria-live="polite" className="space-y-2">
            {state.files.map(file => <li key={file.id} className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
              <div className="min-w-0 flex-1 basis-32">
                <bdi className="block break-all font-medium">{file.name}</bdi>
                <p className="text-xs break-all text-muted-foreground">
                  <bdi>{senderLabel(file.sender, room)}</bdi> · {Math.ceil(file.size / 1024)} KiB
                  {file.status === 'sending' && t(' · Sending…')}{file.status === 'receiving' && t(' · Receiving…')}
                </p>
              </div>
              {file.url && <>
                <Button asChild size="icon" variant="outline"><a href={file.url} download={file.name}
                  aria-label={tf('Download {name}', { name: file.name })}><Download /></a></Button>
                <Button size="icon" variant="ghost" aria-label={tf('Remove {name} from this device', { name: file.name })}
                  onClick={() => session.removeFile(file.id)}><X /></Button>
              </>}
            </li>)}
          </ul>
        </ScrollArea>
      </TabsContent>
      <TabsContent value="polls" className="flex min-h-0 min-w-0 flex-col">
        <ScrollArea className="max-h-[60dvh] lg:max-h-none lg:flex-1" viewportClassName="overscroll-contain">
          <PollsPanel session={session} state={state} connected={connected} room={room} />
        </ScrollArea>
      </TabsContent>
      <TabsContent value="ask" className="flex min-h-0 min-w-0 flex-col">
        <ScrollArea className="max-h-[60dvh] lg:max-h-none lg:flex-1" viewportClassName="overscroll-contain">
          <QuestionsPanel session={session} state={state} connected={connected} room={room} />
        </ScrollArea>
      </TabsContent>
      <TabsContent value="board" className="flex min-h-0 min-w-0 flex-col">
        <ScrollArea className="lg:flex-1">
          <MeetingWhiteboard key={state.connection} strokes={state.strokes} connected={connected} notice={state.boardNotice}
            draw={(ink, points) => session.draw(ink, points)} clear={() => session.clearBoard()} sync={() => session.sync()} />
        </ScrollArea>
      </TabsContent>
    </Tabs>
  </section>;
}

export function MeetingCollaboration({ room, onActivity, audience }: {
  room: Room; onActivity?: ActivityHandler;
  /** In a breakout room, the people chat reaches. */
  audience?: string[];
}) {
  const session = useMemo(() => new MeetingCollaborationSession(room), [room]);
  return <CollaborationPanel key={session.key} session={session} onActivity={onActivity} audience={audience} />;
}
