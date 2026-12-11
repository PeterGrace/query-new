'use client';

import { useState, useCallback, useEffect } from 'react';

interface Session {
  id: string;
  title: string | null;
  created_at: string;
  updated_at: string;
}

export function useHistory() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchSessions = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/sessions');
      const data = await response.json();
      setSessions(data.sessions || []);
    } catch (error) {
      console.error('Failed to fetch sessions:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  const deleteSession = useCallback(async (sessionId: string) => {
    try {
      await fetch(`/api/sessions?id=${sessionId}`, { method: 'DELETE' });
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      return true;
    } catch (error) {
      console.error('Failed to delete session:', error);
      return false;
    }
  }, []);

  const updateTitle = useCallback(async (sessionId: string, title: string) => {
    try {
      await fetch('/api/sessions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: sessionId, title }),
      });
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, title } : s))
      );
      return true;
    } catch (error) {
      console.error('Failed to update session title:', error);
      return false;
    }
  }, []);

  return {
    sessions,
    loading,
    fetchSessions,
    deleteSession,
    updateTitle,
  };
}
