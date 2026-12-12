export const SAVE_LABELS = Object.freeze({
  saving: '保存中',
  saved: '保存済み',
  error: '保存できませんでした',
});

export function createAutosave({ save, onStatus = () => {}, delay = 500 }) {
  let pending = null;
  let writing = null;
  let timer;
  let disposed = false;

  function notify(status, error) {
    if (!disposed) onStatus(status, { label: SAVE_LABELS[status], error });
  }

  function writeNext() {
    if (writing) return writing;
    const batch = pending;
    writing = Promise.resolve().then(async () => {
      notify('saving');
      try {
        await save(batch.value);
      } catch (error) {
        notify('error', error);
        throw error;
      }
      if (pending === batch) {
        pending = null;
        notify('saved');
      }
    }).finally(() => {
      writing = null;
    });
    return writing;
  }

  async function flush() {
    clearTimeout(timer);
    while (pending && !disposed) {
      await writeNext();
    }
  }

  return {
    schedule(value) {
      if (disposed) return;
      clearTimeout(timer);
      const batch = { value };
      pending = batch;
      timer = setTimeout(async () => {
        try {
          await writing;
          if (!disposed && pending === batch) await writeNext();
        } catch {
          // Failed input stays pending for retry.
        }
      }, delay);
    },
    saveNow(value) {
      if (!disposed) pending = { value };
      return flush();
    },
    flush,
    retry: flush,
    hasPendingChanges: () => pending !== null,
    dispose() {
      disposed = true;
      clearTimeout(timer);
      pending = null;
    },
  };
}
