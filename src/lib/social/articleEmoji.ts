import { Lexer, type MarkedToken, type Token } from 'marked';

/** Only Markdown prose can use an emoji definition. Code, links, image alt and raw HTML stay literal. */
export function articleEmojiText(body: string, title: string, summary: string): string {
  const text = [title, summary];
  function collect(tokens: Token[]) {
    for (const item of tokens) {
      const token = item as MarkedToken;
      switch (token.type) {
        case 'text':
          if (token.tokens) collect(token.tokens);
          else text.push(token.text);
          break;
        case 'paragraph': case 'heading': case 'em': case 'strong': case 'del': case 'list_item': case 'blockquote':
          collect(token.tokens);
          break;
        case 'list': collect(token.items); break;
        case 'table':
          for (const cell of [...token.header, ...token.rows.flat()]) collect(cell.tokens);
          break;
      }
    }
  }
  if (body.includes(':')) {
    try { collect(Lexer.lex(body, { gfm: true })); }
    catch { /* The reader also falls back to literal text if parsing fails. */ }
  }
  return text.join('\n');
}
