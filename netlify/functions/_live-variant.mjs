// _live-variant.mjs — the server's handle on js/live-variant.js, the ONE
// rule for what a saved part shows for its option (the live variant while
// it is active, else the saved copy). Not a copy: it reads the browser file
// and evaluates it, the _optic-cuts.mjs shape, handing it the server's
// variantLabel / variantSpecs. Shipped by included_files
// ([functions."build-og"]). When the file cannot be read the loader answers
// null and build-og renders the saved copy, as it did before
// (x-build-og-variants: no-rule).
import { readFile } from 'node:fs/promises';
import { variantLabel, variantSpecs } from './_variant-label.mjs';

const CANDIDATES = [
  'js/live-variant.js',
  './js/live-variant.js',
  new URL('../../js/live-variant.js', import.meta.url),
];

let cached = null;
export async function loadLiveVariant() {
  if (cached) return cached;
  for (const candidate of CANDIDATES) {
    let src;
    try { src = await readFile(candidate, 'utf8'); } catch { continue; }
    const scope = { variantLabel, variantSpecs };
    new Function('window', src)(scope);
    if (scope.LiveVariant && typeof scope.LiveVariant.resolve === 'function') {
      cached = scope.LiveVariant;
      return cached;
    }
  }
  return null;
}

// What a variant row must carry for the rule: the label's axes, the specs
// line, the photo and the MSRP. Active rows only.
export const LIVE_VARIANT_SELECT =
  'id,variant_label,color,finish,reticle,reticle_color,battery_type,mount_system,primary_image_url,msrp';
