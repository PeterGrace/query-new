'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';

const CURATED_EMOJIS = ['👍', '👎', '❤️', '🎉', '🤔', '👀', '🔥', '💯', '⚡', '✅'];

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
}

export function EmojiPicker({ onSelect }: EmojiPickerProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const computePosition = useCallback(() => {
    if (!buttonRef.current) return { top: 0, left: 0 };
    const rect = buttonRef.current.getBoundingClientRect();
    const dropdownWidth = 196; // min-w-[180px] + padding
    const dropdownHeight = 100;

    // Position above the button by default
    let top = rect.top - dropdownHeight - 4;
    let left = rect.left;

    // If it would go off the top, show below instead
    if (top < 8) {
      top = rect.bottom + 4;
    }

    // If it would go off the right edge, shift left
    if (left + dropdownWidth > window.innerWidth - 8) {
      left = window.innerWidth - dropdownWidth - 8;
    }

    // If it would go off the left edge
    if (left < 8) {
      left = 8;
    }

    // ...and clamp against the bottom. Flipping below a trigger that already
    // sits low on a short screen put the grid off-screen with nothing to
    // scroll.
    top = Math.min(top, window.innerHeight - dropdownHeight - 8);

    return { top, left };
  }, []);

  const handleToggle = useCallback(() => {
    if (!open) {
      setPosition(computePosition());
    }
    setOpen(prev => !prev);
  }, [open, computePosition]);

  useEffect(() => {
    if (!open) return;

    // `pointerdown`, not `mousedown`: tapping a non-interactive region on iOS
    // Safari doesn't reliably synthesise a mouse event, so the picker got stuck
    // open on touch.
    function handleClickOutside(e: PointerEvent) {
      if (
        dropdownRef.current && !dropdownRef.current.contains(e.target as Node) &&
        buttonRef.current && !buttonRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }

    // Named so the cleanup actually removes them — the previous inline arrows
    // created fresh references, so `removeEventListener` matched nothing and
    // every open leaked a pair of listeners.
    function handleScroll() {
      setOpen(false);
    }

    document.addEventListener('pointerdown', handleClickOutside);
    window.addEventListener('scroll', handleScroll, true);
    // Deliberately no `resize` listener: on a phone the on-screen keyboard and
    // Safari's collapsing address bar both fire it, dismissing the picker
    // before a tap can land.

    return () => {
      document.removeEventListener('pointerdown', handleClickOutside);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        onClick={handleToggle}
        className="flex items-center justify-center h-7 w-7 rounded-full border border-dashed border-muted-foreground/40 text-muted-foreground hover:border-foreground hover:text-foreground transition-colors text-xs"
        title="Add reaction"
      >
        +
      </button>

      {open && createPortal(
        <div
          ref={dropdownRef}
          className="fixed z-[100] bg-background border rounded-lg shadow-lg p-2 grid grid-cols-5 gap-1 min-w-[180px]"
          style={{ top: position.top, left: position.left }}
        >
          {CURATED_EMOJIS.map(emoji => (
            <button
              key={emoji}
              onClick={() => {
                onSelect(emoji);
                setOpen(false);
              }}
              className="flex items-center justify-center h-8 w-8 rounded hover:bg-muted transition-colors text-lg"
            >
              {emoji}
            </button>
          ))}
        </div>,
        document.body
      )}
    </>
  );
}
