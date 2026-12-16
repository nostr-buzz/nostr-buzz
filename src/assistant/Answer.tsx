import { ScrollArea } from '@/components/ui/scroll-area';
import { Lexer, type MarkedToken, type Token } from 'marked';
import { Fragment, useMemo, type ReactNode } from 'react';
import type { Source } from './api';

const codeTokens =
  /(\/\/[^\n]*|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:const|let|function|async|await|return|import|from|export|type|interface|class|def|for|in|if|else|true|false|null|None|new|throw|try|catch|yield)\b|\b\d+(?:\.\d+)?\b)/g;

function code(text: string) {
  return text.split(codeTokens).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <span key={i} className={/^\/\/|^#/.test(part) ? 'comment' : /^["']/.test(part) ? 'literal' : 'keyword'}>
        {part}
      </span>
    ),
  );
}

function render(tokens: Token[], sources: Source[]): ReactNode {
  return tokens.map((token, i) => {
    const item = token as MarkedToken;
    const inner = (children: Token[]) => render(children, sources);
    let node: ReactNode;
    switch (item.type) {
      case 'space':
      case 'def':
        break;
      case 'text':
        node = item.tokens ? inner(item.tokens) : item.text;
        break;
      case 'paragraph':
        node = <p>{inner(item.tokens)}</p>;
        break;
      case 'heading':
        node = <h3>{inner(item.tokens)}</h3>;
        break;
      case 'strong':
        node = <strong>{inner(item.tokens)}</strong>;
        break;
      case 'em':
        node = <em>{inner(item.tokens)}</em>;
        break;
      case 'del':
        node = <del>{inner(item.tokens)}</del>;
        break;
      case 'hr':
        node = <hr />;
        break;
      case 'br':
        node = <br />;
        break;
      case 'blockquote':
        node = <blockquote>{inner(item.tokens)}</blockquote>;
        break;
      case 'code':
        node = (
          <ScrollArea asChild axis="x">
            <pre dir="ltr">
              <code>{code(item.text)}</code>
            </pre>
          </ScrollArea>
        );
        break;
      case 'codespan':
        node = <code>{item.text}</code>;
        break;
      case 'list':
        node = item.ordered ? (
          <ol start={item.start || undefined}>{inner(item.items)}</ol>
        ) : (
          <ul>{inner(item.items)}</ul>
        );
        break;
      case 'list_item':
        node = <li>{inner(item.tokens)}</li>;
        break;
      case 'link': {
        // Only retrieval-backed sources may navigate outside the widget. Model-proposed links remain text.
        const source = sources.find((s) => s.url === item.href);
        node = source ? (
          <a href={source.url} target="_blank" rel="noopener noreferrer">
            {inner(item.tokens)}
          </a>
        ) : (
          inner(item.tokens)
        );
        break;
      }
      case 'image':
        node = item.text;
        break;
      case 'table':
        node = (
          <ScrollArea asChild axis="x">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {item.header.map((cell, j) => (
                      <th key={j}>{inner(cell.tokens)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {item.rows.map((row, j) => (
                    <tr key={j}>
                      {row.map((cell, k) => (
                        <td key={k}>{inner(cell.tokens)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </ScrollArea>
        );
        break;
      default:
        node = item.raw;
    }
    return <Fragment key={i}>{node}</Fragment>;
  });
}

export function Answer({ content, sources }: { content: string; sources?: Source[] }) {
  const body = useMemo(() => {
    try {
      return render(Lexer.lex(content), sources ?? []);
    } catch {
      return content;
    }
  }, [content, sources]);
  return (
    <div className="answer" dir="auto">
      {body}
    </div>
  );
}
