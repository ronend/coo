import { request } from '../http';

export type Status = 'uploading' | 'processing' | 'ready' | 'failed';

export interface Field {
  key: string;
  label: string;
  value: string;
  type: 'text' | 'date' | 'number';
  sensitive: boolean;
  page: number;
  check: boolean;
  edited: boolean;
}

export interface PaperFile {
  fileId: string;
  name: string;
  secondaryName: string | null;
  originalFileName: string;
  contentType: string;
  createdAt: string;
  status: Status;
  error: string | null;
  docType: string | null;
  summary: string | null;
}

export type FileDetails = PaperFile & { fields: Field[] };

export interface FileList {
  files: PaperFile[];
  filters: { docTypes: string[]; fieldKeys: string[] };
}

export interface Changes {
  name?: string;
  secondaryName?: string;
  docType?: string;
  fields?: Record<string, string>;
}

const FILES = '/api/papers/files';
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const listFiles = (query: URLSearchParams) => request<FileList>(`${FILES}?${query}`);
export const getFile = (id: string) => request<FileDetails>(`${FILES}/${id}`);
export const correctFile = (id: string, changes: Changes) => request<FileDetails>(`${FILES}/${id}`, json('PATCH', changes));
export const deleteFile = (id: string) => request<void>(`${FILES}/${id}`, { method: 'DELETE' });
export const getLink = (id: string, inline: boolean) =>
  request<{ url: string }>(`${FILES}/${id}/download${inline ? '?inline=true' : ''}`).then((r) => r.url);

/** Register a file, then send it straight to S3. */
export async function uploadFile(
  file: File, name: string, onProgress: (percent: number) => void, signal: AbortSignal,
): Promise<void> {
  const started = await request<{ file: PaperFile; upload: { url: string; fields: Record<string, string> } }>(
    FILES, json('POST', { name, fileName: file.name, contentType: file.type, size: file.size }),
  );
  try {
    await new Promise<void>((resolve, reject) => {
      const form = new FormData();
      for (const [key, value] of Object.entries(started.upload.fields)) form.append(key, value);
      form.append('file', file);
      const failed = () => reject(new Error("The upload didn't finish. Try again."));
      const xhr = new XMLHttpRequest(); // fetch can't report upload progress
      xhr.upload.onprogress = (e) => onProgress(Math.round((e.loaded / e.total) * 100));
      xhr.onload = () => (xhr.status < 300 ? resolve() : failed());
      xhr.onerror = xhr.onabort = failed;
      signal.addEventListener('abort', () => xhr.abort());
      xhr.open('POST', started.upload.url);
      if (signal.aborted) failed();
      else xhr.send(form);
    });
  } catch (error) {
    await deleteFile(started.file.fileId).catch(() => {}); // else it expires after a day
    throw error;
  }
}
