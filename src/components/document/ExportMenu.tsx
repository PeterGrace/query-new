'use client';

import { RefObject, useState } from 'react';
import { toPng, toSvg } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface ExportMenuProps {
  chartRef: RefObject<HTMLDivElement | null>;
  title?: string;
}

export function ExportMenu({ chartRef, title }: ExportMenuProps) {
  const [exporting, setExporting] = useState(false);

  const filename = title?.replace(/[^a-z0-9]/gi, '_').toLowerCase() || 'chart';

  const exportPng = async () => {
    if (!chartRef.current) return;
    setExporting(true);
    try {
      const dataUrl = await toPng(chartRef.current, {
        backgroundColor: '#ffffff',
        pixelRatio: 2,
      });
      downloadFile(dataUrl, `${filename}.png`);
    } catch (error) {
      console.error('Failed to export PNG:', error);
    } finally {
      setExporting(false);
    }
  };

  const exportSvg = async () => {
    if (!chartRef.current) return;
    setExporting(true);
    try {
      const dataUrl = await toSvg(chartRef.current, {
        backgroundColor: '#ffffff',
      });
      downloadFile(dataUrl, `${filename}.svg`);
    } catch (error) {
      console.error('Failed to export SVG:', error);
    } finally {
      setExporting(false);
    }
  };

  const exportPdf = async () => {
    if (!chartRef.current) return;
    setExporting(true);
    try {
      const dataUrl = await toPng(chartRef.current, {
        backgroundColor: '#ffffff',
        pixelRatio: 2,
      });
      const pdf = new jsPDF({
        orientation: 'landscape',
        unit: 'px',
      });
      const imgWidth = chartRef.current.offsetWidth;
      const imgHeight = chartRef.current.offsetHeight;
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();
      const ratio = Math.min(pdfWidth / imgWidth, pdfHeight / imgHeight) * 0.9;
      const x = (pdfWidth - imgWidth * ratio) / 2;
      const y = (pdfHeight - imgHeight * ratio) / 2;
      pdf.addImage(dataUrl, 'PNG', x, y, imgWidth * ratio, imgHeight * ratio);
      pdf.save(`${filename}.pdf`);
    } catch (error) {
      console.error('Failed to export PDF:', error);
    } finally {
      setExporting(false);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={exporting}
          aria-label={exporting ? 'Exporting chart' : 'Export chart'}
          title="Export"
          className="shrink-0 text-muted-foreground hover:text-foreground"
        >
          <DownloadIcon className={exporting ? 'size-4 animate-pulse' : 'size-4'} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={exportPng}>
          Download as PNG
        </DropdownMenuItem>
        <DropdownMenuItem onClick={exportSvg}>
          Download as SVG
        </DropdownMenuItem>
        <DropdownMenuItem onClick={exportPdf}>
          Download as PDF
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function downloadFile(dataUrl: string, filename: string) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = dataUrl;
  link.click();
}

function DownloadIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" x2="12" y1="15" y2="3" />
    </svg>
  );
}
