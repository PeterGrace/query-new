import { toPng, toSvg } from 'html-to-image';
import { jsPDF } from 'jspdf';

export type ExportFormat = 'png' | 'svg' | 'pdf';

export interface ExportOptions {
  backgroundColor?: string;
  pixelRatio?: number;
  filename?: string;
}

const defaultOptions: ExportOptions = {
  backgroundColor: '#ffffff',
  pixelRatio: 2,
  filename: 'chart',
};

export async function exportChart(
  element: HTMLElement,
  format: ExportFormat,
  options: ExportOptions = {}
): Promise<Blob | string> {
  const opts = { ...defaultOptions, ...options };

  switch (format) {
    case 'png':
      return exportToPng(element, opts);
    case 'svg':
      return exportToSvg(element, opts);
    case 'pdf':
      return exportToPdf(element, opts);
    default:
      throw new Error(`Unsupported export format: ${format}`);
  }
}

async function exportToPng(
  element: HTMLElement,
  options: ExportOptions
): Promise<string> {
  return toPng(element, {
    backgroundColor: options.backgroundColor,
    pixelRatio: options.pixelRatio,
  });
}

async function exportToSvg(
  element: HTMLElement,
  options: ExportOptions
): Promise<string> {
  return toSvg(element, {
    backgroundColor: options.backgroundColor,
  });
}

async function exportToPdf(
  element: HTMLElement,
  options: ExportOptions
): Promise<Blob> {
  const dataUrl = await toPng(element, {
    backgroundColor: options.backgroundColor,
    pixelRatio: options.pixelRatio,
  });

  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'px',
  });

  const imgWidth = element.offsetWidth;
  const imgHeight = element.offsetHeight;
  const pdfWidth = pdf.internal.pageSize.getWidth();
  const pdfHeight = pdf.internal.pageSize.getHeight();
  const ratio = Math.min(pdfWidth / imgWidth, pdfHeight / imgHeight) * 0.9;
  const x = (pdfWidth - imgWidth * ratio) / 2;
  const y = (pdfHeight - imgHeight * ratio) / 2;

  pdf.addImage(dataUrl, 'PNG', x, y, imgWidth * ratio, imgHeight * ratio);

  return pdf.output('blob');
}

export function downloadFile(data: Blob | string, filename: string): void {
  const link = document.createElement('a');
  link.download = filename;

  if (typeof data === 'string') {
    link.href = data;
  } else {
    link.href = URL.createObjectURL(data);
  }

  link.click();

  // Clean up object URL
  if (typeof data !== 'string') {
    URL.revokeObjectURL(link.href);
  }
}
