/** Only in-app paths are followed from a notification ("/x", never "//host" or "https://..."). */
export function safeAppLink(link: unknown): string | null {
  if (typeof link !== 'string') return null;
  return /^\/(?!\/)\S*$/.test(link) ? link : null;
}
