export const reviewStatus = Object.freeze({
  none: 'none',
  open: 'open',
  resolved: 'resolved',
});

export const reviewStatusLabels = Object.freeze({
  none: '指定なし',
  open: '続けて考える',
  resolved: '解決済み',
});

export function normalizeTags(tags) {
  return [...new Set(tags.map(tag => tag.trim()).filter(Boolean))];
}

export function normalizeDocumentName(name) {
  return name.trim();
}

export function createId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
    byte.toString(16).padStart(2, '0')).join('');
}

export function localDate(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function pageNumber(document, pageId) {
  return document.pageIds.indexOf(pageId) + 1;
}

export function samePageIds(current, proposed) {
  const ids = new Set(proposed);
  return current.length === proposed.length && ids.size === proposed.length &&
    current.every(id => ids.has(id));
}

export function documentRecords(name, images, date = new Date()) {
  const documentId = createId();
  const timestamp = date.toISOString();
  const pages = images.map(({ fileName, mimeType, width, height, blob }) => ({
    id: createId(), documentId, fileName, mimeType, width, height, blob,
  }));
  const layer = {
    id: createId(), documentId, readNumber: 1, createdAt: timestamp, localDate: localDate(date),
  };
  const document = {
    id: documentId, name, pageIds: pages.map(page => page.id),
    lastOpenedPageId: pages[0].id, createdAt: timestamp, updatedAt: timestamp,
  };
  const settings = { documentId, editLayerId: layer.id, visibleLayerIds: [layer.id] };
  return { document, pages, layer, settings };
}
