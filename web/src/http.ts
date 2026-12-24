import { getToken, renew } from './auth';

/** Call a service API and return its JSON. Throws an Error with a message to show. */
export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const send = () => fetch(path, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${getToken()}` },
  });
  const unreachable = () => {
    throw new Error("Can't reach the server. Check your connection and try again.");
  };
  let response = await send().catch(unreachable);
  if (response.status === 401) {
    // The token has expired. A trusted device gets a new one; otherwise the
    // browser goes to Cognito, which often signs in again without asking.
    if (!(await renew().catch(unreachable))) return new Promise(() => {});
    response = await send().catch(unreachable);
  }
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error?.message ?? 'Something went wrong. Try again.');
  return body;
}
