import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { Answer } from './Answer';
import { readReply, sourcesOf, type AssistantConfig } from './api';
import { Conversation } from './conversation';
import { VoiceSetup } from './VoiceSetup';
import { preferredVoiceLanguage, voiceSetupLocale } from './voiceLanguage';

const config: AssistantConfig = {
  enabled: true,
  voiceEnabled: true,
  name: 'Nostr AI',
  welcome: 'Welcome',
  privacy: 'In memory',
  languages: ['en', 'fa', 'ar'],
  maxInputChars: 2000,
};
const fakeVoice = vi.hoisted(() => ({ stop: vi.fn(), mute: vi.fn(), listen: vi.fn(), expireAt: vi.fn() }));
const connect = vi.hoisted(() => vi.fn());
vi.mock('./voice', () => ({ connectVoice: connect }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('assistant output and session lifetime', () => {
  it('streams split UTF-8 and recognizes only a completed NDJSON reply', async () => {
    const bytes = new TextEncoder().encode('{"type":"delta","text":"سلام"}\n{"type":"done"}\n');
    const stream = new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    const text = vi.fn();
    await readReply(new Response(stream), text, vi.fn());
    expect(text).toHaveBeenCalledWith('سلام');
    await expect(readReply(new Response('{"type":"delta","text":"x"}'), vi.fn(), vi.fn())).rejects.toThrow(
      /before the answer finished/,
    );
  });

  it('renders syntax highlighting, literal HTML and only retrieved HTTPS links', () => {
    const sources = sourcesOf([
      { title: 'NIP-01', url: 'https://nostr.com/' },
      { title: 'secret', url: 'https://someone:secret@example.com/' },
      { title: 'bad', url: 'javascript:alert(1)' },
    ]);
    expect(sources).toHaveLength(1);
    const content =
      '<img src=x onerror=alert(1)>\n\n[reference](https://nostr.com/) [made up](https://elsewhere.test/)\n\n```js\nconst note = "hi"\n```';
    const { container } = render(<Answer content={content} sources={sources} />);
    expect(container.querySelector('img')).toBeNull();
    expect(Array.from(container.querySelectorAll('a')).map((a) => a.href)).toEqual(['https://nostr.com/']);
    expect(container.querySelector('.keyword')?.textContent).toBe('const');
    expect(container.querySelector('.literal')?.textContent).toBe('"hi"');
  });

  it('blocks recognizable credentials before creating a session or contacting a provider', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const chat = new Conversation(config);
    expect(await chat.send('nsec1example00')).toBe(false);
    expect(chat.snapshot().messages).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('disposes of a late grant after reset without sending the original draft', async () => {
    let settle!: (response: Response) => void;
    const fetch = vi.fn((_path: string, init: RequestInit) =>
      init.method === 'POST'
        ? new Promise<Response>((resolve) => {
            settle = resolve;
          })
        : Promise.resolve(new Response(null, { status: 204 })),
    );
    vi.stubGlobal('fetch', fetch);
    const chat = new Conversation(config);
    const send = chat.send('What are relays?');
    void chat.send('Duplicate');
    chat.clear();
    settle(Response.json({ token: 'disposable', expiresAt: Date.now() + 60000 }));
    await send;
    expect(fetch.mock.calls.map(([path, opt]) => [path, opt.method])).toEqual([
      ['/api/assistant/sessions', 'POST'],
      ['/api/assistant/sessions', 'DELETE'],
    ]);
    expect(chat.snapshot().messages).toHaveLength(0);
  });

  it('offers configured voice languages with native names and a browser-language default', () => {
    expect(preferredVoiceLanguage(['en', 'fa', 'ar'], ['fa-IR', 'en'])).toBe('fa');
    expect(preferredVoiceLanguage(['en', 'ar', 'ar-EG'], ['ar-EG'])).toBe('ar-EG');
    expect(preferredVoiceLanguage(['fa', 'ar'], ['de', 'ar-OM'])).toBe('ar');
    expect(preferredVoiceLanguage(['en', 'fa'], ['ja-JP'])).toBe('');
    const change = vi.fn(),
      start = vi.fn(),
      cancel = vi.fn();
    const view = render(
      <VoiceSetup
        languages={['en', 'fa', 'ar']}
        locale={voiceSetupLocale('fa-IR')}
        language="fa"
        change={change}
        start={start}
        cancel={cancel}
      />,
    );
    const select = view.getByRole('combobox', { name: 'زبان مکالمه' });
    expect(select).toHaveFocus();
    expect(select).toHaveValue('fa');
    expect(view.getByRole('option', { name: 'فارسی' })).toHaveValue('fa');
    expect(view.getByRole('option', { name: 'العربية' })).toHaveValue('ar');
    fireEvent.change(select, { target: { value: '' } });
    expect(change).toHaveBeenCalledWith('');
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole('button', { name: 'انصراف' }));
    expect(cancel).toHaveBeenCalledOnce();
    view.rerender(
      <VoiceSetup
        languages={['ar']}
        locale={voiceSetupLocale('ar-OM')}
        language=""
        change={change}
        start={start}
        cancel={cancel}
      />,
    );
    expect(view.getByRole('combobox', { name: 'لغة المحادثة' })).toHaveValue('');
    fireEvent.click(view.getByRole('button', { name: 'بدء المحادثة' }));
    expect(start).toHaveBeenCalledOnce();
  });

  it.each([
    ['fa', { language: 'fa' }],
    [undefined, {}],
    ['zz', {}],
  ] as const)(
    'starts voice with the supported language preference %s, then releases the mic and continues in text',
    async (language, expectedBody) => {
      vi.stubGlobal('isSecureContext', true);
      Object.defineProperty(navigator, 'mediaDevices', {
        value: { getUserMedia: vi.fn() },
        configurable: true,
      });
      const requests: string[] = [];
      const fetch = vi.fn(async (path: string, options: RequestInit) => {
        requests.push(options.method + ' ' + path);
        if (path.endsWith('sessions') && options.method === 'POST')
          return Response.json({ token: 'session', expiresAt: Date.now() + 60000 });
        if (path.endsWith('/voice') && options.method === 'POST')
          return Response.json({ url: 'wss://voice.test', token: 'grant', expiresAt: Date.now() + 60000 });
        if (path.endsWith('/history'))
          return Response.json({ messages: [{ role: 'assistant', content: 'Earlier speech' }] });
        if (path.endsWith('/chat'))
          return new Response('{"type":"delta","text":"Then text"}\n{"type":"done"}\n');
        return new Response(null, { status: 204 });
      });
      vi.stubGlobal('fetch', fetch);
      connect.mockImplementation(async (_grant, _signal, events) => {
        events.state('Listening');
        return fakeVoice;
      });
      const chat = new Conversation(config);
      await chat.startVoice(language);
      const voicePost = fetch.mock.calls.find(
        ([path, init]) => path.endsWith('/voice') && init.method === 'POST',
      );
      expect(voicePost?.[1].body).toBe(JSON.stringify(expectedBody));
      expect(chat.snapshot().voice).toBe('Listening');
      await chat.toggleMute();
      expect(fakeVoice.mute).toHaveBeenCalledWith(true);
      await chat.interrupt();
      expect(requests).toContain('POST /api/assistant/interrupt');
      chat.suspend();
      await chat.endVoice();
      expect(fakeVoice.stop).toHaveBeenCalledOnce();
      expect(requests).toContain('DELETE /api/assistant/voice');
      expect(chat.snapshot().messages[0].content).toBe('Earlier speech');
      await chat.send('Continue');
      expect(chat.snapshot().messages.at(-1)?.content).toBe('Then text');
      expect(requests.filter((request) => request === 'POST /api/assistant/sessions')).toHaveLength(1);
      chat.clear();
    },
  );
});
