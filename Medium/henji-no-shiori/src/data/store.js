import { isCalendarDate, localDate, utcTimestamp } from '../domain/dates.js';
import { canOpenLetter, createDraft as draftRecord, createFragment, createQuestion, createReply } from '../domain/model.js';
import {
  normalizeTags, validateDate, validateExcerpt, validateLetterBody, validateNote,
  validateOpeningDate, validateQuestion, validateReplyBody, validateTags,
} from '../domain/validation.js';
import { DataError, openDatabase, requestResult, runTransaction, STORE_KEYS } from './db.js';

export function assertRevision(record, expectedRevision) {
  if (!Number.isInteger(expectedRevision) || record?.revision !== expectedRevision) {
    throw new DataError('conflict');
  }
  return record;
}

export function reviseRecord(record, changes, date = new Date()) {
  return {
    ...record,
    ...changes,
    createdAt: record.createdAt,
    updatedAt: utcTimestamp(date),
    revision: record.revision + 1,
  };
}

function requireValid(field, message) {
  if (message) {
    const error = new DataError('validation', { message });
    error.field = field;
    throw error;
  }
}

async function readDraft(access, id, expectedRevision) {
  const draft = assertRevision(await access.get('letters', id), expectedRevision);
  if (draft.status !== 'draft') throw new DataError('conflict');
  return draft;
}

async function readReplyDraft(access, letterId, expectedRevision) {
  const reply = await access.get('replies', letterId);
  if (expectedRevision === null && !reply) return null;
  const current = assertRevision(reply, expectedRevision);
  if (current.savedAt) throw new DataError('conflict');
  return current;
}

async function readDraftQuestion(access, id, required = false) {
  if (id == null) {
    requireValid('questionId', required && '問いを選んでください。');
    return null;
  }
  const question = await access.get('questions', id);
  requireValid('questionId', !question && '問いが見つかりません。選び直してください。');
  return question;
}

async function readDraftFragments(access, ids) {
  const fragments = await Promise.all(ids.map(id => access.get('fragments', id)));
  requireValid('fragmentIds', fragments.some(fragment => !fragment)
    && '見つからないかけらがあります。添付から外してください。');
  return fragments;
}

async function resolveQuestionSource(access, source) {
  if (typeof source.letterId !== 'string' || !source.letterId) return null;
  const letter = await access.get('letters', source.letterId);
  if (!['opened', 'replied'].includes(letter?.status)) return null;
  if (source.part === 'letter') return { letter, body: letter.body };
  if (source.part !== 'reply' || letter.status !== 'replied') return null;
  const reply = await access.get('replies', source.letterId);
  return reply?.savedAt ? { letter, body: reply.body } : null;
}

async function fragmentDrafts(access, id) {
  const letters = await access.list('letters');
  return letters.filter(letter => letter.status === 'draft' && letter.fragmentIds.includes(id));
}

