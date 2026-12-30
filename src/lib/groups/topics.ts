import { z } from 'zod';

/** A subject of its own inside a group. The list is part of the encrypted group state, in the order shown. */
export interface GroupTopic {
  id: string;
  name: string;
  /** One emoji shown before the name. */
  icon?: string;
}

export const MAX_TOPICS = 30;
export const MAX_TOPIC_NAME = 40;
/** The topic a message belongs to, inside its encryption. Without one it is in General. */
export const TOPIC_TAG = 'topic';
/** Everything outside a topic, and what was in a topic that is gone. */
export const GENERAL = '';

const TOPIC_ID = /^[\w-]{1,32}$/;

export const topicsSchema = z.array(z.object({
  id: z.string().regex(TOPIC_ID),
  name: z.string().min(1).max(80),
  icon: z.string().max(32).optional(),
})).max(100);

export const newTopicId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 12);

export const topicTagOf = (message: { tags: string[][] }): string | undefined =>
  message.tags.find(([name, value]) => name === TOPIC_TAG && value)?.[1];

/** The topic a message names, as long as the group still has it. */
export function topicFor(message: { tags: string[][] }, topics: readonly { id: string }[]): string {
  const id = topicTagOf(message);
  return id && topics.some((topic) => topic.id === id) ? id : GENERAL;
}

/**
 * Message id -> its topic. A reply without a topic (from an app that doesn't know them) belongs
 * with the message it answers (`parentOf`). `messages` is oldest first.
 */
export function sortIntoTopics<T extends { id: string; tags: string[][] }>(
  messages: readonly T[], topics: readonly GroupTopic[], parentOf: (message: T) => string | undefined,
): Map<string, string> {
  const result = new Map<string, string>();
  for (const message of messages) {
    const parent = topicTagOf(message) ? undefined : parentOf(message);
    result.set(message.id, (parent && result.get(parent)) || topicFor(message, topics));
  }
  return result;
}

/**
 * The name a topic's read position, draft and notification go by. The group's own id stands for
 * all of it: reading the group reads every topic.
 */
export const topicRoom = (groupId: string, topic: string) => `${groupId}/${topic}`;

export function splitRoom(room: string): { chat: string; topic?: string } {
  const at = room.indexOf('/');
  return at === -1 ? { chat: room } : { chat: room.slice(0, at), topic: room.slice(at + 1) };
}

/** Where a topic opens, on top of the group's own path. */
export const topicSearch = (topic: string) => (topic ? `?topic=${encodeURIComponent(topic)}` : '');
