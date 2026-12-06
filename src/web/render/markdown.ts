// The SPA's only markdown-to-HTML and sanitization boundary, so the policy cannot diverge per
// screen. `marked` passes raw HTML through and is not a security layer; DOMPurify's allowlist and
// the hooks below are. A remote image becomes its alt text or a plain link, so a document never
// triggers a third-party load.
//
// The hooks live on a private DOMPurify instance: mermaid sanitizes its SVG through the default
// one, and this prose policy there would strip every `viewBox` and `d` and blank the diagram.

import { marked } from 'marked';
import createDOMPurify from 'dompurify';

const purify = createDOMPurify(window);

// GFM task items render without a checkbox (see Tickbox).
marked.use({
  renderer: {
    // Defense in depth: should any path still ask for a checkbox, emit nothing.
    checkbox() {
      return '';
    },
    listitem(item) {
      // Not `parseInline`, which throws on a nested `list` token.
      const body = this.parser.parse(item.tokens, Boolean(item.loose));
      if (item.task) {
        return `<li class="md-task${item.checked ? ' md-task--done' : ''}">${body}</li>\n`;
      }
      return `<li>${body}</li>\n`;
    },
  },
});

/** Inert prose structure. No controls, no embeds, no `svg`/`math`, no `div`/`span`. */
const ALLOWED_TAGS = [
  ...'h1 h2 h3 h4 h5 h6 p ul ol li strong em b i code pre blockquote hr br'.split(' '),
  ...'table thead tbody tr th td details summary a img del s sup sub kbd'.split(' '),
];

/** The attribute hook narrows these per tag. */
const ALLOWED_ATTR = ['href', 'title', 'alt', 'src', 'align', 'class', 'open', 'start'];

const TASK_ITEM_CLASSES = new Set(['md-task', 'md-task--done']);

const CODE_LANGUAGE_CLASS_RE = /^language-[a-z0-9_+#.-]+$/i;

/** Bounded base64 raster only; SVG data URIs are rejected. */
const DATA_IMAGE_RE = /^data:image\/(?:png|gif|jpeg|webp);base64,[a-z0-9+/]+=*$/i;
const MAX_DATA_IMAGE_CHARS = 100 * 1024;

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

const RELATIVE_BASE = new URL('https://relative.invalid/doc/');

// Resolving against a throwaway origin catches every host-changing form the URL parser accepts
// (`//host`, `\\host`, embedded newlines) without listing them.
const isRelativeReference = (value: string): boolean => {
  if (SCHEME_RE.test(value)) return false;
  try {
    return new URL(value, RELATIVE_BASE).origin === RELATIVE_BASE.origin;
  } catch {
    return false;
  }
};

const isWebUrl = (value: string): boolean => /^https?:/i.test(value);

const isAllowedHref = (value: string): boolean =>
  isWebUrl(value) || /^mailto:/i.test(value) || isRelativeReference(value);

const isAllowedImageSrc = (value: string): boolean =>
  isRelativeReference(value) || (value.length <= MAX_DATA_IMAGE_CHARS && DATA_IMAGE_RE.test(value));

/** Image sources the attribute hook dropped, for the element hook to replace. */
const droppedImageSrc = new WeakMap<Element, string>();

// Only tightens: DOMPurify's own URI check still runs afterwards. `class` survives only as the
// renderer's task classes or one `language-*` token, so an author cannot paint an overlay.
purify.addHook('uponSanitizeAttribute', (node, data) => {
  const tag = node.localName;
  const value = data.attrValue;
  let keep = false;
  switch (data.attrName) {
    case 'class': {
      const tokens = value.split(/\s+/).filter(Boolean);
      if (tag === 'li') {
        keep = tokens.includes('md-task') && tokens.every(t => TASK_ITEM_CLASSES.has(t));
      } else if (tag === 'code') {
        keep = tokens.length === 1 && CODE_LANGUAGE_CLASS_RE.test(tokens[0] ?? '');
      }
      break;
    }
    case 'align':
      keep = (tag === 'th' || tag === 'td') && /^(?:left|center|right)$/i.test(value);
      break;
    case 'start':
      keep = tag === 'ol' && /^\d{1,6}$/.test(value);
      break;
    case 'open':
      keep = tag === 'details';
      break;
    case 'href':
      keep = tag === 'a' && isAllowedHref(value);
      break;
    case 'src':
      keep = tag === 'img' && isAllowedImageSrc(value);
      if (tag === 'img' && !keep) droppedImageSrc.set(node, value);
      break;
    case 'title':
      keep = tag === 'a' || tag === 'img';
      break;
    case 'alt':
      keep = tag === 'img';
      break;
  }
  data.keepAttr = keep;
});

purify.addHook('afterSanitizeAttributes', node => {
  const doc = node.ownerDocument;
  if (node.localName === 'a' && isWebUrl(node.getAttribute('href') ?? '')) {
    node.setAttribute('rel', 'noopener noreferrer');
    node.setAttribute('target', '_blank');
    return;
  }
  if (node.localName === 'img' && !node.hasAttribute('src')) {
    const alt = node.getAttribute('alt')?.trim() ?? '';
    const remote = droppedImageSrc.get(node) ?? '';
    if (alt) {
      node.replaceWith(doc.createTextNode(alt));
    } else if (isWebUrl(remote)) {
      const link = doc.createElement('a');
      link.setAttribute('href', remote);
      link.setAttribute('rel', 'noopener noreferrer');
      link.setAttribute('target', '_blank');
      link.textContent = remote;
      node.replaceWith(link);
    } else {
      node.remove();
    }
  }
});

/** Hostile input degrades, never throws. */
export function renderMarkdown(source: string): string {
  const rawHtml = marked.parse(source, { async: false }) as string;

  return purify.sanitize(rawHtml, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_TRUSTED_TYPE: false,
  });
}
