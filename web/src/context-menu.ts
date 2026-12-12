const textInputTypes = new Set(['text', 'search', 'email', 'password', 'tel', 'url', 'number']);

function hasNativeActions(target: Element) {
  if (target instanceof HTMLInputElement) return !target.disabled && textInputTypes.has(target.type);
  if (target instanceof HTMLTextAreaElement) return !target.disabled;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  // Local file actions use href="#", and decorative icons have an empty alt.
  return !!target.closest('a[href]:not([href=""]):not([href="#"]), img:not([alt=""]), video, audio, [data-native-context-menu], .monaco-editor, .xterm');
}

function overSelectedText(event: MouseEvent, target: Element) {
  const selection = target.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed) return false;
  for (let i = 0; i < selection.rangeCount; i++) {
    const range = selection.getRangeAt(i);
    if (!range.intersectsNode(target)) continue;
    // Keyboard menus have no reliable pointer position. A right click can
    // land in the whitespace of a paragraph with a partial selection.
    if (event.button !== 2) return true;
    for (const rect of range.getClientRects()) {
      if (event.clientX >= rect.left && event.clientX <= rect.right &&
          event.clientY >= rect.top && event.clientY <= rect.bottom) return true;
    }
  }
  return false;
}

export function installWorkspaceContextMenu(doc = document) {
  // Let component menus handle the event first, including portals outside #root.
  function onContextMenu(event: MouseEvent) {
    const target = event.target;
    if (event.defaultPrevented || !(target instanceof Element)) return;
    if (!hasNativeActions(target) && !overSelectedText(event, target)) event.preventDefault();
  }
  doc.addEventListener('contextmenu', onContextMenu);
  return () => doc.removeEventListener('contextmenu', onContextMenu);
}
