import type { MessageTone } from '@/contexts/AppContext';
import { t } from '@/lib/i18n';
import { TONE_LABELS } from '@/lib/sounds';

/**
 * How one chat alerts, where it differs from the settings. Only this person's devices know it.
 * Muting is apart from this (the `muted` list) and wins over it.
 */
export interface ChatAlerts {
  /** Its in-app sound. `none`: its notifications are silent too. */
  tone?: MessageTone | 'none';
  /** A group that alerts only for messages that @mention the user. */
  mentions?: true;
}

const TONES: readonly string[] = ['pop', 'chime', 'ding', 'drop', 'none'] satisfies ChatAlerts['tone'][];
const MAX_CHATS = 5000;

/** Saved or synced alerts by chat, checked: an unknown sound or chat is left out. */
export function readAlerts(value: unknown, isChat: (id: string) => boolean): Record<string, ChatAlerts> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, { tone?: unknown; mentions?: unknown } | null>);
  if (entries.length > MAX_CHATS) return undefined;
  const clean: Record<string, ChatAlerts> = {};
  for (const [id, item] of entries) {
    if (!isChat(id)) continue;
    const alerts: ChatAlerts = {
      ...(typeof item?.tone === 'string' && TONES.includes(item.tone) && { tone: item.tone as ChatAlerts['tone'] }),
      ...(item?.mentions === true && { mentions: true }),
    };
    if (alerts.tone || alerts.mentions) clean[id] = alerts;
  }
  return clean;
}

/** The same record with one chat changed; a chat with nothing of its own is dropped. */
export function withAlerts(all: Record<string, ChatAlerts> | undefined, id: string, change: { tone?: ChatAlerts['tone']; mentions?: boolean }): Record<string, ChatAlerts> {
  const { [id]: before, ...rest } = all ?? {};
  const tone = 'tone' in change ? change.tone : before?.tone;
  const mentions = change.mentions ?? before?.mentions;
  return tone || mentions ? { ...rest, [id]: { ...(tone && { tone }), ...(mentions && { mentions: true }) } } : rest;
}

/** What the chat's info shows beside "Alerts". */
export function alertsLabel({ tone, mentions }: ChatAlerts): string {
  if (mentions) return t('Mentions only');
  return tone === 'none' ? t('No sound') : tone ? t(TONE_LABELS[tone]) : t('Default');
}
