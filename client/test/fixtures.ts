// Small fake files for tests. Only the bytes Sti-Key inspects are real: the RIFF/WEBP header
// and the ANIM chunk marker. `seed` makes each file's content (and hash) different.
export function webpBytes({ animated = false, seed = 0 }: { animated?: boolean; seed?: number } = {}): Uint8Array {
  const bytes = new Uint8Array(64);
  const write = (offset: number, text: string) => [...text].forEach((c, i) => (bytes[offset + i] = c.charCodeAt(0)));
  write(0, "RIFF");
  write(8, "WEBP");
  write(12, animated ? "VP8X" : "VP8 ");
  if (animated) write(30, "ANIM");
  bytes[60] = seed & 0xff;
  bytes[61] = (seed >> 8) & 0xff;
  return bytes;
}

export function webp(options?: { animated?: boolean; seed?: number }): Blob {
  return new Blob([webpBytes(options)], { type: "image/webp" });
}

export function pngBytes(seed = 0): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, seed]);
}

export function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}
