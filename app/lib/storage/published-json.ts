/** Decode a published JSON fragment, treating malformed text as unavailable. */
export function parsePublishedJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}
