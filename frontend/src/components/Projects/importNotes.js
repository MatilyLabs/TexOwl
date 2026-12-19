// What to tell the user about files an import left out: the real reason for
// each file (too large, unsupported type, or something else), in plain words.

export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/** 'size', 'type' or 'other'. Older answers have no kind: read it from the reason. */
export function skipKind(item) {
  if (item.kind === 'size' || item.kind === 'type' || item.kind === 'other') return item.kind;
  const reason = String(item.reason || '');
  if (/^larger than /i.test(reason)) return 'size';
  if (/file type not supported/i.test(reason)) return 'type';
  return 'other';
}

const sentence = (text) => {
  const trimmed = String(text || '').trim();
  return trimmed ? `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}` : 'Not imported';
};

/** The words beside one file. */
export function skipText(item) {
  const kind = skipKind(item);
  if (kind === 'size') {
    const limit = item.limit ? `, the limit is ${formatSize(item.limit)}` : '';
    const own = item.bytes ? `This file is ${formatSize(item.bytes)}${limit}` : `Larger than the size limit${limit}`;
    return `Too large. ${own}.`;
  }
  if (kind === 'type') {
    const extension = String(item.path || '').match(/\.[^./]+$/)?.[0];
    return `Type not supported${extension ? ` (${extension})` : ''}`;
  }
  return sentence(item.reason);
}

/**
 * { title, notes: [string], items: [{ path, text }] } for a list of skipped
 * files. Each note explains one reason and appears only if some file has it.
 */
export function describeSkipped(skipped = []) {
  const kinds = new Set(skipped.map(skipKind));
  const notes = [];
  if (kinds.has('size')) {
    notes.push('Too large: these files are bigger than the size limit of this copy of TexOwl. Make them smaller, then add them in the editor.');
  }
  if (kinds.has('type')) {
    notes.push('Type not supported: TexOwl keeps LaTeX sources, bibliographies, data files, fonts and PDF, PNG, JPG, WebP or EPS images. If the document uses one of these files, convert it (for example .svg to .pdf) and add it in the editor.');
  }
  if (kinds.has('other')) {
    notes.push('Other files could not be imported for the reason shown beside them.');
  }
  const count = skipped.length;
  return {
    title: `${count} file${count === 1 ? ' was' : 's were'} left out`,
    notes,
    items: skipped.map((item) => ({ path: item.path, text: skipText(item) })),
  };
}
