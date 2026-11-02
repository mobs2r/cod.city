// Plus-rep comments. The shape is the one a later Omerta share can use:
//   { id, subject: { kind: 'player', id }, author: { id, name }, body, tone: 'plus', createdAt, source }
// `source` is `cod.city` here. Omerta would write the same fields with source `omerta`.
// Author and subject ids are cod.city public ids, never a Steam, Discord, or other platform id.

import { cleanName, cleanText, PUBLIC_ID } from './text.mjs';

export const COMMENT_MAX = 160;

export function commentBody(value) {
  return cleanText(value, COMMENT_MAX);
}

export function commentRecord({ id, subjectId, authorId, authorName, body, createdAt, source = 'cod.city' } = {}) {
  const text = commentBody(body);
  const when = typeof createdAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(createdAt) ? createdAt : '';
  if (!PUBLIC_ID.test(id || '') || !PUBLIC_ID.test(subjectId || '') || !PUBLIC_ID.test(authorId || '') || !text || !when) return null;
  if (source !== 'cod.city' && source !== 'omerta') return null;
  return {
    id,
    subject: { kind: 'player', id: subjectId },
    author: { id: authorId, name: cleanName(authorName) },
    body: text,
    tone: 'plus',
    createdAt: when,
    source,
  };
}
