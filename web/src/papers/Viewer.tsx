import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { Screen } from './Screen';

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 8;
const STEP = 1.4;
/** Kept free around the picture at first: at the sides, and above and below, where the zoom buttons are. */
const margins = (room: Size) => (room.width < 760 ? { x: 12, y: 72 } : { x: 80, y: 72 });
/** Safari's own event for a pinch. */
interface Gesture extends UIEvent { scale: number; clientX: number; clientY: number }
interface Size { width: number; height: number }
/** A point inside the stage that should stay still while zooming. */
interface Point { x: number; y: number }

interface Props {
  url: string;
  title: string;
  onClose: () => void;
}

/** One picture, at its own size or as large as fits. */
export function Viewer({ url, title, onClose }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1); // 1 is the size it opens at
  const [room, setRoom] = useState<Size>();
  const [picture, setPicture] = useState<Size>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const box = stage.current!;
    // The outer size, because scrollbars come and go.
    const watch = new ResizeObserver(() => setRoom({ width: box.offsetWidth, height: box.offsetHeight }));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  function zoomTo(wanted: number, point?: Point) {
    const box = stage.current!;
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, wanted));
    const { x, y } = point ?? { x: box.clientWidth / 2, y: box.clientHeight / 2 };
    const image = box.querySelector('img')!;
    // Where the point is on the picture, as a share of its size.
    const before = image.getBoundingClientRect();
    const { left, top } = box.getBoundingClientRect();
    const across = (left + x - before.left) / before.width;
    const down = (top + y - before.top) / before.height;
    flushSync(() => setZoom(next));
    const after = image.getBoundingClientRect();
    box.scrollBy(after.left + across * after.width - left - x, after.top + down * after.height - top - y);
  }

  const latest = useRef(zoomTo);
  latest.current = zoomTo;
  const current = useRef(zoom);
  current.current = zoom;

  // React can't stop the page itself from zooming, so listen directly.
  useEffect(() => {
    const box = stage.current!;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return; // plain scrolling moves the picture
      event.preventDefault(); // a trackpad pinch arrives as Ctrl and wheel
      const { left, top } = box.getBoundingClientRect();
      latest.current(current.current * Math.exp(-event.deltaY / 200), { x: event.clientX - left, y: event.clientY - top });
    };
    let from = 1;
    const pinch = (event: Event) => {
      event.preventDefault();
      const { scale, clientX, clientY } = event as Gesture;
      const { left, top } = box.getBoundingClientRect();
      if (event.type === 'gesturestart') from = current.current;
      else latest.current(from * scale, { x: clientX - left, y: clientY - top });
    };
    box.addEventListener('wheel', wheel, { passive: false });
    box.addEventListener('gesturestart', pinch);
    box.addEventListener('gesturechange', pinch);
    return () => {
      box.removeEventListener('wheel', wheel);
      box.removeEventListener('gesturestart', pinch);
      box.removeEventListener('gesturechange', pinch);
    };
  }, []);

  function keys(event: KeyboardEvent) {
    if (!picture || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') zoomTo(zoom * STEP);
    else if (event.key === '-') zoomTo(zoom / STEP);
    else if (event.key === '0') zoomTo(1);
  }

  function drag(event: PointerEvent) {
    // Touch screens already scroll by dragging.
    if (event.pointerType === 'mouse' && event.buttons === 1) stage.current!.scrollBy(-event.movementX, -event.movementY);
  }

  const free = room && margins(room);
  // Never larger than the picture is, so a small one isn't blown up.
  const fit = free && picture
    && Math.min(1, (room.width - 2 * free.x) / picture.width, Math.max(50, room.height - 2 * free.y) / picture.height);
  const buttons = (
    <>
      <button aria-label="Zoom out" disabled={!picture || zoom <= MIN_ZOOM} onClick={() => zoomTo(zoom / STEP)}>−</button>
      <button aria-label="Back to the first size" title="Back to the first size" disabled={!picture} onClick={() => zoomTo(1)}>{Math.round(zoom * 100)}%</button>
      <button aria-label="Zoom in" disabled={!picture || zoom >= MAX_ZOOM} onClick={() => zoomTo(zoom * STEP)}>+</button>
    </>
  );
  return (
    <Screen title={title} zoom={buttons} onClose={onClose} onKeyDown={keys}>
      <div ref={stage} className={zoom > 1 ? 'stage zoomed' : 'stage'} tabIndex={0} onPointerMove={drag}>
        {failed && <p role="alert">The picture can't be shown. Close this and try again.</p>}
        <img
          src={url} alt={title} draggable={false} hidden={failed}
          style={fit ? { width: picture.width * fit * zoom, height: picture.height * fit * zoom } : { visibility: 'hidden' }}
          onLoad={(e) => setPicture({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
          onError={() => setFailed(true)}
          onDoubleClick={(e) => {
            const { left, top } = stage.current!.getBoundingClientRect();
            zoomTo(zoom > 1 ? 1 : 2.5, { x: e.clientX - left, y: e.clientY - top });
          }}
        />
      </div>
    </Screen>
  );
}
