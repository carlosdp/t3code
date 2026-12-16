// The map, widget timelines and APNs alerts must agree before the app has ever opened Space.
// Each of four lab coat colors has the same six faces in the bundled portrait set.
export function leadAvatar(threadId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < threadId.length; i++) {
    hash = Math.imul(hash ^ threadId.charCodeAt(i), 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) % 24;
}
