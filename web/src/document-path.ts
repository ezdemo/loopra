/** Resolve a document-relative path beside the document. */
export function resolveDocumentPath(documentPath: string, target: string): string {
  const source = target.replace(/\\/g, '/');
  if (/^(?:\/)?[A-Za-z]:\//.test(source)) return source.replace(/^\/(?=[A-Za-z]:\/)/, '');
  if (source.startsWith('/')) return source;
  const parts = documentPath.replace(/\\/g, '/').split('/').slice(0, -1);
  for (const part of source.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}
