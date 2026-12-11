import { useCallback, useState } from 'react';
import { toPng } from 'html-to-image';
import { toast } from 'sonner';
import { downloadFile } from '@/lib/charts/export';

interface ExportImageOptions {
  ref: React.RefObject<HTMLElement | null>;
  title: string;
}

interface SavedStyle {
  el: HTMLElement;
  height: string;
  maxHeight: string;
  overflow: string;
  flex: string;
  minHeight: string;
  display: string;
}

function saveAndOverride(el: HTMLElement, overrides: Partial<CSSStyleDeclaration>): SavedStyle {
  const saved: SavedStyle = {
    el,
    height: el.style.height,
    maxHeight: el.style.maxHeight,
    overflow: el.style.overflow,
    flex: el.style.flex,
    minHeight: el.style.minHeight,
    display: el.style.display,
  };
  Object.assign(el.style, overrides);
  return saved;
}

function restoreStyles(saved: SavedStyle[]) {
  for (const s of saved) {
    s.el.style.height = s.height;
    s.el.style.maxHeight = s.maxHeight;
    s.el.style.overflow = s.overflow;
    s.el.style.flex = s.flex;
    s.el.style.minHeight = s.minHeight;
    s.el.style.display = s.display;
  }
}

export function useExportDashboardImage() {
  const [exporting, setExporting] = useState(false);

  const exportImage = useCallback(async ({ ref, title }: ExportImageOptions) => {
    const root = ref.current;
    if (!root || exporting) return;

    setExporting(true);
    const toastId = toast.loading('Exporting dashboard…');
    const saved: SavedStyle[] = [];

    try {
      const chatSidebar = root.querySelector<HTMLElement>('[data-dashboard-chat-sidebar]');
      if (chatSidebar) {
        saved.push(saveAndOverride(chatSidebar, { display: 'none' }));
      }

      const gridScroll = root.querySelector<HTMLElement>('[data-dashboard-grid-scroll]');
      if (gridScroll) {
        const fullHeight = gridScroll.scrollHeight;
        saved.push(
          saveAndOverride(gridScroll, {
            height: `${fullHeight}px`,
            maxHeight: 'none',
            overflow: 'visible',
          }),
        );
      }

      // Walk up from grid to root, releasing any flex/height constraints that
      // would clip the expanded content during capture.
      let node: HTMLElement | null = gridScroll?.parentElement ?? null;
      while (node && node !== root.parentElement) {
        saved.push(
          saveAndOverride(node, {
            height: 'auto',
            maxHeight: 'none',
            minHeight: '0',
            flex: 'none',
            overflow: 'visible',
          }),
        );
        node = node.parentElement;
      }

      // Allow the browser to apply layout changes before capturing.
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));

      const dataUrl = await toPng(root, {
        pixelRatio: 2,
        cacheBust: true,
        backgroundColor: '#ffffff',
        filter: (node) => {
          const el = node as Element;
          return !el.classList || !el.classList.contains('no-capture');
        },
        width: root.offsetWidth,
        height: root.offsetHeight,
      });

      const filename = (title.replace(/[^a-z0-9]/gi, '_').toLowerCase() || 'dashboard') + '.png';
      downloadFile(dataUrl, filename);
      toast.success('Dashboard image downloaded', { id: toastId });
    } catch (err) {
      console.error('Failed to export dashboard:', err);
      toast.error('Could not export dashboard', { id: toastId });
    } finally {
      restoreStyles(saved);
      setExporting(false);
    }
  }, [exporting]);

  return { exportImage, exporting };
}
