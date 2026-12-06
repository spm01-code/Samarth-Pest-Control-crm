import { useState, useMemo, useCallback } from "react";

/**
 * Reusable hook for bulk selection mode across CRM listing pages.
 * Automatically scopes selection to currently visible items on the page/filter.
 */
export default function useBulkSelection(visibleItems = []) {
  const [selectionMode, setSelectionMode] = useState(false);
  const [rawSelectedIds, setRawSelectedIds] = useState([]);

  const visibleIds = useMemo(
    () => (Array.isArray(visibleItems) ? visibleItems.map((item) => String(item._id)) : []),
    [visibleItems]
  );

  const visibleIdSet = useMemo(() => new Set(visibleIds), [visibleIds]);

  const selectedIds = useMemo(
    () => rawSelectedIds.filter((id) => visibleIdSet.has(String(id))),
    [rawSelectedIds, visibleIdSet]
  );

  const selectedSet = useMemo(() => new Set(selectedIds.map(String)), [selectedIds]);

  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedSet.has(id));

  const someVisibleSelected =
    visibleIds.some((id) => selectedSet.has(id)) && !allVisibleSelected;

  const enterSelectionMode = useCallback(() => {
    setSelectionMode(true);
    setRawSelectedIds([]);
  }, []);

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setRawSelectedIds([]);
  }, []);

  const toggleOne = useCallback((id) => {
    const key = String(id);
    setRawSelectedIds((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  }, []);

  const toggleAllVisible = useCallback(() => {
    setRawSelectedIds((prev) => {
      const prevSet = new Set(prev.map(String));
      const allSelected =
        visibleIds.length > 0 && visibleIds.every((id) => prevSet.has(id));
      if (allSelected) {
        return prev.filter((id) => !visibleIdSet.has(String(id)));
      }
      const next = new Set(prev);
      for (const id of visibleIds) {
        next.add(id);
      }
      return Array.from(next);
    });
  }, [visibleIds, visibleIdSet]);

  return {
    selectionMode,
    selectedIds,
    selectedSet,
    selectedCount: selectedIds.length,
    allVisibleSelected,
    someVisibleSelected,
    enterSelectionMode,
    exitSelectionMode,
    toggleOne,
    toggleAllVisible,
    setSelectedIds: setRawSelectedIds,
  };
}
