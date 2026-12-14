// _optic-cuts.mjs — the server's handle on js/optic-cuts.js, the ONE place
// a slide variant's optic cuts are read and named. Not a copy: it reads the
// browser file and evaluates it, the _slide-fit.mjs shape, so the product
// page and the Armory / catalog / admin form word a cut the same way by
// construction. Shipped by included_files ([functions."product-page"]).
// When the file cannot be read the loader answers null and the page renders
// without its optic-cut sections (x-optic-cuts: no-rule).
import { readFile } from 'node:fs/promises';

const CANDIDATES = [
  'js/optic-cuts.js',
  './js/optic-cuts.js',
  new URL('../../js/optic-cuts.js', import.meta.url),
];

let cached = null;
export async function loadOpticCuts() {
  if (cached) return cached;
  for (const candidate of CANDIDATES) {
    let src;
    try { src = await readFile(candidate, 'utf8'); } catch { continue; }
    const scope = {};
    new Function('window', src)(scope);
    if (scope.OpticCuts && typeof scope.OpticCuts.cutsOf === 'function') {
      cached = scope.OpticCuts;
      return cached;
    }
  }
  return null;
}
