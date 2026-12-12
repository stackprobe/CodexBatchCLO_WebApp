import { isSupportedImageType } from './images.js';
import { createId, documentRecords, localDate, normalizeDocumentName, normalizeTags, reviewStatus, samePageIds } from './model.js';
import { hasInk, inRegion } from './geometry.js';

const databaseName = 'rangai-biyori';
const version = 1;
let opening;

function problem(code, cause) {
  return Object.assign(new Error(code, { cause }), { code });
}

function storageProblem(error) {
  if (typeof error?.code === 'string') return error;
  return problem(error?.name === 'QuotaExceededError' ? 'quota' : 'storage', error);
}

function openDatabase() {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, version);
    let blocked = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('documents', { keyPath: 'id' });
      db.createObjectStore('pages', { keyPath: 'id' }).createIndex('documentId', 'documentId');
      const layers = db.createObjectStore('layers', { keyPath: 'id' });
      layers.createIndex('documentId', 'documentId');
      layers.createIndex('documentReadNumber', ['documentId', 'readNumber'], { unique: true });
      const notes = db.createObjectStore('notes', { keyPath: 'id' });
      for (const field of ['pageId', 'layerId', 'reviewStatus', 'replyToNoteId']) {
        notes.createIndex(field, field);
      }
      db.createObjectStore('displaySettings', { keyPath: 'documentId' });
    };
    request.onblocked = () => {
      blocked = true;
      reject(problem('blocked'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      db.onclose = () => { opening = undefined; };
      resolve(db);
    };
  }).catch(error => {
    opening = undefined;
    throw storageProblem(error);
  });
  return opening;
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact(stores, mode, work) {
  try {
    const db = await openDatabase();
    const transaction = db.transaction(stores, mode);
    const completion = new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error ?? problem('storage'));
    });
    // Attach a handler even when a request fails before we await completion.
    completion.catch(() => {});
    try {
      const value = await work(name => transaction.objectStore(name));
      await completion;
      return value;
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        // A failing request may have already aborted the transaction.
      }
      await completion.catch(() => {});
      throw error;
    }
  } catch (error) {
    throw storageProblem(error);
  }
}

export async function listDocuments() {
  return transact(['documents', 'notes'], 'readonly', async store => {
    const [documents, openNotes] = await Promise.all([
      result(store('documents').getAll()),
      result(store('notes').index('reviewStatus').getAll(reviewStatus.open)),
    ]);
    const counts = new Map();
    for (const note of openNotes) counts.set(note.pageId, (counts.get(note.pageId) ?? 0) + 1);
    return documents.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
      .map(document => ({
        ...document,
        unresolvedCount: document.pageIds.reduce((total, id) => total + (counts.get(id) ?? 0), 0),
      }));
  });
}

export function listQuestionNotes() {
  return transact(['documents', 'notes'], 'readonly', async store => {
    const notes = store('notes');
    const status = notes.index('reviewStatus');
    const replies = notes.index('replyToNoteId');
    const [documents, open, resolved] = await Promise.all([
      result(store('documents').getAll()),
      result(status.getAll(reviewStatus.open)),
      result(status.getAll(reviewStatus.resolved)),
    ]);
    const locations = new Map();
    for (const { id, name, pageIds } of documents) {
      pageIds.forEach((pageId, index) => locations.set(pageId, {
        documentId: id, documentName: name, pageNumber: index + 1,
      }));
    }
    const questions = await Promise.all([...open, ...resolved].map(async note => {
      const { id, pageId, layerId, heading, tags, reviewStatus, updatedAt } = note;
      return {
        id, pageId, layerId, heading, tags, reviewStatus, updatedAt,
        ...locations.get(pageId),
        replyCount: await result(replies.count(id)),
      };
    }));
    questions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    return { documents: documents.map(({ id, name }) => ({ id, name })), questions };
  });
}

export function createDocument(name, images) {
  const trimmedName = normalizeDocumentName(name);
  if (!trimmedName) return Promise.reject(problem('empty-name'));
  if (!images.length) return Promise.reject(problem('empty-images'));
  if (images.some(({ blob, mimeType, width, height }) =>
    !(blob instanceof Blob) || !blob.size || blob.type !== mimeType || !isSupportedImageType(mimeType) ||
    !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)) {
    return Promise.reject(problem('invalid-image'));
  }

  const { document, pages, layer, settings } = documentRecords(trimmedName, images);
  return transact(['documents', 'pages', 'layers', 'displaySettings'], 'readwrite', async store => {
    const pageStore = store('pages');
    await Promise.all([
      result(store('documents').add(document)),
      ...pages.map(page => result(pageStore.add(page))),
      result(store('layers').add(layer)),
      result(store('displaySettings').add(settings)),
    ]);
    return document;
  });
}

