// The page address holds what is on screen: the open document and the filters.
import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
window.addEventListener('popstate', changed);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useParams(): URLSearchParams {
  return new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search));
}

/** The address with some parameters changed. An empty value removes one. */
export function withParams(changes: Record<string, string>): string {
  const params = new URLSearchParams(window.location.search);
  for (const [name, value] of Object.entries(changes)) {
    if (value) params.set(name, value);
    else params.delete(name);
  }
  return params.size ? `/?${params}` : '/';
}

/** The page with the cards of a subject. */
export const subjectUrl = (name: string) => `/?${new URLSearchParams({ page: 'subject', subject: name })}`;

/** Go to a new address. `replace` leaves no step for the Back button. */
export function go(url: string, replace = false) {
  window.history[replace ? 'replaceState' : 'pushState'](null, '', url);
  changed();
}
