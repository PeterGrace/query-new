import { useEffect, useRef } from 'react';
import { toPng } from 'html-to-image';

interface UseDashboardThumbnailOptions {
  ref: React.RefObject<HTMLElement | null>;
  dashboardId: string;
  enabled: boolean;
  depsKey: string;
}

const DEBOUNCE_MS = 2500;
// Twice the home page card's screenshot width, so it stays sharp on 2x displays.
const THUMB_WIDTH = 800;
const THUMB_HEIGHT = 450;
const MAX_DATA_URL_LENGTH = 200_000;

async function renderThumbnail(element: HTMLElement): Promise<string | null> {
  let png: string;
  try {
    png = await toPng(element, {
      pixelRatio: 1,
      cacheBust: true,
      backgroundColor: '#ffffff',
      filter: (node) => {
        const el = node as Element;
        return !el.classList || !el.classList.contains('no-capture');
      },
    });
  } catch {
    return null;
  }

  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('image load failed'));
    img.src = png;
  }).catch(() => null);

  if (!img.width || !img.height) return null;

  const canvas = document.createElement('canvas');
  canvas.width = THUMB_WIDTH;
  canvas.height = THUMB_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Cover-crop: fill the whole canvas without distortion.
  const srcRatio = img.width / img.height;
  const dstRatio = THUMB_WIDTH / THUMB_HEIGHT;
  let sx = 0, sy = 0, sw = img.width, sh = img.height;
  if (srcRatio > dstRatio) {
    // Image is wider — crop horizontally
    sw = img.height * dstRatio;
    sx = (img.width - sw) / 2;
  } else {
    // Image is taller — crop from top (show the top of the dashboard)
    sh = img.width / dstRatio;
    sy = 0;
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, THUMB_WIDTH, THUMB_HEIGHT);

  // Step the quality down until it fits under the route's size cap. One that
  // never fits isn't sent: the route would refuse it on every change.
  for (const quality of [0.8, 0.6, 0.45]) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= MAX_DATA_URL_LENGTH) return dataUrl;
  }
  return null;
}

export function useDashboardThumbnail({
  ref,
  dashboardId,
  enabled,
  depsKey,
}: UseDashboardThumbnailOptions) {
  const lastSavedRef = useRef<string | null>(null);
  const inflightRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    const element = ref.current;
    if (!element) return;

    const timer = setTimeout(async () => {
      if (inflightRef.current) return;
      inflightRef.current = true;
      try {
        const dataUrl = await renderThumbnail(element);
        if (!dataUrl) return;
        if (dataUrl === lastSavedRef.current) return;

        const res = await fetch(`/api/dashboards/${dashboardId}/thumbnail`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ thumbnail: dataUrl }),
        });
        if (res.ok) {
          lastSavedRef.current = dataUrl;
        }
      } catch {
        // silent
      } finally {
        inflightRef.current = false;
      }
    }, DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [ref, dashboardId, enabled, depsKey]);
}
