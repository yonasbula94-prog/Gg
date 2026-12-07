import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

interface DragState<K> {
  anchor: K;
  select: boolean;
  baseline: Set<K>;
  order: K[];
  moved: boolean;
}

/**
 * Checkbox-free multi-row selection for tables.
 * - Click or drag across the row number cell (# / Row) to toggle or sweep-select rows.
 * - Shift+Click extends a contiguous range from the previous anchor row.
 * - Ctrl/Cmd+Click toggles individual rows without clearing existing selections.
 */
export function useRowSelection<K extends string | number = number>() {
  const [selected, setSelected] = useState<Set<K>>(new Set());
  const anchorRef = useRef<K | null>(null);
  const dragRef = useRef<DragState<K> | null>(null);

  const has = useCallback((key: K) => selected.has(key), [selected]);

  const rangeBetween = (order: K[], from: K, to: K): K[] => {
    const a = order.indexOf(from);
    const b = order.indexOf(to);
    if (a < 0 || b < 0) return [to];
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    return order.slice(lo, hi + 1);
  };

  /** Single/range click (supports shift-range). `order` lists row keys in visual order. */
  const click = useCallback((key: K, order: K[], shift: boolean) => {
    const anchor = anchorRef.current;
    if (shift && anchor !== null) {
      setSelected(new Set(rangeBetween(order, anchor, key)));
      return;
    }
    anchorRef.current = key;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggle = useCallback((key: K) => click(key, [], false), [click]);

  /** Mouse down on a row selection handle (# / Row cell): handles click-toggle, Shift-range, Ctrl/Cmd, and drag-sweep without checkboxes. */
  const handleSelectMouseDown = useCallback(
    (key: K, order: K[], e: React.MouseEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      if (e.shiftKey && anchorRef.current !== null) {
        const band = rangeBetween(order, anchorRef.current, key);
        if (e.ctrlKey || e.metaKey) {
          setSelected((prev) => {
            const next = new Set(prev);
            band.forEach((k) => next.add(k));
            return next;
          });
        } else {
          setSelected(new Set(band));
        }
        return;
      }

      const willSelect = !selected.has(key);
      anchorRef.current = key;
      const baseline = new Set(selected);
      const nextImmediate = new Set(baseline);
      if (willSelect) nextImmediate.add(key);
      else nextImmediate.delete(key);
      setSelected(nextImmediate);

      dragRef.current = {
        anchor: key,
        select: willSelect,
        baseline,
        order,
        moved: false,
      };
    },
    [selected]
  );

  /** Legacy helper for mouse down drag start */
  const beginDrag = useCallback(
    (key: K, order: K[]) => {
      dragRef.current = {
        anchor: key,
        select: !selected.has(key),
        baseline: new Set(selected),
        order,
        moved: false,
      };
    },
    [selected]
  );

  /** Pointer enters a row while dragging: extends the band from the anchor row. */
  const dragOver = useCallback((key: K) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (key !== drag.anchor) drag.moved = true;
    const band = rangeBetween(drag.order, drag.anchor, key);
    const next = new Set(drag.baseline);
    band.forEach((k) => (drag.select ? next.add(k) : next.delete(k)));
    setSelected(next);
  }, []);

  useEffect(() => {
    const end = () => {
      const drag = dragRef.current;
      if (drag && drag.moved) anchorRef.current = drag.anchor;
      dragRef.current = null;
    };
    window.addEventListener('mouseup', end);
    return () => window.removeEventListener('mouseup', end);
  }, []);

  const allChecked = (keys: K[]) => keys.length > 0 && keys.every((k) => selected.has(k));

  const toggleAll = useCallback((keys: K[]) => {
    setSelected((prev) => {
      const everyChecked = keys.length > 0 && keys.every((k) => prev.has(k));
      return everyChecked ? new Set() : new Set(keys);
    });
  }, []);

  const clear = useCallback(() => {
    anchorRef.current = null;
    setSelected(new Set());
  }, []);

  return {
    selected: Array.from(selected),
    count: selected.size,
    has,
    click,
    toggle,
    handleSelectMouseDown,
    beginDrag,
    dragOver,
    toggleAll,
    allChecked,
    clear,
  };
}
