import { getToken, signIn } from './auth';

/** Call a service API and return its JSON. Throws an Error with a message to show. */
export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${getToken()}` },
  }).catch(() => {
    throw new Error("Can't reach the server. Check your connection and try again.");
  });
  if (response.status === 401) {
    // The token has expired. Cognito signs in again, often without asking.
    await signIn();
    return new Promise(() => {});
  }
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error?.message ?? 'Something went wrong. Try again.');
  return body;
}
