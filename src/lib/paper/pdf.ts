'use client';

import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';

// A paper as a multi-page PDF: each top-level block is captured on its own and
// placed on A4 pages, breaking between blocks (a block taller than a page is
// scaled down), so a chart is never cut in half.

const MARGIN = 40;

function hiddenForPrint(node: HTMLElement): boolean {
  return node.classList?.contains('paper-suggestion-bar') || node.classList?.contains('paper-drag-handle') || node.dataset?.noPrint === 'true';
}

export async function exportPaperPdf(root: HTMLElement, title: string): Promise<Blob> {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const contentWidth = pageWidth - MARGIN * 2;
  const background = getComputedStyle(document.body).backgroundColor || '#ffffff';
  let y = MARGIN;

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(22);
  const titleLines = pdf.splitTextToSize(title, contentWidth) as string[];
  pdf.text(titleLines, MARGIN, y + 18);
  y += titleLines.length * 26 + 12;

  const blocks = [...root.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.offsetHeight > 0);
  for (const block of blocks) {
    const dataUrl = await toPng(block, {
      backgroundColor: background,
      pixelRatio: 2,
      filter: (node) => !(node instanceof HTMLElement && hiddenForPrint(node)),
    });
    const scale = contentWidth / block.offsetWidth;
    let width = contentWidth;
    let height = block.offsetHeight * scale;
    const maxHeight = pageHeight - MARGIN * 2;
    if (height > maxHeight) {
      width *= maxHeight / height;
      height = maxHeight;
    }
    if (y + height > pageHeight - MARGIN) {
      pdf.addPage();
      y = MARGIN;
    }
    pdf.addImage(dataUrl, 'PNG', MARGIN, y, width, height);
    y += height + 6;
  }
  return pdf.output('blob');
}