export function createStore(db) {
  const transaction = (names, mode, operation) => runTransaction(db, names, mode, idb => {
    const objectStore = name => idb.objectStore(name);
    return operation({
      get: (name, key) => requestResult(objectStore(name).get(key)),
      list: name => requestResult(objectStore(name).getAll()),
      count: name => requestResult(objectStore(name).count()),
      add: (name, record) => requestResult(objectStore(name).add(record)),
      put: (name, record) => requestResult(objectStore(name).put(record)),
      remove: (name, key) => requestResult(objectStore(name).delete(key)),
    });
  });
  const list = name => transaction(name, 'readonly', access => access.list(name));
  const get = (name, key) => transaction(name, 'readonly', access => access.get(name, key));

  async function saveQuestion(input, expectedRevision) {
    const { id, text, tags = [], source = null } = input;
    requireValid('text', validateQuestion(text));
    requireValid('tags', validateTags(tags));
    const values = { text, tags: normalizeTags(tags) };
    if (expectedRevision !== undefined) {
      return transaction('questions', 'readwrite', async access => {
        const current = assertRevision(await access.get('questions', id), expectedRevision);
        const updated = reviseRecord(current, values);
        await access.put('questions', updated);
        return updated;
      });
    }

    const names = source ? ['questions', 'letters', 'replies'] : 'questions';
    return transaction(names, 'readwrite', async access => {
      let citation = null;
      if (source) {
        const { letterId, part, excerpt } = source;
        requireValid('source', validateExcerpt(excerpt ?? ''));
        const original = await resolveQuestionSource(access, source);
        requireValid('source', typeof original?.body !== 'string'
          ? '引用元を確認できません。開封済みの手紙か確定済みの返事を指定してください。'
          : !original.body.includes(excerpt) && '指定した一節が引用元に見つかりません。');
        citation = { letterId, part, excerpt };
      }
      const question = createQuestion({ ...values, source: citation });
      await access.add('questions', question);
      return question;
    });
  }

  async function saveFragment(input, expectedRevision) {
    const { id, recordedDate, note = '', tags = [], image = null } = input;
    requireValid('recordedDate', validateDate(recordedDate, { label: '記録日', required: true }));
    requireValid('note', validateNote(note));
    requireValid('note', !note.trim() && !image && 'メモを入力するか写真を選んでください。');
    requireValid('tags', validateTags(tags));
    const values = { recordedDate, note, tags: normalizeTags(tags), image };
    return transaction('fragments', 'readwrite', async access => {
      if (expectedRevision === undefined) {
        const fragment = createFragment(values);
        await access.add('fragments', fragment);
        return fragment;
      }
      const current = assertRevision(await access.get('fragments', id), expectedRevision);
      const updated = reviseRecord(current, values);
      await access.put('fragments', updated);
      return updated;
    });
  }

  async function deleteFragment(id, expectedRevision, confirmedDrafts) {
    return transaction(['fragments', 'letters'], 'readwrite', async access => {
      assertRevision(await access.get('fragments', id), expectedRevision);
      const drafts = await fragmentDrafts(access, id);
      const confirmed = new Map(confirmedDrafts.map(({ id, revision }) => [id, revision]));
      if (drafts.length !== confirmed.size || drafts.some(draft => confirmed.get(draft.id) !== draft.revision)) {
        throw new DataError('references-changed');
      }
      const date = new Date();
      for (const draft of drafts) {
        const fragmentIds = draft.fragmentIds.filter(fragmentId => fragmentId !== id);
        await access.put('letters', reviseRecord(draft, { fragmentIds }, date));
      }
      await access.remove('fragments', id);
    });
  }

  async function createDraft({ questionId = null } = {}) {
    return transaction(['letters', 'questions'], 'readwrite', async access => {
      const question = await readDraftQuestion(access, questionId);
      const draft = { ...draftRecord(), questionId, body: question?.text ?? '' };
      await access.add('letters', draft);
      return draft;
    });
  }

  async function saveDraft(id, patch, expectedRevision) {
    return transaction(['letters', 'questions', 'fragments'], 'readwrite', async access => {
      const current = await readDraft(access, id, expectedRevision);
      const questionId = Object.hasOwn(patch, 'questionId') ? patch.questionId : current.questionId;
      const body = Object.hasOwn(patch, 'body') ? patch.body : current.body;
      const openingDate = Object.hasOwn(patch, 'openingDate') ? patch.openingDate : current.openingDate;
      const fragmentIds = [...new Set(patch.fragmentIds ?? current.fragmentIds)];
      requireValid('body', validateLetterBody(body));
      requireValid('openingDate', validateOpeningDate(openingDate));
      if (Object.hasOwn(patch, 'questionId')) await readDraftQuestion(access, questionId);
      if (Object.hasOwn(patch, 'fragmentIds')) await readDraftFragments(access, fragmentIds);
      const updated = reviseRecord(current, { questionId, body, openingDate: openingDate || null, fragmentIds });
      await access.put('letters', updated);
      return updated;
    });
  }

  async function deleteDraft(id, expectedRevision) {
    return transaction('letters', 'readwrite', async access => {
      await readDraft(access, id, expectedRevision);
      await access.remove('letters', id);
    });
  }

  async function sealDraft(id, expectedRevision) {
    return transaction(['letters', 'questions', 'fragments'], 'readwrite', async access => {
      const current = await readDraft(access, id, expectedRevision);
      requireValid('body', validateLetterBody(current.body, { required: true }));
      const question = await readDraftQuestion(access, current.questionId, true);
      const fragments = await readDraftFragments(access, current.fragmentIds);
      const now = new Date();
      const sealedDate = localDate(now);
      requireValid('openingDate', validateOpeningDate(current.openingDate, { sealing: true, today: sealedDate }));
      const sealed = reviseRecord(current, {
        status: 'sealed', sealedAt: utcTimestamp(now), sealedDate,
        questionSnapshot: { questionId: question.id, text: question.text, source: question.source },
        fragmentSnapshots: fragments.map(({ id: fragmentId, recordedDate, note, tags, image }) =>
          ({ fragmentId, recordedDate, note, tags, image })),
      }, now);
      await access.put('letters', sealed);
      return sealed;
    });
  }

  async function openLetter(id, expectedRevision) {
    return transaction('letters', 'readwrite', async access => {
      const current = assertRevision(await access.get('letters', id), expectedRevision);
      if (current.status !== 'sealed') throw new DataError('conflict');
      const now = new Date();
      const openedDate = localDate(now);
      requireValid('openingDate', !isCalendarDate(current.openingDate) && '開封日を確認できません。');
      requireValid('openingDate', !canOpenLetter(current, openedDate) && '開封日を迎えると開封できます。');
      const opened = reviseRecord(current, { status: 'opened', openedAt: utcTimestamp(now), openedDate }, now);
      await access.put('letters', opened);
      return opened;
    });
  }

  async function saveReplyDraft(letterId, body, expectedReplyRevision) {
    requireValid('body', validateReplyBody(body));
    return transaction(['letters', 'replies'], 'readwrite', async access => {
      const letter = await access.get('letters', letterId);
      if (letter?.status !== 'opened') throw new DataError('conflict');
      const current = await readReplyDraft(access, letterId, expectedReplyRevision);
      const reply = current ? reviseRecord(current, { body }) : { ...createReply(letterId), body };
      if (current) await access.put('replies', reply);
      else await access.add('replies', reply);
      return reply;
    });
  }

  async function finalizeReply(letterId, body, expectedLetterRevision, expectedReplyRevision) {
    requireValid('body', validateReplyBody(body, { required: true }));
    return transaction(['letters', 'replies'], 'readwrite', async access => {
      const letter = assertRevision(await access.get('letters', letterId), expectedLetterRevision);
      if (letter.status !== 'opened') throw new DataError('conflict');
      const current = await readReplyDraft(access, letterId, expectedReplyRevision);
      const now = new Date();
      const savedAt = utcTimestamp(now);
      const values = { body, savedAt, savedDate: localDate(now) };
      const reply = current ? reviseRecord(current, values, now) : { ...createReply(letterId, now), ...values };
      const replied = reviseRecord(letter, { status: 'replied', repliedAt: savedAt }, now);
      if (current) await access.put('replies', reply);
      else await access.add('replies', reply);
      await access.put('letters', replied);
      return replied;
    });
  }

  return {
    close: () => db.close(),
    transaction,
    listQuestions: () => list('questions'),
    listFragments: () => list('fragments'),
    listLetters: () => list('letters'),
    getQuestion: id => get('questions', id),
    getFragment: id => get('fragments', id),
    getLetter: id => get('letters', id),
    getReply: letterId => get('replies', letterId),
    getQuestionSource: async source => transaction(['letters', 'replies'], 'readonly', async access =>
      (await resolveQuestionSource(access, source))?.letter ?? null),
    listFragmentDrafts: id => transaction('letters', 'readonly', access => fragmentDrafts(access, id)),
    saveQuestion,
    saveFragment,
    deleteFragment,
    createDraft,
    saveDraft,
    deleteDraft,
    sealDraft,
    openLetter,
    saveReplyDraft,
    finalizeReply,
  };
}

export async function openStore() {
  const store = createStore(await openDatabase());
  try {
    const names = Object.keys(STORE_KEYS);
    await store.transaction(names, 'readonly', access => Promise.all(names.map(access.count)));
    return store;
  } catch (error) {
    store.close();
    throw error;
  }
}
