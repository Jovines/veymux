/** Cache JSON tokens per object field, including large unchanged string fields.
 * Domain objects may mutate in place, so identity alone is never a validity test. */
export class IncrementalJson {
  private objects = new WeakMap<object, { keys: string[]; values: unknown[]; children: string[]; sizes: number[]; json: string; bytes: number }>();
  encode(value: unknown, immutable = false, immutableChildren = false): { json: string; bytes: number } {
    if (!value || typeof value !== 'object') {
      const json = JSON.stringify(value) ?? 'null';
      return { json, bytes: Buffer.byteLength(json) };
    }
    const cached = this.objects.get(value);
    if (immutable && cached) return cached;
    const array = Array.isArray(value), object = value as Record<string, unknown>;
    const keys = array ? Array.from({ length: value.length }, (_, index) => String(index)) : Object.keys(object).filter(key => object[key] !== undefined);
    const previous = cached;
    if (immutableChildren && previous && keys.length === previous.keys.length
      && keys.every((key, index) => key === previous.keys[index] && Object.is(object[key], previous.values[index]))) return previous;
    let changed = !previous || keys.length !== previous.keys.length;
    const values: unknown[] = [], children: string[] = [], sizes: number[] = [];
    let bytes = 2 + Math.max(0, keys.length - 1);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i], entry = object[key];
      const reuse = previous && previous.keys[i] === key && Object.is(previous.values[i], entry) && (immutableChildren || !entry || typeof entry !== 'object');
      const encoded = reuse ? { json: previous.children[i], bytes: previous.sizes[i] } : this.encode(entry, immutable || immutableChildren);
      const token = encoded.json;
      if (previous?.keys[i] !== key || previous?.children[i] !== token) changed = true;
      values.push(entry); children.push(token); sizes.push(encoded.bytes);
      bytes += encoded.bytes + (array ? 0 : Buffer.byteLength(JSON.stringify(key)) + 1);
    }
    if (!changed && previous) return previous;
    const json = array ? `[${children.join(',')}]` : `{${keys.map((key, index) => `${JSON.stringify(key)}:${children[index]}`).join(',')}}`;
    const result = { keys, values, children, sizes, json, bytes };
    this.objects.set(value, result);
    return result;
  }
}

/** Establish the payload immutability contract before using identity caches. */
export function freezeJsonPayload(value: unknown): void {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
  for (const child of Object.values(value)) freezeJsonPayload(child);
  Object.freeze(value);
}
