// Whether the open document can be edited, and which of its boxes have changes that aren't saved.
import { createContext, useContext, useEffect, useId } from 'react';

interface Lock {
  unlocked: boolean;
  unsaved: Set<string>;
}

export const LockContext = createContext<Lock>({ unlocked: false, unsaved: new Set() });
export const useUnlocked = () => useContext(LockContext).unlocked;

/** Note that a box has a change that isn't saved. */
export function useUnsaved(changed: boolean) {
  const { unsaved } = useContext(LockContext);
  const id = useId();
  useEffect(() => {
    if (!changed) return;
    unsaved.add(id);
    return () => void unsaved.delete(id);
  }, [changed, id, unsaved]);
}
