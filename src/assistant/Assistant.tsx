import { ScrollArea } from '@/components/ui/scroll-area';
import {
  ArrowUp,
  AudioLines,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Maximize2,
  MessageCircle,
  Mic,
  MicOff,
  Minimize2,
  RotateCcw,
  Square,
  Volume2,
} from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Answer } from './Answer';
import { Conversation } from './conversation';
import { VoiceSetup } from './VoiceSetup';
import { preferredVoiceLanguage, voiceSetupCopy, voiceSetupLocale } from './voiceLanguage';
import type { AssistantConfig } from './api';

const starters = [
  'What is Nostr?',
  'How do I create a Nostr account?',
  'What are Nostr relays?',
  'What are Zaps?',
  'How does Nostr work?',
  'What is Nostr.buzz?',
  'How do I protect my private key?',
  'How is Nostr different from traditional social media?',
];
const heights = [12, 21, 34, 22, 38, 28, 18, 32, 24, 14, 28, 19];

function Tool({
  label,
  action,
  children,
  disabled,
}: {
  label: string;
  action(): void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button className="tool" type="button" disabled={disabled} aria-label={label} title={label} onClick={action}>
      {children}
    </button>
  );
}

function CopyAnswer({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!copied && !failed) return;
    const timer = window.setTimeout(() => {
      setCopied(false);
      setFailed(false);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [copied, failed]);
  return (
    <button
      className="copy"
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => setFailed(true),
        );
        if (!navigator.clipboard) setFailed(true);
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? 'Copied' : failed ? 'Select the answer to copy' : 'Copy answer'}
    </button>
  );
}

