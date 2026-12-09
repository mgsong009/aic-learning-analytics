// Helpers for screens that fall back to reference (example) data. Each returns the
// value it picked together with whether that value is example data, so a badge
// always follows the same decision that chose what is displayed.

/** True for a non-empty list (or any value with a truthy length). */
export const hasItems = (value) => Boolean(value?.length)

/** Use `live` when `isUsable(live)` holds, else `reference`; `example` marks the fallback. */
export function pickLive(live, reference, isUsable = Boolean) {
  return isUsable(live) ? { value: live, example: false } : { value: reference, example: true }
}

/**
 * Merge `live` over `reference` key by key (like `{ ...reference, ...live }`).
 * `exampleKeys` holds the reference keys `live` does not provide.
 */
export function mergeLive(live, reference) {
  const source = live || {}
  return {
    value: { ...reference, ...source },
    exampleKeys: new Set(Object.keys(reference).filter((key) => !Object.prototype.hasOwnProperty.call(source, key))),
  }
}
