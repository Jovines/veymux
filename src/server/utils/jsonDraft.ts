import { Immer, current, isDraft } from 'immer';

// JSON records remain mutable inside the domain stores. A separate Immer
// instance avoids freezing state shared with existing synchronous APIs.
const immer = new Immer({ autoFreeze: false });
function unwrap<T>(value: T): T {
  if (!value || typeof value !== 'object') return value;
  if (isDraft(value)) return current<object>(value) as T;
  let result = value as Record<PropertyKey, unknown>;
  for (const key of Reflect.ownKeys(value)) {
    const entry = result[key], next = unwrap(entry);
    if (next !== entry) {
      if (result === value) result = (Array.isArray(value) ? [...value] : { ...value }) as Record<PropertyKey, unknown>;
      result[key] = next;
    }
  }
  return result as T;
}

/** Preserve unchanged record identity and clone only the modified paths. */
export function jsonDraft<T extends object>(base: T) {
  const value = immer.createDraft(base);
  return { value: value as T, finish: () => immer.finishDraft(value) as T, unwrap };
}

/** structuredClone cannot accept drafts used inside a transaction. */
export function cloneJsonValue<T>(value: T): T { return structuredClone(unwrap(value)); }
