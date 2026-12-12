const MAX_RECORD_BYTES = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
// Node and DOM declare compression inputs in different scopes. Derive the
// accepted byte type so this shared module type-checks in both builds.
type CompressionInput = NonNullable<Parameters<ReturnType<CompressionStream['writable']['getWriter']>['write']>[0]>;

export interface NativeRecordCompression {
  gzip(input: Uint8Array): Promise<Uint8Array>;
  gunzip(input: Uint8Array, maxOutputLength: number): Promise<Uint8Array>;
}
let nativeCodec: NativeRecordCompression | null = null;
/** Server-only registration to avoid bundling node:zlib in the browser build. */
export function registerNativeRecordCompression(codec: NativeRecordCompression | null): void {
  nativeCodec = codec;
}

function encodeBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

function decodeBase64(data: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(data, 'base64');
  }
  return Uint8Array.from(atob(data), c => c.charCodeAt(0));
}

async function transform(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const source: ReadableStream<CompressionInput> = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream();
  const reader = source.pipeThrough(stream).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RECORD_BYTES) throw new Error('Expanded record exceeds budget');
      chunks.push(value);
    }
  } catch (error) { await reader.cancel(error).catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}

/** Independent records avoid retaining compression dictionaries across messages.
 * Only explicitly negotiated terminal output is eligible, before Noise encryption. */
export async function compressRecord(frame: Uint8Array, id: string): Promise<Uint8Array> {
  if (frame.byteLength < 4096 || (!nativeCodec && typeof CompressionStream === 'undefined')) return frame;
  const compressed = nativeCodec
    ? await nativeCodec.gzip(frame.subarray(4))
    : await transform(frame.subarray(4), new CompressionStream('gzip'));
  const body = encoder.encode(JSON.stringify({ type: 'compressed', id, encoding: 'gzip', data: encodeBase64(compressed) }));
  // Account for base64 and the envelope: already compressed content goes as-is.
  if (body.byteLength + 4 >= frame.byteLength * 0.9) return frame;
  const result = new Uint8Array(body.byteLength + 4);
  new DataView(result.buffer).setUint32(0, body.byteLength);
  result.set(body, 4);
  return result;
}

export async function expandRecord(data: unknown): Promise<unknown> {
  if (typeof data !== 'string' || data.length > Math.ceil(MAX_RECORD_BYTES / 3) * 4) throw new Error('Invalid compressed record');
  const bytes = decodeBase64(data);
  const expanded = nativeCodec
    ? await nativeCodec.gunzip(bytes, MAX_RECORD_BYTES)
    : await transform(bytes, new DecompressionStream('gzip'));
  return JSON.parse(decoder.decode(expanded));
}
