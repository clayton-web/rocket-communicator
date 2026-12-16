'use client';

import { Fragment, useMemo, useState } from 'react';
import {
  LONG_ANSWER_CHARS,
  leadingBlocks,
  parseInline,
  parseRichText,
  type RichBlock,
} from '@/lib/core-chat/rich-text';
import styles from '../core-chat.module.css';

function Inline({ text }: { text: string }) {
  const spans = parseInline(text);
  return (
    <>
      {spans.map((span, i) =>
        span.type === 'link' ? (
          <a key={i} href={span.url} target="_blank" rel="noopener noreferrer">
            {span.label}
          </a>
        ) : span.bold ? (
          <strong key={i}>{span.text}</strong>
        ) : (
          <Fragment key={i}>{span.text}</Fragment>
        ),
      )}
    </>
  );
}

function Lines({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {i > 0 ? <br /> : null}
          <Inline text={line} />
        </Fragment>
      ))}
    </>
  );
}

function Block({ block }: { block: RichBlock }) {
  switch (block.type) {
    case 'paragraph':
      return (
        <p className={styles.answerText}>
          <Lines text={block.text} />
        </p>
      );
    case 'heading': {
      const Tag = block.level === 1 ? 'h2' : 'h3';
      return (
        <Tag className={styles.answerHeading}>
          <Inline text={block.text} />
        </Tag>
      );
    }
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag className={styles.answerList}>
          {block.items.map((item, i) => (
            <li key={i}>
              <Inline text={item} />
            </li>
          ))}
        </Tag>
      );
    }
    case 'table':
      return (
        <div
          className={styles.tableScroll}
          role="region"
          aria-label="Table"
          // Scrollable regions must be reachable by keyboard.
          tabIndex={0}
        >
          <table className={styles.table}>
            <thead>
              <tr>
                {block.header.map((cell, i) => (
                  <th key={i} scope="col">
                    <Inline text={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c}>
                      <Inline text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'code':
      return (
        <pre className={styles.code}>
          <code>{block.text}</code>
        </pre>
      );
    case 'image':
      return (
        <div className={styles.linkCard}>
          <span>
            <span className={styles.linkCardLabel}>Image</span>
            <a href={block.url} target="_blank" rel="noopener noreferrer">
              {block.alt || block.url.substring(block.url.lastIndexOf('/') + 1)}
            </a>
          </span>
        </div>
      );
    case 'document':
      return (
        <div className={styles.linkCard}>
          <span>
            <span className={styles.linkCardLabel}>Document</span>
            <a href={block.url} target="_blank" rel="noopener noreferrer">
              {block.name}
            </a>
          </span>
        </div>
      );
  }
}

/**
 * A formatted answer. Delegated results (for example work done by one of the owner's Grok
 * Bots) arrive as ordinary answer text and are shown the same way; there is no bot-specific UI.
 */
export function RichAnswer({ text }: { text: string }) {
  const blocks = useMemo(() => parseRichText(text), [text]);
  const [expanded, setExpanded] = useState(false);
  const long = text.length > LONG_ANSWER_CHARS;
  const shown = long && !expanded ? leadingBlocks(blocks, LONG_ANSWER_CHARS) : blocks;
  return (
    <div className={styles.answer}>
      {shown.map((block, i) => (
        <Block key={i} block={block} />
      ))}
      {long ? (
        <button
          type="button"
          className={styles.textButton}
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      ) : null}
    </div>
  );
}
