const QUOTE_FLASH = 'chat-quote';
const SHOWN_MS = 2200;
/** How long to wait for the message to be drawn: a jump far back loads older pages first. */
const TRIES = 12;
const TRY_MS = 120;

let clear = 0;
let retry = 0;

/** The quoted words inside one drawn message, as a range over its text nodes. */
function rangeOf(text: Element, quote: string): Range | undefined {
  const nodes: Text[] = [];
  let whole = '';
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push(node as Text);
    whole += node.nodeValue ?? '';
  }
  const start = whole.indexOf(quote);
  if (start === -1) return undefined;
  const end = start + quote.length;
  const range = new Range();
  let offset = 0;
  let opened = false;
  for (const node of nodes) {
    const length = node.length;
    if (!opened && start < offset + length) {
      range.setStart(node, start - offset);
      opened = true;
    }
    if (opened && end <= offset + length) {
      range.setEnd(node, end - offset);
      return range;
    }
    offset += length;
  }
  return undefined;
}

/**
 * After a jump from a quoting reply, marks the quoted words in the replied message for a moment.
 * Uses the CSS Custom Highlight API, so message markup is never touched; browsers without it
 * only flash the bubble, as for any jump.
 */
export function flashQuote(messageId: string, quote: string): void {
  const registry = typeof CSS !== 'undefined' ? CSS.highlights : undefined;
  if (!registry || typeof Highlight === 'undefined') return;
  window.clearTimeout(clear);
  window.clearTimeout(retry);
  registry.delete(QUOTE_FLASH);
  let left = TRIES;
  const paint = () => {
    const text = document.getElementById(`msg-${messageId}`)?.querySelector('[data-message-text]');
    const range = text && rangeOf(text, quote);
    if (range) {
      registry.set(QUOTE_FLASH, new Highlight(range));
      clear = window.setTimeout(() => registry.delete(QUOTE_FLASH), SHOWN_MS);
    } else if (--left > 0) retry = window.setTimeout(paint, TRY_MS);
  };
  paint();
}
