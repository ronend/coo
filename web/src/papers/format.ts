import type { PaperDocument, Status } from './api';

export const DOC_TYPES = [
  'passport', 'driver_license', 'id_card', 'birth_certificate', 'visa', 'insurance',
  'vehicle_registration', 'medical', 'invoice', 'receipt', 'contract', 'bank_statement',
  'tax', 'certificate', 'letter', 'other',
];

const STATUS: Record<Status, string> = {
  uploading: 'Uploading…',
  processing: 'Reading…',
  ready: '',
  failed: 'No details',
};

/** What to say about a document's reading; nothing when all is well. */
export const statusText = (d: PaperDocument) =>
  // Its files changed and reading them again failed, so it still has the earlier details.
  d.status === 'failed' && d.extraction ? 'Details may be out of date' : STATUS[d.status];

/** "driver_license" as "Driver license". */
export function words(key: string): string {
  const text = key.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A stored date (2030-12-01) or time as "Dec 1, 2030". */
export function day(value: string): string {
  // A plain date has no time zone, so read it as local rather than UTC.
  const date = new Date(value.length === 10 ? `${value}T00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Only the last four characters; nothing at all for short values. */
export const masked = (value: string) => (value.length < 8 ? '••••' : `•••• ${value.slice(-4)}`);