export function getDocumentForEdit(documentId) {
  return transact(['documents', 'pages'], 'readonly', async store => {
    const document = await result(store('documents').get(documentId));
    if (!document) throw problem('missing-document');
    const records = await result(store('pages').index('documentId').getAll(documentId));
    const pagesById = new Map(records.map(page => [page.id, page]));
    const pages = document.pageIds.map(id => pagesById.get(id));
    if (pages.includes(undefined)) throw problem('invalid-pages');
    return { document, pages };
  });
}

export function updateDocument(documentId, { name, pageIds }) {
  const trimmedName = normalizeDocumentName(name);
  if (!trimmedName) return Promise.reject(problem('empty-name'));
  const order = [...pageIds];

  return transact(['documents', 'pages'], 'readwrite', async store => {
    const documents = store('documents');
    const current = await result(documents.get(documentId));
    if (!current) throw problem('missing-document');
    if (!samePageIds(current.pageIds, order)) throw problem('invalid-pages');
    const storedIds = await result(store('pages').index('documentId').getAllKeys(documentId));
    if (!samePageIds(storedIds, order)) throw problem('invalid-pages');

    const updated = { ...current, name: trimmedName, pageIds: order, updatedAt: new Date().toISOString() };
    await result(documents.put(updated));
    return updated;
  });
}

export function getReaderData(documentId, pageId) {
  return transact(['documents', 'pages', 'layers', 'notes', 'displaySettings'], 'readonly', async store => {
    const document = documentId && await result(store('documents').get(documentId));
    if (!document) throw problem('missing-document');
    const pages = store('pages');
    const [availableIds, layers, storedSettings] = await Promise.all([
      result(pages.index('documentId').getAllKeys(documentId)),
      result(store('layers').index('documentId').getAll(documentId)),
      result(store('displaySettings').get(documentId)),
    ]);
    const available = new Set(availableIds);
    const pageIds = document.pageIds.filter(id => available.has(id));
    const requested = pageId ?? document.lastOpenedPageId;
    const selected = pageIds.includes(requested) ? requested : pageIds[0];
    if (!selected) throw problem('invalid-pages');
    const initial = layers.find(layer => layer.readNumber === 1);
    if (!initial) throw problem('missing-layer');
    const validLayer = id => layers.some(layer => layer.id === id);
    const settings = validLayer(storedSettings?.editLayerId) &&
      Array.isArray(storedSettings.visibleLayerIds) && storedSettings.visibleLayerIds.length &&
      storedSettings.visibleLayerIds.every(validLayer)
      ? storedSettings
      : { documentId, editLayerId: initial.id, visibleLayerIds: [initial.id] };
    const [page, notes] = await Promise.all([
      result(pages.get(selected)),
      result(store('notes').index('pageId').getAll(selected)),
    ]);
    return { document, page, pageIds, layers, notes, settings, usedFallback: selected !== requested };
  });
}

export function rememberPage(documentId, pageId) {
  return transact(['documents', 'pages'], 'readwrite', async store => {
    const documents = store('documents');
    const [document, page] = await Promise.all([
      result(documents.get(documentId)),
      result(store('pages').get(pageId)),
    ]);
    if (!document) throw problem('missing-document');
    if (page?.documentId !== documentId || !document.pageIds.includes(pageId)) throw problem('missing-page');
    if (document.lastOpenedPageId === pageId) return;
    await result(documents.put({ ...document, lastOpenedPageId: pageId }));
  });
}

export function saveDisplaySettings({ documentId, editLayerId, visibleLayerIds }) {
  const settings = { documentId, editLayerId, visibleLayerIds: [...new Set(visibleLayerIds)] };
  return transact(['documents', 'layers', 'displaySettings'], 'readwrite', async store => {
    const [document, layers] = await Promise.all([
      result(store('documents').get(documentId)),
      result(store('layers').index('documentId').getAll(documentId)),
    ]);
    if (!document) throw problem('missing-document');
    const ids = new Set(layers.map(layer => layer.id));
    if (!ids.has(editLayerId) || !settings.visibleLayerIds.length ||
      !settings.visibleLayerIds.every(id => ids.has(id))) throw problem('missing-layer');
    await result(store('displaySettings').put(settings));
    return settings;
  });
}

