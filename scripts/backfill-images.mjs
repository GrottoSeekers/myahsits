// One-off tidy-up of the public 'profile-pics' bucket (Supabase egress, Dec 2026).
// For every photo already stored it:
//   - re-compresses anything over 500 KB or 1600px (JPEG, quality 82, longest
//     side 1600px; PNGs with transparency stay PNG),
//   - creates the missing ~400px small copy ("-sm" before the extension,
//     see src/lib/thumb.ts),
//   - re-uploads with Cache-Control max-age=31536000 (one year).
// Files are re-uploaded in place (upsert), so every URL in the database keeps
// working. Booking-request photos (enquiries/…) get the first and last step
// but no small copy. The private 'id-documents' bucket is not touched.
//
//   SUPABASE_URL=https://….supabase.co SUPABASE_SERVICE_ROLE_KEY=… \
//     node scripts/backfill-images.mjs --dry-run      # report only, changes nothing
//   … node scripts/backfill-images.mjs                # do it
//
// Options: --dry-run, --prefix <folder> (only files under it), --limit <n>.
// Files that are already small, have their small copy and the one-year cache
// header are skipped without being downloaded. Every other file is downloaded
// once (also in --dry-run, to measure it), which counts towards egress.
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';

const BUCKET = 'profile-pics';
const CACHE = '31536000';
const MAX_BYTES = 500 * 1024;
const MAX_PX = 1600;
const THUMB_PX = 400;
const QUALITY = 82;
const THUMB_QUALITY = 78;
const CONCURRENCY = 4;

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry-run');
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const PREFIX = (opt('--prefix') || '').replace(/^\/+|\/+$/g, '');
const LIMIT = Number(opt('--limit')) || Infinity;

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.');
  process.exit(1);
}
const storage = createClient(url, key, { auth: { persistSession: false } }).storage.from(BUCKET);

// Same rule as src/lib/thumb.ts.
const thumbPath = (p) => { const m = /(\.[a-z0-9]{2,5})$/i.exec(p); return m ? p.slice(0, -m[1].length) + '-sm' + m[1] : p + '-sm'; };
const isThumb = (p) => /-sm(\.[a-z0-9]+)?$/i.test(p);
const kb = (n) => (n / 1024).toFixed(0) + ' KB';
const mb = (n) => (n / 1024 / 1024).toFixed(2) + ' MB';

/** Every file in the bucket (folders are walked), with its stored metadata. */
async function listAll(prefix) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await storage.list(prefix, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw new Error(`list ${prefix || '/'}: ${error.message}`);
    for (const item of data) {
      const path = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) out.push(...(await listAll(path))); // a folder
      else if (item.name !== '.emptyFolderPlaceholder') out.push({ path, meta: item.metadata || {} });
    }
    if (data.length < 1000) break;
  }
  return out;
}

const hasLongCache = (meta) => String(meta.cacheControl || '').includes(`max-age=${CACHE}`);

/** Encodes like the site does: JPEG, or PNG when the picture has transparency. */
async function encode(input, px, quality, keepPng) {
  const img = sharp(input, { failOn: 'none' }).rotate().resize({ width: px, height: px, fit: 'inside', withoutEnlargement: true });
  return keepPng
    ? { buf: await img.png({ compressionLevel: 9, palette: true }).toBuffer(), type: 'image/png' }
    : { buf: await img.flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg: true }).toBuffer(), type: 'image/jpeg' };
}

async function upload(path, buf, type) {
  const { error } = await storage.upload(path, buf, { contentType: type, cacheControl: CACHE, upsert: true });
  if (error) throw new Error(`upload ${path}: ${error.message}`);
}

const totals = { files: 0, skipped: 0, recompressed: 0, cacheOnly: 0, thumbs: 0, failed: 0, before: 0, after: 0, thumbBytes: 0 };

