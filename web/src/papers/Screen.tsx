import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';

interface Props {
  title: string;
  /** Buttons before Close. */
  controls?: ReactNode;
  onClose: () => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  children: ReactNode;
}

/** A window over the whole screen, for looking at one file. */
export function Screen({ title, controls, onClose, onKeyDown, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog ref={dialog} className="viewer" aria-label={title} onClose={onClose} onKeyDown={onKeyDown}>
      <div className="bar">
        <strong>{title}</strong>
        <div className="actions">
          {controls}
          <button onClick={() => dialog.current!.close()}>Close</button>
        </div>
      </div>
      {children}
    </dialog>
  );
}
