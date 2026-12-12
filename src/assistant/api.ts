import { sanitizeUrl } from '@/lib/sanitize';

export interface AssistantConfig {
  enabled: boolean;
  voiceEnabled: boolean;
  name: string;
  welcome: string;
  languages: string[];
  privacy: string;
  maxInputChars: number;
}
export interface Session {
  token: string;
  expiresAt: number;
}
export interface Source {
  title: string;
  url: string;
}
export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: Source[];
}
export interface Grant {
  url: string;
  token: string;
  expiresAt: number;
  participantIdentity: string;
  agentIdentity: string;
}

export function sourcesOf(input: unknown): Source[] {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 8).flatMap((item) => {
    const url = sanitizeUrl(item?.url);
    return url && typeof item.title === 'string' && !new URL(url).username && !new URL(url).password
      ? [{ title: item.title.slice(0, 180), url }]
      : [];
  });
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function request(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: object;
    signal?: AbortSignal;
    keepalive?: boolean;
  } = {},
) {
  const { method = 'GET', token, signal, keepalive, body } = options;
  const response = await fetch('/api/assistant' + path, {
    method,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal,
    keepalive,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ApiError(
      response.status,
      typeof data?.error === 'string'
        ? data.error.slice(0, 200)
        : 'The assistant is unavailable. Please try again.',
    );
  }
  return response;
}

export async function readReply(
  response: Response,
  onText: (text: string) => void,
  onSources: (sources: Source[]) => void,
) {
  if (!response.body) throw new Error('No response received. Please try again.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '',
    length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      if (buffer.length > 128_000) throw new Error('The response is too long.');
      let boundary: number;
      while ((boundary = buffer.indexOf('\n')) >= 0 || (done && buffer.length)) {
        const end = boundary < 0 ? buffer.length : boundary;
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (!line) continue;
        const event = JSON.parse(line);
        if (event.type === 'done') return;
        if (event.type === 'error')
          throw new Error(
            typeof event.error === 'string' ? event.error.slice(0, 200) : 'The response was interrupted.',
          );
        if (event.type === 'sources') onSources(sourcesOf(event.sources));
        if (event.type === 'delta' && typeof event.text === 'string') {
          length += event.text.length;
          if (length > 64_000) throw new Error('The response is too long.');
          onText(event.text);
        }
      }
      if (done) throw new Error('The connection closed before the answer finished.');
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
