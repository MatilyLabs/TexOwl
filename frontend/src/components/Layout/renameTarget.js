// The new name of a file or folder that is renamed in the file tree.

// A name cannot end with dots or spaces: Windows drops them, and "f." with
// the extension .bib would become "f..bib".
const withoutTrailingDots = (name) => name.replace(/[. ]+$/, '');

/**
 * The name to rename to, from what was typed. A file keeps its extension
 * (`fixedExtension`, such as ".bib", or "" for a folder or a file without
 * one). Returns "" when no usable name was typed.
 */
export function renameTarget(typed, fixedExtension = '') {
  let base = withoutTrailingDots(typed || '');
  // The extension is added to what was typed, unless it was typed too
  // ("refs.bib" must not become "refs.bib.bib").
  if (fixedExtension && base.length > fixedExtension.length
    && base.toLowerCase().endsWith(fixedExtension.toLowerCase())) {
    base = withoutTrailingDots(base.slice(0, -fixedExtension.length));
  }
  return base ? `${base}${fixedExtension}` : '';
}
