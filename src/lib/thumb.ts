// Small copies of member photos (Supabase Storage egress, Dec 2026).
// Every photo in the public 'profile-pics' bucket is uploaded with a ~400px
// copy next to it: same path with "-sm" before the extension
// (abc.jpg -> abc-sm.jpg). Avatars, cards, lists and toasts use the small
// copy; hero slides, galleries and the lightbox keep the full photo.
// Older photos may have no small copy yet: the head script in lib/pwa.ts
// swaps a failed "-sm" image back to the full photo, so nothing breaks.
// Works on the server and in the browser (no imports).

export const PUBLIC_PHOTOS = '/storage/v1/object/public/profile-pics/';
const SM = /-sm(\.[a-z0-9]+)?$/i;

/** Storage path -> path of its small copy ("a/b.jpg" -> "a/b-sm.jpg"). */
export function thumbPath(path: string): string {
  const m = /(\.[a-z0-9]{2,5})$/i.exec(path);
  return m ? path.slice(0, -m[1].length) + '-sm' + m[1] : path + '-sm';
}

/** Is this storage path already a small copy? */
export function isThumbPath(path: string): boolean {
  return SM.test(path);
}

/** URL of a member photo's small copy; any other URL is returned unchanged. */
export function thumbUrl<T>(url: T): T {
  if (typeof url !== 'string' || !url.includes(PUBLIC_PHOTOS)) return url;
  const cut = url.search(/[?#]/);
  const base = cut < 0 ? url : url.slice(0, cut);
  const rest = cut < 0 ? '' : url.slice(cut);
  const path = base.split(PUBLIC_PHOTOS)[1] || '';
  // Booking-request photos (enquiries/…) have no small copies.
  if (!path || path.startsWith('enquiries/') || isThumbPath(path)) return url;
  return (base.split(PUBLIC_PHOTOS)[0] + PUBLIC_PHOTOS + thumbPath(path) + rest) as T;
}
