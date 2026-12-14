// "Add to Home Screen" support. Every page's <head> gets these tags from
// the middleware (src/middleware.ts), so no page has to remember them:
// the web app manifest, the brown paw home-screen icons, iOS standalone
// meta tags and the service worker registration (public/sw.js).

const TAGS = [
  '<link rel="manifest" href="/manifest.json" />',
  '<meta name="theme-color" content="#faf6ee" />',
  '<meta name="application-name" content="MYAH" />',
  '<meta name="mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-title" content="MYAH" />',
  '<meta name="apple-mobile-web-app-status-bar-style" content="default" />',
  '<meta name="format-detection" content="telephone=no" />',
  '<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />',
  '<link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png" />',
  '<link rel="apple-touch-icon" sizes="167x167" href="/icons/apple-touch-icon-167.png" />',
  '<link rel="apple-touch-icon" sizes="152x152" href="/icons/apple-touch-icon-152.png" />',
  '<link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32.png" />',
  '<link rel="icon" type="image/png" sizes="16x16" href="/icons/favicon-16.png" />',
  // Member photos' small copies (lib/thumb.ts): window.myahThumb(url) for
  // page scripts, and an older photo with no small copy yet falls back to
  // the full photo instead of showing a broken image.
  "<script>(function(){var M='/storage/v1/object/public/profile-pics/',S=/-sm(\\.[a-z0-9]+)?(?=[?#]|$)/i;" +
    "window.myahThumb=function(u){if(typeof u!=='string'||u.indexOf(M)<0)return u;var i=u.search(/[?#]/),b=i<0?u:u.slice(0,i),r=i<0?'':u.slice(i),p=b.split(M)[1]||'';" +
    "if(!p||p.indexOf('enquiries/')===0||S.test(b))return u;var e=/(\\.[a-z0-9]{2,5})$/i.exec(b);return (e?b.slice(0,-e[1].length)+'-sm'+e[1]:b+'-sm')+r};" +
    "document.addEventListener('error',function(e){var t=e.target;if(!t||t.tagName!=='IMG')return;var s=t.getAttribute('src')||'';" +
    "if(s.indexOf(M)>=0&&S.test(s))t.src=s.replace(S,'$1')},true)})()</script>",
  "<script>if('serviceWorker' in navigator){addEventListener('load',function(){navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(function(){})})}</script>",
].join('');

// Older per-page icon links that the tags above replace.
const OLD = /<link rel="apple-touch-icon" href="\/images\/app-tile\.png"\s*\/?>/g;

/** Adds the PWA tags to an HTML page (once). */
export function withPwaHead(html: string): string {
  if (html.includes('rel="manifest"') || !html.includes('</head>')) return html;
  return html.replace(OLD, '').replace('</head>', TAGS + '</head>');
}
