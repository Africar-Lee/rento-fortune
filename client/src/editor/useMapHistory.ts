import { useCallback, useEffect, useState } from 'react';
import type { MapDef } from '@rento/shared/map';

const CAP = 100;
/** Edits with the same group merge into one undo step: typing in a field, or one pointer drag. */
const TYPING_WINDOW_MS = 1500;

interface History {
  past: MapDef[];
  present: MapDef;
  future: MapDef[];
  group: string | null;
  at: number;
}

export const DRAFT_KEY = 'rento_editor_draft_v1';

export function loadDraft(): MapDef | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MapDef;
    return parsed && typeof parsed === 'object' && Array.isArray(parsed.tiles) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * MapDef with undo/redo. `apply(fn, group)` runs a pure edit; a group starting with "drag:"
 * merges for as long as it repeats, other groups merge while typing continues.
 */
export function useMapHistory(initial: () => MapDef) {
  const [h, setH] = useState<History>(() => ({ past: [], present: initial(), future: [], group: null, at: 0 }));

  const apply = useCallback((fn: (d: MapDef) => MapDef, group?: string) => {
    setH((prev) => {
      const next = fn(prev.present);
      if (next === prev.present) return prev;
      const now = Date.now();
      const merge =
        group !== undefined &&
        prev.group === group &&
        (group.startsWith('drag:') || now - prev.at < TYPING_WINDOW_MS);
      if (merge) return { ...prev, present: next, at: now };
      return {
        past: [...prev.past, prev.present].slice(-CAP),
        present: next,
        future: [],
        group: group ?? null,
        at: now,
      };
    });
  }, []);

  const undo = useCallback(() => {
    setH((prev) => {
      if (prev.past.length === 0) return prev;
      return {
        past: prev.past.slice(0, -1),
        present: prev.past[prev.past.length - 1],
        future: [prev.present, ...prev.future].slice(0, CAP),
        group: null,
        at: 0,
      };
    });
  }, []);

  const redo = useCallback(() => {
    setH((prev) => {
      if (prev.future.length === 0) return prev;
      return {
        past: [...prev.past, prev.present].slice(-CAP),
        present: prev.future[0],
        future: prev.future.slice(1),
        group: null,
        at: 0,
      };
    });
  }, []);

  // Autosave the draft.
  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify(h.present));
      } catch {
        /* storage full or blocked */
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [h.present]);

  return {
    def: h.present,
    apply,
    undo,
    redo,
    canUndo: h.past.length > 0,
    canRedo: h.future.length > 0,
  };
}
