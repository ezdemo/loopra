type NativeAttachment = { name: string; type: string; data: string };
type NativeResult = { file?: NativeAttachment; error?: string };
type NativeDrop = { kind: 'over' | 'leave' | 'drop'; id: string; x: number; y: number };

export type DesktopAttachmentRuntime = {
  platform?: string;
  call: <T>(method: string, ...args: unknown[]) => Promise<T>;
  channel: <T>() => AsyncIterable<T> & { close: () => void };
  on: (event: string, listener: (payload: NativeDrop) => void) => () => void;
};

export function desktopAttachmentRuntime(): DesktopAttachmentRuntime | null {
  if (typeof window === 'undefined') return null;
  const runtime = (window as Window & { mygo?: DesktopAttachmentRuntime }).mygo;
  return runtime?.platform === 'linux' && typeof runtime.call === 'function' && typeof runtime.on === 'function' && typeof runtime.channel === 'function' ? runtime : null;
}

function attachmentFile(file: NativeAttachment): File {
  const binary = atob(file.data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], file.name, { type: file.type });
}

export async function readDesktopClipboardImage(runtime: DesktopAttachmentRuntime): Promise<File | null> {
  const image = await runtime.call<NativeAttachment | null>('DesktopAttachments.ReadClipboardImage');
  return image ? attachmentFile(image) : null;
}

export function subscribeDesktopAttachments(
  root: HTMLElement | null,
  onFile: (file: File) => Promise<void> | void,
  onDragging: (active: boolean) => void,
  onError: (message: string) => void,
  runtime = desktopAttachmentRuntime(),
): () => void {
  if (!root || !runtime) return () => {};
  let active = true;
  const streams = new Set<ReturnType<typeof runtime.channel<NativeResult>>>();
  async function readDrop(runtime: DesktopAttachmentRuntime, id: string) {
    const stream = runtime.channel<NativeResult>();
    streams.add(stream);
    async function consume() {
      for await (const result of stream) {
        if (!active) break;
        if (result.error) onError(result.error);
        if (result.file) await onFile(attachmentFile(result.file));
      }
    }
    try {
      await Promise.all([runtime.call('DesktopAttachments.ReadDroppedFiles', id, stream), consume()]);
    } catch (error) {
      if (active) onError(`文件拖入失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      stream.close();
      streams.delete(stream);
    }
  }
  const off = runtime.on('loopra:attachment-drop', event => {
    const target = event.kind === 'leave' ? null : document.elementFromPoint(event.x, event.y);
    const inside = !!target && root.contains(target);
    onDragging(event.kind === 'over' && inside);
    if (event.kind !== 'drop' || !inside) return;
    void readDrop(runtime, event.id);
  });
  return () => {
    active = false;
    off();
    for (const stream of streams) stream.close();
    onDragging(false);
  };
}
