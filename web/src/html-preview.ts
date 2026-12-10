import { resolveDocumentPath } from './document-path';

export type HtmlPreviewResources = {
  readText: (path: string) => Promise<string | null>;
  assetUrl: (path: string) => string;
};

function resourcePath(target: string): string {
  const raw = target.trim().split(/[?#]/, 1)[0];
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function isRelativeResource(target: string): boolean {
  const value = target.trim();
  if (!value || value.startsWith('#') || value.startsWith('//')) return false;
  return !/^[a-z][a-z0-9+.-]*:/i.test(value);
}

function localResourcePath(documentPath: string, target: string): string {
  const resource = resourcePath(target);
  if (resource.startsWith('/')) return resolveDocumentPath('', resource.replace(/^\/+/, ''));
  return resolveDocumentPath(documentPath, resource);
}

function rewriteCssUrls(css: string, cssPath: string, resources: HtmlPreviewResources): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (whole, quote: string, target: string) => {
    if (!isRelativeResource(target)) return whole;
    const path = localResourcePath(cssPath, target);
    return `url(${quote}${resources.assetUrl(path)}${quote})`;
  });
}

async function resolveCssText(css: string, cssPath: string, resources: HtmlPreviewResources, seen = new Set([cssPath]), depth = 0): Promise<string> {
  if (depth >= 6) return rewriteCssUrls(css, cssPath, resources);
  const imports = /@import\s+(?:url\(\s*(['"]?)([^"')]+)\1\s*\)|(['"])([^"']+)\3)\s*([^;]*);/gi;
  let output = '';
  let offset = 0;
  for (let match = imports.exec(css); match; match = imports.exec(css)) {
    const target = match[2] || match[4] || '';
    const condition = (match[5] || '').trim();
    let replacement = match[0];
    if (!condition && isRelativeResource(target)) {
      const path = localResourcePath(cssPath, target);
      replacement = '';
      if (!seen.has(path)) {
        const imported = await resources.readText(path).catch(() => null);
        if (imported !== null) replacement = await resolveCssText(imported, path, resources, new Set([...seen, path]), depth + 1);
      }
    }
    output += css.slice(offset, match.index) + replacement;
    offset = match.index + match[0].length;
  }
  output += css.slice(offset);
  return rewriteCssUrls(output, cssPath, resources);
}

function splitSrcset(value: string): string[] {
  const parts = [];
  let start = 0;
  let inDataUrl = false;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] !== ',') continue;
    if (!inDataUrl && /^\s*data:[^,]*$/i.test(value.slice(start, index))) {
      inDataUrl = true;
      continue;
    }
    parts.push(value.slice(start, index));
    start = index + 1;
    inDataUrl = false;
  }
  parts.push(value.slice(start));
  return parts;
}

function rewriteSrcset(value: string, documentPath: string, resources: HtmlPreviewResources): string {
  return splitSrcset(value).map(candidate => {
    const match = candidate.match(/^(\s*)(\S+)([\s\S]*)$/);
    if (!match || !isRelativeResource(match[2])) return candidate;
    const path = localResourcePath(documentPath, match[2]);
    return `${match[1]}${resources.assetUrl(path)}${match[3]}`;
  }).join(',');
}

async function inlineStylesheet(documentNode: Document, link: Element, documentPath: string, resources: HtmlPreviewResources): Promise<void> {
  const href = link.getAttribute('href') || '';
  if (!isRelativeResource(href)) return;
  const path = localResourcePath(documentPath, href);
  const css = await resources.readText(path).catch(() => null);
  if (css === null) return;
  const style = documentNode.createElement('style');
  if (link.getAttribute('media')) style.setAttribute('media', link.getAttribute('media') || '');
  style.textContent = await resolveCssText(css, path, resources);
  link.replaceWith(style);
}

function rewriteSource(element: Element, attribute: string, documentPath: string, resources: HtmlPreviewResources) {
  const target = element.getAttribute(attribute) || '';
  if (!isRelativeResource(target)) return;
  const path = localResourcePath(documentPath, target);
  element.setAttribute(attribute, resources.assetUrl(path));
}

/** Prepare a standalone srcdoc document while keeping remote and inline HTML untouched. */
export async function prepareHtmlPreview(html: string, documentPath: string, resources: HtmlPreviewResources): Promise<string> {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const stylesheets = Array.from(parsed.querySelectorAll('link[href]')).filter(link => (link.getAttribute('rel') || '').toLowerCase().split(/\s+/).includes('stylesheet'));
  await Promise.all(stylesheets.map(link => inlineStylesheet(parsed, link, documentPath, resources)));
  for (const element of Array.from(parsed.querySelectorAll('img[src], source[src], video[src], audio[src], track[src]'))) {
    rewriteSource(element, 'src', documentPath, resources);
  }
  for (const element of Array.from(parsed.querySelectorAll('video[poster]'))) {
    rewriteSource(element, 'poster', documentPath, resources);
  }
  for (const element of Array.from(parsed.querySelectorAll('img[srcset], source[srcset]'))) {
    const srcset = element.getAttribute('srcset');
    if (srcset) element.setAttribute('srcset', rewriteSrcset(srcset, documentPath, resources));
  }
  return `<!doctype html>\n${parsed.documentElement.outerHTML}`;
}
