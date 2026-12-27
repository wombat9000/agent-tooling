export async function readText(stream: ReadableStream<Uint8Array>, budget: number): Promise<string> {
  const reader = stream.getReader();
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  const chunks: string[] = [];
  let remaining = budget;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      remaining -= chunk.value.byteLength;
      if (remaining < 0) {
        await reader.cancel();
        throw new RangeError('Text exceeds size limit');
      }
      chunks.push(utf8.decode(chunk.value, { stream: true }));
    }
    chunks.push(utf8.decode());
    return chunks.join('');
  } finally {
    reader.releaseLock();
  }
}