async function processFile({ path, meta }, existing) {
  const size = Number(meta.size || meta.contentLength || 0);
  const isEnquiry = path.startsWith('enquiries/');
  const needThumb = !isEnquiry && !existing.has(thumbPath(path));
  const mime = String(meta.mimetype || '');
  if (mime && !mime.startsWith('image/')) { totals.skipped++; return; }
  // Already done: small, has its small copy, long cache. No download needed.
  if (size && size <= MAX_BYTES && !needThumb && hasLongCache(meta)) { totals.skipped++; return; }

  const { data: blob, error } = await storage.download(path);
  if (error) throw new Error(`download: ${error.message}`);
  const original = Buffer.from(await blob.arrayBuffer());
  const notes = [];

  let info = null;
  try { info = await sharp(original, { failOn: 'none' }).metadata(); } catch {}
  let body = original, type = mime || 'image/jpeg';

  if (info) {
    const keepPng = info.format === 'png' && info.hasAlpha;
    const longest = Math.max(info.width || 0, info.height || 0);
    if (original.length > MAX_BYTES || longest > MAX_PX) {
      const out = await encode(original, MAX_PX, QUALITY, keepPng);
      // Only keep it if it is actually smaller (or the picture was too big).
      if (out.buf.length < original.length || longest > MAX_PX) {
        body = out.buf; type = out.type;
        notes.push(`shrunk ${kb(original.length)} -> ${kb(body.length)}${longest > MAX_PX ? ` (${longest}px)` : ''}`);
        totals.recompressed++;
      }
    }
  } else {
    notes.push('not readable as an image: cache header only');
  }
  if (body === original && !hasLongCache(meta)) { totals.cacheOnly++; notes.push('cache header'); }

  let thumb = null;
  if (needThumb && info) {
    thumb = await encode(original, THUMB_PX, THUMB_QUALITY, info.format === 'png' && info.hasAlpha);
    notes.push(`small copy ${kb(thumb.buf.length)}`);
    totals.thumbs++; totals.thumbBytes += thumb.buf.length;
  }

  totals.before += original.length;
  totals.after += body.length;
  if (!notes.length) { totals.skipped++; return; }
  console.log(`${DRY ? '[dry run] ' : ''}${path}: ${notes.join(', ')}`);
  if (DRY) return;
  // Re-upload in place even when only the cache header changes: Storage
  // has no way to change a file's headers without sending it again.
  if (body !== original || !hasLongCache(meta)) await upload(path, body, type);
  if (thumb) await upload(thumbPath(path), thumb.buf, thumb.type);
}

const all = await listAll(PREFIX);
const existing = new Set(all.map((f) => f.path));
const todo = all.filter((f) => !isThumb(f.path)).slice(0, LIMIT);
// Small copies already in the bucket: just make sure they have the long cache.
const thumbsToCache = all.filter((f) => isThumb(f.path) && !hasLongCache(f.meta));
console.log(`${all.length} files in ${BUCKET}${PREFIX ? '/' + PREFIX : ''}; checking ${todo.length} photos${DRY ? ' (dry run: nothing is changed)' : ''}.`);

let next = 0;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  while (next < todo.length) {
    const f = todo[next++];
    totals.files++;
    try { await processFile(f, existing); } catch (e) { totals.failed++; console.error(`${f.path}: FAILED ${e.message}`); }
  }
}));
for (const f of thumbsToCache) {
  console.log(`${DRY ? '[dry run] ' : ''}${f.path}: cache header (small copy)`);
  if (DRY) continue;
  try {
    const { data, error } = await storage.download(f.path);
    if (error) throw new Error(error.message);
    await upload(f.path, Buffer.from(await data.arrayBuffer()), f.meta.mimetype || 'image/jpeg');
  } catch (e) { totals.failed++; console.error(`${f.path}: FAILED ${e.message}`); }
}

const saved = totals.before - totals.after;
console.log('');
console.log(`Photos checked:        ${totals.files}`);
console.log(`Already fine:          ${totals.skipped}`);
console.log(`Re-compressed:         ${totals.recompressed}`);
console.log(`Cache header only:     ${totals.cacheOnly + thumbsToCache.length}`);
console.log(`Small copies created:  ${totals.thumbs} (${mb(totals.thumbBytes)})`);
console.log(`Failed:                ${totals.failed}`);
console.log(`Bytes saved:           ${mb(saved)} (${mb(totals.before)} -> ${mb(totals.after)} for the photos downloaded)`);
if (DRY) console.log('\nDry run: nothing was uploaded. Run again without --dry-run to apply.');
