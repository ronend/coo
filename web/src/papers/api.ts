import { request } from '../http';

export interface PaperFile {
  fileId: string;
  name: string;
}

export const listFiles = () => request<{ files: PaperFile[] }>('/api/papers/files');
