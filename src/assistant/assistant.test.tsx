import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { Answer } from './Answer';
import { readReply, sourcesOf, type AssistantConfig } from './api';
import { Conversation } from './conversation';

const config: AssistantConfig = {
  enabled: true,
  name: 'Nostr AI',
  welcome: 'Welcome',
  privacy: 'In memory',
  languages: ['en', 'fa', 'ar'],
  maxInputChars: 2000,
};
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
});
