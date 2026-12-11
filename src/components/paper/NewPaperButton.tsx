'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, Loader2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TabsToolbarLabel } from '@/components/layout/TabsToolbar';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { PAPER_TEMPLATES } from '@/lib/paper/templates';
import { toast } from 'sonner';

export function NewPaperButton({ className }: { className?: string }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);

  const create = async (template?: string) => {
    if (creating) return;
    setCreating(true);
    try {
      const res = await fetch('/api/papers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(template ? { template } : {}),
      });
      if (!res.ok) throw new Error(String(res.status));
      const paper = await res.json();
      router.push(`/paper/${paper.id}`);
    } catch {
      toast.error('Could not create the paper');
      setCreating(false);
    }
  };

  return (
    <div className={`flex ${className ?? ''}`}>
      <Button onClick={() => create()} disabled={creating} size="field" className="rounded-r-none">
        {/* A spinner in place of the glyph: short of room the label stays "New". */}
        {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
        <TabsToolbarLabel short="New">{creating ? 'Creating...' : 'New paper'}</TabsToolbarLabel>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="field" className="rounded-l-none border-l border-primary-foreground/20 has-[>svg]:px-2.5" disabled={creating} aria-label="New paper from a template">
            <ChevronDown className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {PAPER_TEMPLATES.map((t) => (
            <DropdownMenuItem key={t.id} onSelect={() => create(t.id)} className="flex flex-col items-start gap-0.5">
              <span className="font-medium">{t.name}</span>
              <span className="text-xs text-muted-foreground">{t.description}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
