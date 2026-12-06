// mermaid is reached only through the dynamic `import()` below, so it stays in its own chunk.

type MermaidTheme = 'light' | 'dark';

let mermaidPromise: Promise<typeof import('mermaid').default> | null = null;

// mermaid bakes colors into the SVG, so dark mode needs its own palette. Plain hex: mermaid's
// color engine does not parse `oklch()`.
const THEME_COLORS: Record<MermaidTheme, Record<string, string>> = {
  light: {},
  dark: {
    background: 'transparent',
    primaryColor: '#241f2e',
    primaryTextColor: '#efe9e0',
    primaryBorderColor: '#544c60',
    secondaryColor: '#1e1926',
    tertiaryColor: '#1e1926',
    lineColor: '#9b93a3',
    textColor: '#efe9e0',
    nodeTextColor: '#efe9e0',
    clusterBkg: '#1b1622',
    clusterBorder: '#3a3342',
    edgeLabelBackground: '#1b1622',
    titleColor: '#efe9e0',
  },
};

// Keys a diagram's `%%{init}%%` or front-matter `config:` may not override. mermaid applies them
// at every nesting level (a dotted key would match nothing). The keys after mermaid's six defaults
// stop a document restyling the page (`themeCSS` can carry `url()`), switching label rendering, or
// loosening mermaid's DOMPurify pass.
const MERMAID_SECURE_KEYS = [
  'secure',
  'securityLevel',
  'startOnLoad',
  'maxTextSize',
  'maxEdges',
  'suppressErrorRendering',
  'theme',
  'themeVariables',
  'themeCSS',
  'fontFamily',
  'altFontFamily',
  'htmlLabels',
  'dompurifyConfig',
];

/** Configured per render, so callers re-invoke when the theme changes. */
export async function renderMermaid(source: string, theme: MermaidTheme): Promise<string> {
  mermaidPromise ??= import('mermaid').then(mod => mod.default);
  const mermaid = await mermaidPromise;
  mermaid.initialize({
    startOnLoad: false,
    theme: 'base',
    // `strict` keeps authored labels from injecting active HTML. Never 'loose'.
    securityLevel: 'strict',
    secure: MERMAID_SECURE_KEYS,
    // Refuse a document-sized source or an edge count that would stall layout.
    maxTextSize: 50_000,
    maxEdges: 500,
    // Otherwise mermaid v11 leaves its "Syntax error" SVG under `<body>` on the throw path.
    suppressErrorRendering: true,
    fontSize: 12,
    themeVariables: { fontSize: '12px', ...THEME_COLORS[theme] },
    flowchart: { htmlLabels: true, curve: 'basis' },
  });
  const renderId = `mmd-${Math.random().toString(36).slice(2, 9)}`;
  const { svg } = await mermaid.render(renderId, source);
  return hardenDiagramLinks(svg);
}

const XLINK_NS = 'http://www.w3.org/1999/xlink';

// `strict` mode keeps authored anchors and their `target`, so a label could navigate the viewer
// tab. Parsed in an inert `<template>`, so nothing loads or runs here.
const hardenDiagramLinks = (svg: string): string => {
  const template = document.createElement('template');
  template.innerHTML = svg;
  for (const link of template.content.querySelectorAll('a')) {
    const href = (link.getAttribute('href') ?? link.getAttributeNS(XLINK_NS, 'href') ?? '').trim();
    if (/^https?:/i.test(href)) {
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
    } else {
      link.removeAttribute('href');
      link.removeAttributeNS(XLINK_NS, 'href');
      link.removeAttribute('target');
    }
  }
  return template.innerHTML;
};
