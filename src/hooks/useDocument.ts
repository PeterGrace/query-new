'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { ActiveDocument } from '@/types';

export function useDocument() {
  const [activeDocument, setActiveDocument] = useState<ActiveDocument | null>(null);
  const userDismissedRef = useRef(false);

  // Log whenever activeDocument changes
  useEffect(() => {
    console.log('[useDocument] activeDocument state changed:', activeDocument?.type, activeDocument?.title);
    if (activeDocument) {
      console.log('[useDocument] activeDocument data:', JSON.stringify(activeDocument.data, null, 2).slice(0, 300));
    }
  }, [activeDocument]);

  const showDocument = useCallback((doc: ActiveDocument, options?: { force?: boolean }) => {
    console.log('[useDocument] showDocument called with:', doc.type, doc.title, 'force:', options?.force, 'dismissed:', userDismissedRef.current);
    if (userDismissedRef.current && !options?.force) {
      console.log('[useDocument] Skipping showDocument — user dismissed pane');
      return;
    }
    if (options?.force) {
      userDismissedRef.current = false;
    }
    console.log('[useDocument] Setting activeDocument...');
    setActiveDocument(doc);
  }, []);

  const closeDocument = useCallback(() => {
    console.log('[useDocument] closeDocument called');
    userDismissedRef.current = true;
    setActiveDocument(null);
  }, []);

  const resetDismissed = useCallback(() => {
    userDismissedRef.current = false;
  }, []);

  return {
    activeDocument,
    showDocument,
    closeDocument,
    resetDismissed,
    hasDocument: activeDocument !== null,
  };
}
