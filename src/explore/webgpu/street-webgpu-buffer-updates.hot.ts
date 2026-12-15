// Only for buffers with one host writer per range. Retain the exact words,
// including signed zero, so a held view needs no transfer or GPU readback.
// A changed prefix and suffix share one queue write in their original order.
export class StreetBufferUpdates {
  private target?: GPUBuffer;
  private source?: Float32Array;
  private words?: Uint32Array<ArrayBuffer>;
  private previous = new Uint32Array(0);
  private written = 0;

  write(
    queue: GPUQueue,
    target: GPUBuffer,
    source: Float32Array<ArrayBuffer>,
    count = source.length,
  ) {
    if (this.source !== source || this.target !== target) {
      this.source = source;
      this.target = target;
      this.words = new Uint32Array(source.buffer, source.byteOffset, source.length);
      this.previous = new Uint32Array(source.length);
      this.written = 0;
    }
    const words = this.words!;
    const previous = this.previous;
    const known = Math.min(count, this.written);
    let first = 0;
    while (first < known && words[first] === previous[first]) first++;
    if (first === count) return;
    let end = count;
    if (known === count) while (end > first && words[end - 1] === previous[end - 1]) end--;
    queue.writeBuffer(target, first * Uint32Array.BYTES_PER_ELEMENT, words, first, end - first);
    for (let i = first; i < end; i++) previous[i] = words[i];
    this.written = Math.max(count, this.written);
  }
}
