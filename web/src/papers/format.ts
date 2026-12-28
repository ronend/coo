import type { DocumentFile, PaperDocument, Status } from './api';

/** The files AI can read. Any other type can be stored, but is never sent to it. */
const READABLE: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
/** The pictures every browser can show, and that the API gives a link to show for. */
const PICTURES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'];

const ending = (name: string) => /\.(\w{1,10})$/.exec(name)?.[1].toLowerCase() ?? '';

/** A file's type. Browsers know it only for programs installed on the computer, so look at the name first. */
export function contentType(file: File): string {
  const known = READABLE[ending(file.name)];
  return known ?? (/^[\w.+-]+\/[\w.+-]+$/.test(file.type) ? file.type : 'application/octet-stream');
}
export const isReadable = (file: File) => Object.values(READABLE).includes(contentType(file));
export const isPdf = (file: DocumentFile) => file.contentType === 'application/pdf';
export const isPicture = (file: DocumentFile) => PICTURES.includes(file.contentType);
/** "DOCX", or nothing if the file's name doesn't say. */
export const extension = (file: DocumentFile) => ending(file.originalFileName).toUpperCase();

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

/** The same for names that look the same. The API compares them like this too. */
export const subjectKey = (name: string) =>
  name.normalize('NFKC').replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'").replace(/[\u2010-\u2014\u2212]/g, '-')
    .replace(/\p{Cf}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase();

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
