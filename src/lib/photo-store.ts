// Saving member photos to the public 'profile-pics' bucket (server only).
//
// Egress (Dec 2026): Supabase's Free plan counts every photo download, so
//  - each file gets a fresh, never-reused path and a one-year cache header,
//    so browsers and Supabase's CDN keep it instead of fetching it again;
//  - photos are shrunk in the browser (public/photo-prep.js) and anything
//    still over MAX_PHOTO_BYTES is refused rather than stored;
//  - a ~400px copy is saved next to each photo ("-sm", see lib/thumb.ts).
// The private 'id-documents' bucket does not use this.

import { supabase } from './supabase';
import { thumbPath, PUBLIC_PHOTOS } from './thumb';

export const PHOTO_BUCKET = 'profile-pics';
export const PHOTO_CACHE = '31536000'; // one year, in seconds
export const MAX_PHOTO_BYTES = 800 * 1024;
export const MAX_THUMB_BYTES = 200 * 1024;
export const TOO_LARGE_MESSAGE = 'That photo is too large to upload. Please choose a smaller one.';

export class PhotoTooLarge extends Error {
  constructor() { super('file_too_large'); }
}

const isFile = (v: unknown): v is File =>
  typeof v === 'object' && v !== null && 'arrayBuffer' in v && typeof (v as File).size === 'number';

/** A file from a form field, or null when the field is empty. */
export const formFile = (v: unknown): File | null => (isFile(v) && v.size > 0 ? v : null);

/** True when the photo is small enough to store. */
export const photoFits = (f: File) => f.size <= MAX_PHOTO_BYTES;

/** A path nobody has used before: <folder>/<prefix>-<time>-<random>.<ext>. */
export function newPhotoPath(folder: string, prefix: string, file: File): string {
  const fromName = (file.name.split('.').pop() || '').toLowerCase();
  const ext = file.type === 'image/jpeg' ? 'jpg'
    : /^(jpe?g|png|webp|gif|heic|heif)$/.test(fromName) ? fromName : 'jpg';
  const rand = Math.random().toString(36).slice(2, 8);
  return `${folder}/${prefix}-${Date.now()}-${rand}.${ext}`;
}

/**
 * Uploads a photo (and its small copy, when the browser sent one) with the
 * long cache header, and returns the photo's public URL. Throws PhotoTooLarge
 * for a photo over MAX_PHOTO_BYTES, or an Error('upload: …') if Storage fails.
 */
export async function storePhoto(file: File, path: string, thumb?: File | null): Promise<string> {
  if (!photoFits(file)) throw new PhotoTooLarge();
  const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, new Uint8Array(await file.arrayBuffer()), {
    contentType: file.type || 'image/jpeg', cacheControl: PHOTO_CACHE, upsert: false,
  });
  if (error) throw new Error('upload: ' + error.message);
  if (thumb && thumb.size > 0 && thumb.size <= MAX_THUMB_BYTES) {
    // Best effort: without it, pages fall back to the full photo.
    try {
      await supabase.storage.from(PHOTO_BUCKET).upload(thumbPath(path), new Uint8Array(await thumb.arrayBuffer()), {
        contentType: thumb.type || 'image/jpeg', cacheControl: PHOTO_CACHE, upsert: false,
      });
    } catch {}
  }
  return supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
}

/** Storage path of a public photo URL, or null if it isn't one of ours. */
export function photoPath(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const p = url.split(PUBLIC_PHOTOS)[1] || url.split('/profile-pics/')[1];
  return p ? decodeURIComponent(p.replace(/[?#].*$/, '')) : null;
}

/** Deletes photos and their small copies (best effort). */
export async function removePhotos(urls: unknown[]): Promise<void> {
  const paths = urls.map(photoPath).filter((p): p is string => !!p);
  if (!paths.length) return;
  try { await supabase.storage.from(PHOTO_BUCKET).remove([...paths, ...paths.map(thumbPath)]); } catch {}
}
