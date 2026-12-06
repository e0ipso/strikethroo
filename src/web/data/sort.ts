import { useCallback, useState } from 'react';

export interface SortState<K extends string> {
  key: K;
  dir: 'asc' | 'desc';
}

/** Numbers, then two `Date.parse`-able values, then `localeCompare`. Empty and `NaN` sort last. */
function compareValues(a: unknown, b: unknown): number {
  const aEmpty = a === null || a === undefined || a === '';
  const bEmpty = b === null || b === undefined || b === '';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return 0;
    if (Number.isNaN(a)) return 1;
    if (Number.isNaN(b)) return -1;
    return a < b ? -1 : a > b ? 1 : 0;
  }

  const as = String(a);
  const bs = String(b);

  const at = Date.parse(as);
  const bt = Date.parse(bs);
  if (!Number.isNaN(at) && !Number.isNaN(bt)) {
    return at < bt ? -1 : at > bt ? 1 : 0;
  }

  return as.localeCompare(bs);
}

export function makeComparator<T>(
  accessor: (row: T) => unknown,
  dir: SortState<string>['dir']
): (a: T, b: T) => number {
  return (a, b) => {
    const cmp = compareValues(accessor(a), accessor(b));
    return dir === 'desc' ? -cmp : cmp;
  };
}

/** Always a fresh array; a key without an accessor keeps the input order. */
export function sortRows<T, K extends string>(
  rows: readonly T[],
  accessors: Record<K, (row: T) => unknown>,
  state: SortState<K>
): T[] {
  const accessor = accessors[state.key];
  if (!accessor) return [...rows];
  return [...rows].sort(makeComparator(accessor, state.dir));
}

/** A new column starts `desc`; the active column flips direction. */
export function nextSortState<K extends string>(prev: SortState<K>, key: K): SortState<K> {
  return { key, dir: prev.key === key && prev.dir === 'desc' ? 'asc' : 'desc' };
}

export function useTableSort<K extends string>(initial: SortState<K>) {
  const [state, setState] = useState(initial);
  const toggle = useCallback((key: K) => setState(prev => nextSortState(prev, key)), []);
  return { state, toggle };
}
