/** What the column beside Home can hold, in the order it is offered. */
export const WIDGETS = ['supporters', 'follow', 'trending', 'hot', 'rising', 'photos', 'live', 'events', 'articles', 'weather'] as const;
export type WidgetId = (typeof WIDGETS)[number];

/** The saved choice is one line, "trending,hot". Empty: the usual column, where parts take turns. */
export function readWidgets(value: string): WidgetId[] {
  const named = value.split(',');
  return [...new Set(named)].filter((id): id is WidgetId => (WIDGETS as readonly string[]).includes(id));
}

export const writeWidgets = (ids: readonly WidgetId[]): string => ids.join(',');
