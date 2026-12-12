import { afterEach, expect, it, vi } from 'vitest';
import { getAudioMimeTypeForPath, readAudioPreviewBlob } from './api';

afterEach(() => vi.unstubAllGlobals());

it('reads audio through the authenticated file endpoint and gives generic downloads a playable type', async () => {
  const fetchMock = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'application/octet-stream' } }));
  vi.stubGlobal('fetch', fetchMock);
  const result = await readAudioPreviewBlob('/workspace/example.wav');
  expect(fetchMock).toHaveBeenCalledWith('/api/terminal/fs/download?path=%2Fworkspace%2Fexample.wav&action=view_file', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(result.blob.type).toBe('audio/wav');
  expect(result.blob.size).toBe(3);
  expect(getAudioMimeTypeForPath('voice.MP3')).toBe('audio/mpeg');
  expect(getAudioMimeTypeForPath('voice.exe')).toBeNull();
});

it('rejects oversized previews without buffering the body', async () => {
  const cancel = vi.fn();
  const body = new ReadableStream({ cancel });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { headers: { 'Content-Length': String(64 * 1024 * 1024 + 1) } })));
  await expect(readAudioPreviewBlob('/workspace/example.wav', undefined, undefined, 'Too large')).rejects.toThrow('Too large');
  expect(cancel).toHaveBeenCalled();
});
