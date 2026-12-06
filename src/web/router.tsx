// Unknown paths resolve to Plans, matching the server's `index.html` fallback. Callers of
// `navigate` percent-encode every segment and `parsePath` decodes each once: `pushState` stores
// the string verbatim while `location.pathname` is encoded, so a click and a reload would
// otherwise resolve to different ids.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type RouteSection =
  | 'plans'
  | 'planDetail'
  | 'archive'
  | 'customize'
  | 'customizeDetail'
  | 'taskDetail';

export interface Route {
  section: RouteSection;
  params: { id?: string; taskId?: string; kind?: string };
}

// A malformed sequence yields the raw segment, which renders not-found. The `URIError` must never
// escape: `parsePath` runs in `useState`'s initializer and on `popstate`, where it blanks the app.
const decodeSegment = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

const ROUTES: [RegExp, RouteSection, (keyof Route['params'])[]][] = [
  [/^\/plans\/([^/]+)\/tasks\/([^/]+)\/?$/, 'taskDetail', ['id', 'taskId']],
  [/^\/plans\/([^/]+)\/?$/, 'planDetail', ['id']],
  [/^\/archive\/?$/, 'archive', []],
  [/^\/customize\/([^/]+)\/([^/]+)\/?$/, 'customizeDetail', ['kind', 'id']],
  [/^\/customize\/?$/, 'customize', []],
];

export function parsePath(pathname: string): Route {
  for (const [pattern, section, names] of ROUTES) {
    const match = pattern.exec(pathname);
    if (match) {
      const params = Object.fromEntries(
        names.map((name, i) => [name, decodeSegment(match[i + 1] as string)])
      );
      return { section, params };
    }
  }
  return { section: 'plans', params: {} };
}

interface RouterContextValue {
  route: Route;
  navigate: (path: string) => void;
}

const RouterContext = createContext<RouterContextValue | null>(null);

export function RouterProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(() => parsePath(window.location.pathname));

  useEffect(() => {
    const onPopState = () => setRoute(parsePath(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((path: string) => {
    if (path === window.location.pathname) return;
    window.history.pushState({}, '', path);
    setRoute(parsePath(path));
  }, []);

  const value = useMemo<RouterContextValue>(() => ({ route, navigate }), [route, navigate]);

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

function useRouterContext(): RouterContextValue {
  const ctx = useContext(RouterContext);
  if (!ctx) {
    throw new Error('useRoute/useNavigate must be used within a <RouterProvider>');
  }
  return ctx;
}

export function useRoute(): Route {
  return useRouterContext().route;
}

export function useNavigate(): (path: string) => void {
  return useRouterContext().navigate;
}
