// Stable ban reasons shared with gKnuckle. Persist the id. Labels and the
// default duration are for people. Do not rename an id once it ships.
// The optional free-text detail is at most 160 characters.

export const BAN_DETAIL_MAX = 160;

export const BAN_REASONS = Object.freeze([
  { id: 'cheating', label: 'Cheating', defaultDuration: 'perm' },
  { id: 'exploiting', label: 'Exploiting', defaultDuration: 'perm' },
  { id: 'griefing', label: 'Griefing', defaultDuration: '1d' },
  { id: 'harassment', label: 'Harassment', defaultDuration: '7d' },
  { id: 'hate_speech', label: 'Hate speech', defaultDuration: 'perm' },
  { id: 'impersonation', label: 'Impersonation', defaultDuration: '14d' },
  { id: 'ban_evasion', label: 'Ban evasion', defaultDuration: 'perm' },
  { id: 'underage', label: 'Underage', defaultDuration: 'perm' },
  { id: 'spam', label: 'Spam', defaultDuration: '1h' },
  { id: 'other', label: 'Other', defaultDuration: '1d' },
]);

const BY_ID = new Map(BAN_REASONS.map(reason => [reason.id, reason]));

export function banReason(value) {
  const id = String(value ?? '').trim().toLowerCase();
  return BY_ID.get(id) || null;
}

export function banReasonId(value) {
  return banReason(value)?.id || '';
}

export function banDetail(value) {
  return String(value ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, BAN_DETAIL_MAX);
}

// Free-text reason kept for gKnuckle's existing `reason` field. The id travels
// beside it as reason_id. A blank detail falls back to the label.
export function banReasonText(id, detail) {
  const text = banDetail(detail);
  if (text) return text;
  return banReason(id)?.label || '';
}
