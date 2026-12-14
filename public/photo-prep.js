// Shrinks a member photo in the browser before it is uploaded, and makes
// its ~400px small copy (Supabase Storage egress, Dec 2026; see
// src/lib/photo-store.ts and src/lib/thumb.ts).
//
//   window.myahPhotos.prepare(file, { max: 1600, quality: 0.82 })
//     -> Promise<{ full: File, thumb: File | null }>
//
// full is a JPEG at most `max` px on its longest side (never over 1600) and
// under ~780 KB: if the first try is bigger, it retries at lower quality,
// then smaller. If the browser can't read the file (e.g. some HEIC photos),
// full is the original file and thumb is null; the server refuses anything
// over 800 KB with a friendly message.
(function () {
  var LIMIT = 780 * 1024;
  var THUMB_PX = 400;

  var load = function (file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  };

  var draw = function (img, max, quality) {
    return new Promise(function (resolve) {
      var w = img.naturalWidth, h = img.naturalHeight;
      var k = Math.min(1, max / Math.max(w, h));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k));
      c.height = Math.max(1, Math.round(h * k));
      var ctx = c.getContext('2d');
      if (!ctx) { resolve(null); return; }
      ctx.fillStyle = '#fff'; // transparent PNGs: white, not black, as JPEG
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(function (b) { resolve(b); }, 'image/jpeg', quality);
    });
  };

  var prepare = async function (file, opts) {
    opts = opts || {};
    var max = Math.min(opts.max || 1600, 1600);
    var quality = opts.quality || 0.82;
    var img = await load(file);
    if (!img) return { full: file, thumb: null };
    var base = String(file.name || 'photo').replace(/\.[^.]+$/, '') || 'photo';
    var blob = null;
    var tries = [quality, Math.min(quality, 0.72), Math.min(quality, 0.62)];
    for (var size = max; size >= 600 && !(blob && blob.size <= LIMIT); size = Math.round(size * 0.75)) {
      for (var i = 0; i < tries.length; i++) {
        blob = await draw(img, size, tries[i]);
        if (!blob || blob.size <= LIMIT) break;
      }
      if (!blob) break;
    }
    var small = await draw(img, THUMB_PX, 0.78);
    URL.revokeObjectURL(img.src);
    if (!blob) return { full: file, thumb: null };
    return {
      full: new File([blob], base + '.jpg', { type: 'image/jpeg' }),
      thumb: small ? new File([small], base + '-sm.jpg', { type: 'image/jpeg' }) : null,
    };
  };

  window.myahPhotos = { prepare: prepare };
})();
