'use client';

import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import type { ActiveDocument, Artifact } from '@/types';

interface ArtifactSqlUpdatesOptions {
  artifacts: Artifact[];
  setArtifacts: Dispatch<SetStateAction<Artifact[]>>;
  activeDocument: ActiveDocument | null;
  showDocument: (doc: ActiveDocument, options?: { force?: boolean }) => void;
}

/**
 * A chat page's wiring for ArtifactSqlPanel: the artifact open in the side
 * panel (its row, with the SQL), and the handler for an artifact saved with
 * edited SQL, which shows its fresh rows if it is still open in the side panel.
 */
export function useArtifactSqlUpdates({ artifacts, setArtifacts, activeDocument, showDocument }: ArtifactSqlUpdatesOptions) {
  // A run calls the handler of the render in which Run was clicked; by the time
  // it lands the side panel may show another artifact or have been closed.
  const activeDocumentRef = useRef(activeDocument);
  useEffect(() => {
    activeDocumentRef.current = activeDocument;
  }, [activeDocument]);

  const onArtifactChange = useCallback(
    (updated: Artifact) => {
      setArtifacts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      const current = activeDocumentRef.current;
      if (current?.artifactId === updated.id) {
        showDocument({ ...current, data: updated.data });
      }
    },
    [setArtifacts, showDocument],
  );
  const activeArtifact = activeDocument ? artifacts.find((a) => a.id === activeDocument.artifactId) : undefined;
  return { activeArtifact, onArtifactChange };
}