export function Assistant({ config, parentOrigin }: { config: AssistantConfig; parentOrigin: string }) {
  const [chat] = useState(() => new Conversation(config));
  const state = useSyncExternalStore(chat.subscribe, chat.snapshot);
  const [draft, setDraft] = useState('');
  const [more, setMore] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [showVoiceSetup, setShowVoiceSetup] = useState(false);
  const [voiceLanguage, setVoiceLanguage] = useState(() =>
    preferredVoiceLanguage(
      config.languages,
      navigator.languages.length ? navigator.languages : [navigator.language],
    ),
  );
  const locale = voiceSetupLocale(navigator.language);
  const voiceButton = useRef<HTMLButtonElement>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const pinned = useRef(true);
  const post = (type: string) => window.parent.postMessage({ type }, parentOrigin);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (
        event.source !== window.parent ||
        event.origin !== parentOrigin ||
        event.data?.type !== 'nostr-ai:display'
      )
        return;
      document.documentElement.dataset.theme = event.data.dark ? 'dark' : 'light';
      setExpanded(!!event.data.expanded);
      setMobile(!!event.data.mobile);
      if (!event.data.open) chat.suspend();
      else if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
    };
    const hide = () => {
      if (document.visibilityState === 'hidden') chat.suspend();
    };
    const pageHide = () => chat.clear();
    window.addEventListener('message', receive);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', pageHide);
    window.parent.postMessage({ type: 'nostr-ai:ready' }, parentOrigin);
    return () => {
      window.removeEventListener('message', receive);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', pageHide);
      chat.clear();
    };
  }, [parentOrigin, chat]);
  useEffect(() => {
    if (pinned.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [state.messages, state.error, state.busy]);
  function cancelVoiceSetup() {
    setShowVoiceSetup(false);
    requestAnimationFrame(() => voiceButton.current?.focus({ preventScroll: true }));
  }
  function submit(value: string) {
    if (state.busy || state.voice) return;
    const sending = chat.send(value);
    if (chat.snapshot().busy) {
      setDraft('');
      pinned.current = true;
    }
    void sending;
  }
  const working = state.busy || !!state.voice;
  const minimize = () => {
    chat.suspend();
    post('nostr-ai:minimize');
  };
  return (
    <main
      className="widget"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          if (confirmReset) setConfirmReset(false);
          else if (showVoiceSetup) cancelVoiceSetup();
          else minimize();
        }
      }}
    >
      <header>
        <span className="mark">
          <AudioLines aria-hidden="true" />
        </span>
        <div className="identity">
          <h1 tabIndex={-1} ref={heading}>
            {config.name}
          </h1>
          <p>Your guide to the decentralized web.</p>
        </div>
        <div className="tools">
          <Tool
            label="Reset conversation"
            action={() => setConfirmReset(true)}
            disabled={!state.messages.length && !state.voice}
          >
            <RotateCcw />
          </Tool>
          {!mobile && (
            <span className="expand">
              <Tool
                label={expanded ? 'Restore size' : 'Expand conversation'}
                action={() => post('nostr-ai:expand')}
              >
                {expanded ? <Minimize2 /> : <Maximize2 />}
              </Tool>
            </span>
          )}
          <Tool label="Minimize assistant" action={minimize}>
            <ChevronDown />
          </Tool>
        </div>
      </header>
      {confirmReset && (
        <div className="confirm" role="group" aria-label="Reset conversation">
          <span>Clear this conversation?</span>
          <button type="button" onClick={() => setConfirmReset(false)}>
            Keep
          </button>
          <button
            type="button"
            onClick={() => {
              chat.clear();
              setConfirmReset(false);
              setDraft('');
            }}
          >
            Clear
          </button>
        </div>
      )}
      <ScrollArea asChild className="thread-frame">
        <div
          className="thread"
          ref={log}
          aria-label="Conversation"
          role="region"
          tabIndex={0}
          onScroll={(event) => {
            const node = event.currentTarget;
            pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 70;
          }}
        >
          <div className="welcome">
            <span className="speaker">
              {config.name} <span className="ai">AI assistant</span>
            </span>
            <p>{config.welcome}</p>
          </div>
          {!state.messages.length && !state.voice && (
            <div className="starters">
              {starters.slice(0, more ? 8 : 4).map((question) => (
                <button
                  type="button"
                  disabled={working || showVoiceSetup}
                  key={question}
                  onClick={() => submit(question)}
                >
                  {question}
                </button>
              ))}
              <button type="button" className="more" aria-expanded={more} onClick={() => setMore(!more)}>
                {more ? 'Fewer questions' : 'More questions'}
              </button>
            </div>
          )}
          {state.messages.map(
            (m) =>
              m.content && (
                <article
                  className={'message ' + m.role}
                  key={m.id}
                  aria-label={m.role === 'user' ? 'You' : config.name}
                >
                  <span className="speaker">{m.role === 'user' ? 'You' : config.name}</span>
                  {m.role === 'user' ? (
                    <p dir="auto">{m.content}</p>
                  ) : (
                    <>
                      <Answer content={m.content} sources={m.sources} />
                      {!!m.sources?.length && (
                        <div className="sources" aria-label="Sources">
                          {m.sources.map((source) => (
                            <a key={source.url} href={source.url} rel="noopener noreferrer" target="_blank">
                              {source.title}
                              <ExternalLink />
                            </a>
                          ))}
                        </div>
                      )}
                      <CopyAnswer text={m.content} />
                    </>
                  )}
                </article>
              ),
          )}
          {state.busy && !state.voice && (
            <p className="activity" aria-hidden="true">
              <span />
              Thinking…
            </p>
          )}
        </div>
      </ScrollArea>
      <div className="bottom">
        {state.error && (
          <p role="alert" className="error">
            {state.error}
          </p>
        )}
        <p className="sr" role="status" aria-live="polite">
          {state.voice ??
            (state.busy ? 'Thinking' : state.messages.at(-1)?.role === 'assistant' ? 'Answer ready' : '')}
        </p>
        {state.voice ? (
          <div className="voice-panel">
            <div className="voice-state">
              <span
                className={
                  'wave phase-' +
                  state.voice.toLowerCase() +
                  ' intensity-' +
                  Math.min(4, Math.round(state.level * 7))
                }
                aria-hidden="true"
              >
                {heights.map((height, i) => (
                  <i key={i} className={'bar-' + height} />
                ))}
              </span>
              <strong>{state.muted && state.voice === 'Listening' ? 'Mic muted' : state.voice}</strong>
            </div>
            <div className="voice-actions">
              <Tool
                label={state.muted ? 'Unmute microphone' : 'Mute microphone'}
                action={() => void chat.toggleMute()}
                disabled={state.voice === 'Connecting'}
              >
                {state.muted ? <MicOff /> : <Mic />}
              </Tool>
              {state.blocked && (
                <Tool label="Play voice audio" action={() => void chat.play()}>
                  <Volume2 />
                </Tool>
              )}
              {(state.voice === 'Speaking' || state.voice === 'Thinking') && (
                <Tool label="Interrupt response" action={() => void chat.interrupt()}>
                  <Square />
                </Tool>
              )}
              <button type="button" className="mode" onClick={() => void chat.endVoice()}>
                <MessageCircle />
                Back to text
              </button>
            </div>
          </div>
        ) : showVoiceSetup ? (
          <VoiceSetup
            languages={config.languages}
            language={voiceLanguage}
            locale={locale}
            change={setVoiceLanguage}
            cancel={cancelVoiceSetup}
            start={() => {
              setShowVoiceSetup(false);
              void chat.startVoice(voiceLanguage);
            }}
          />
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit(draft);
            }}
          >
            <ScrollArea asChild className="w-full">
              <textarea
                rows={2}
                aria-label="Your message"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                maxLength={config.maxInputChars}
                dir="auto"
                placeholder="Ask about Nostr…"
                autoComplete="off"
                spellCheck={false}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    submit(draft);
                  }
                }}
              />
            </ScrollArea>
            <div className="composer-actions">
              {config.voiceEnabled && (
                <button
                  type="button"
                  ref={voiceButton}
                  className="mode"
                  disabled={working}
                  lang={locale}
                  onClick={() => setShowVoiceSetup(true)}
                >
                  <Mic aria-hidden="true" />
                  {voiceSetupCopy[locale].voice}
                </button>
              )}
              {state.busy ? (
                <button
                  type="button"
                  className="send"
                  aria-label="Stop response"
                  onClick={() => void chat.interrupt()}
                >
                  <Square />
                </button>
              ) : (
                <button
                  type="button"
                  className="send"
                  aria-label="Send message"
                  disabled={!draft.trim()}
                  onClick={() => submit(draft)}
                >
                  <ArrowUp />
                </button>
              )}
            </div>
          </form>
        )}
        <ScrollArea asChild axis="both">
          <details className="privacy">
            <summary>AI providers process what you send · Privacy</summary>
            <p>{config.privacy}</p>
            <p>Never type or speak a private key, password or recovery phrase.</p>
          </details>
        </ScrollArea>
      </div>
    </main>
  );
}
