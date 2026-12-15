/**
 * Only in-app paths are followed from a notification ("/x", never "//host", "/\\host" or
 * "https://..."): browsers read a backslash like a slash, so "/\\host" is another site.
 */
export function safeAppLink(link: unknown): string | null {
  if (typeof link !== 'string') return null;
  return /^\/(?![/\\])[^\s\\]*$/.test(link) ? link : null;
}
