// _variant-label — the one source of truth for a variant's display label on
// the SERVER side. Mirror of js/variant-label.js; read that file's header for
// what this replaced and why the formula is absolute rather than differential.
//
// KEEP THE TWO IN SYNC. scripts/variant-label.test.mjs runs both over the same
// inputs and fails the deploy if they disagree.
//
//   variant_label, verbatim, when non-empty
//   else  color + " / " + finish   (finish dropped when it says nothing new)
//   else  whichever of the two is present
//   else  ""
//
// "Says nothing new" means every WORD of the finish already appears in the
// colour, so {color:'Satin Stainless Steel', finish:'Satin'} reads "Satin
// Stainless Steel". Word-level and every-word are both load-bearing — see the
// long note in js/variant-label.js for the two cases they protect.
function clean(s) { return typeof s === 'string' ? s.trim() : ''; }

function words(s) {
  return s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function finishAddsNothing(color, finish) {
  const fw = words(finish);
  if (!fw.length) return true;
  const cw = words(color);
  return fw.every((w) => cw.includes(w));
}

export function variantLabel(v) {
  if (!v) return '';
  const override = clean(v.variant_label);
  if (override) return override;

  const color  = clean(v.color);
  const finish = clean(v.finish);

  if (color && finish) {
    if (finishAddsNothing(color, finish)) return color;
    return color + ' / ' + finish;
  }
  return color || finish || '';
}

export function variantLabelOr(v, fallback = '') {
  return variantLabel(v) || fallback;
}

// Mirror of variantSpecs in js/variant-label.js — see the reasoning there.
// scripts/variant-label.test.mjs runs both over the same inputs.
const SPEC_KEYS = ['reticle', 'reticle_color', 'battery_type', 'mount_system'];

function specPart(key, value) {
  if (key === 'reticle_color' && !/\b(dot|reticle)\b/i.test(value)) return value + ' dot';
  return value;
}

export function variantSpecs(v) {
  if (!v) return '';
  const out = [];
  for (const key of SPEC_KEYS) {
    const val = clean(v[key]);
    if (val) out.push(specPart(key, val));
  }
  return out.join(' · ');
}

// Mirror of variantOptionLabels in js/variant-label.js — see the reasoning
// there. scripts/variant-label.test.mjs runs both over the same inputs.
function distinctCount(list, key) {
  const seen = new Set();
  for (const v of list) seen.add(clean(v && v[key]).toLowerCase());
  return seen.size;
}

export function variantOptionLabels(variants, category) {
  const list = variants || [];
  const absolute = list.map((v) => variantLabel(v));
  if (category !== 'optic' || list.length < 2) return absolute;
  const bodyVaries = distinctCount(list, 'color') > 1 || distinctCount(list, 'finish') > 1;
  const finishVaries = distinctCount(list, 'finish') > 1;
  const dotVaries = distinctCount(list, 'reticle') > 1 || distinctCount(list, 'reticle_color') > 1;
  if (!bodyVaries && !dotVaries) return absolute;
  const out = list.map((v, i) => {
    const parts = [];
    if (bodyVaries) {
      const color = clean(v.color), finish = clean(v.finish);
      const body = (finishVaries && finish && !(color && finishAddsNothing(color, finish)))
        ? [color, finish].filter(Boolean).join(' · ') : color;
      if (body) parts.push(body);
    }
    if (dotVaries) {
      const dot = [clean(v.reticle_color), clean(v.reticle)].filter(Boolean).join(' ');
      if (dot) parts.push(dot);
    }
    return parts.join(' · ') || absolute[i];
  });
  return new Set(out).size === out.length ? out : absolute;
}