export function createRereadLayer(documentId) {
  return transact(['documents', 'layers', 'displaySettings'], 'readwrite', async store => {
    const layers = store('layers');
    const [document, existing] = await Promise.all([
      result(store('documents').get(documentId)),
      result(layers.index('documentId').getAll(documentId)),
    ]);
    if (!document) throw problem('missing-document');
    if (!existing.some(layer => layer.readNumber === 1)) throw problem('missing-layer');
    const date = new Date();
    const layer = {
      id: createId(), documentId, readNumber: Math.max(...existing.map(item => item.readNumber)) + 1,
      createdAt: date.toISOString(), localDate: localDate(date),
    };
    const settings = { documentId, editLayerId: layer.id, visibleLayerIds: [layer.id] };
    await Promise.all([
      result(layers.add(layer)),
      result(store('displaySettings').put(settings)),
    ]);
    return { layer, settings };
  });
}

export function saveNote(input, { expectedRevision } = {}) {
  const { id, pageId, layerId, strokes, connector, heading = '', tags = [], replyToNoteId = null } = input;
  if (!Array.isArray(strokes) || !strokes.length || !strokes.every(stroke =>
    Number.isFinite(stroke?.widthRatio) && stroke.widthRatio > 0 && stroke.widthRatio <= 1 &&
    Array.isArray(stroke.points) && stroke.points.every(inRegion) && hasInk(stroke))) {
    return Promise.reject(problem('missing-ink'));
  }
  if (!inRegion(connector?.marginStart) || !inRegion(connector?.imageEnd)) {
    return Promise.reject(problem('missing-connector'));
  }
  const editing = expectedRevision !== undefined;
  const noteId = id ?? createId();
  return transact(['documents', 'pages', 'layers', 'notes'], 'readwrite', async store => {
    const notes = store('notes');
    const [page, layer, current] = await Promise.all([
      result(store('pages').get(pageId)),
      result(store('layers').get(layerId)),
      result(notes.get(noteId)),
    ]);
    if (!page || layer?.documentId !== page.documentId) throw problem('invalid-note-reference');
    const document = await result(store('documents').get(page.documentId));
    if (!document?.pageIds.includes(pageId)) throw problem('invalid-note-reference');
    if (editing ? current?.revision !== expectedRevision : !!current) {
      throw Object.assign(problem('note-conflict'), { latest: current });
    }
    if (current && (current.pageId !== pageId || current.layerId !== layerId)) {
      throw problem('invalid-note-reference');
    }
    const replyId = current ? current.replyToNoteId ?? null : replyToNoteId;
    if (replyId !== null) {
      const parent = await result(notes.get(replyId));
      const parentLayer = parent && await result(store('layers').get(parent.layerId));
      if (!parent || parent.pageId !== pageId || parentLayer?.documentId !== layer.documentId ||
        parentLayer.readNumber >= layer.readNumber) throw problem('invalid-note-reference');
    }
    const now = new Date().toISOString();
    const note = {
      id: noteId, pageId, layerId, strokes, connector, heading: heading.trim(),
      tags: normalizeTags(tags), reviewStatus: current?.reviewStatus ?? reviewStatus.none,
      replyToNoteId: replyId, createdAt: current?.createdAt ?? now,
      updatedAt: now, revision: (current?.revision ?? 0) + 1,
    };
    await result(editing ? notes.put(note) : notes.add(note));
    return note;
  });
}

export function setReviewStatus(noteId, status, expectedRevision) {
  if (status !== reviewStatus.open && status !== reviewStatus.resolved) {
    return Promise.reject(problem('invalid-review-status'));
  }
  return transact(['documents', 'pages', 'layers', 'notes'], 'readwrite', async store => {
    const notes = store('notes');
    const current = await result(notes.get(noteId));
    if (!current || current.revision !== expectedRevision) {
      throw Object.assign(problem('note-conflict'), { latest: current });
    }
    const [page, layer] = await Promise.all([
      result(store('pages').get(current.pageId)),
      result(store('layers').get(current.layerId)),
    ]);
    if (!page || layer?.documentId !== page.documentId) throw problem('invalid-note-reference');
    const document = await result(store('documents').get(page.documentId));
    if (!document?.pageIds.includes(current.pageId)) throw problem('invalid-note-reference');
    if (current.reviewStatus === status) return current;
    const updated = {
      ...current, reviewStatus: status, updatedAt: new Date().toISOString(), revision: current.revision + 1,
    };
    await result(notes.put(updated));
    return updated;
  });
}
