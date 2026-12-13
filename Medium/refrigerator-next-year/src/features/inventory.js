import { createId, runWrite } from '../db.js';
import { validateIngredient } from '../domain/validation.js';

export class InventoryError extends Error {
  constructor(message, errors = {}) {
    super(message);
    this.errors = errors;
  }
}

// 在庫側は進行会の取得と参照確認を同じトランザクションで行う。
export function createInventory({ getReferencedIngredientIds = () => [] } = {}) {
  async function isReferenced(changes, state, id) {
    if (!state.activeSessionId) return false;
    const session = await changes.get('sessions', state.activeSessionId);
    return session ? new Set(getReferencedIngredientIds(session)).has(id) : false;
  }

  return {
    async saveIngredient(id, input, expectedRevision) {
      const { value, errors } = validateIngredient(input);
      if (errors) throw new InventoryError('入力内容を確認してください。', errors);

      return runWrite(['ingredients', 'sessions'], expectedRevision, async (changes, state) => {
        const existing = id ? await changes.get('ingredients', id) : null;
        if (id && !existing) throw new InventoryError('この食材は見つかりません。冷蔵庫の一覧を開き直してください。');
        if (existing && existing.unit !== value.unit && await isReferenced(changes, state, id)) {
          const message = '会で使っている食材です。会を完了または取り消すと、単位を変更できます。';
          throw new InventoryError(message, { unit: message });
        }

        const now = new Date().toISOString();
        const ingredient = {
          ...value,
          id: id || createId(),
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        if (existing) await changes.put('ingredients', ingredient);
        else await changes.add('ingredients', ingredient);
        return ingredient;
      });
    },

    async deleteIngredient(id, expectedRevision) {
      return runWrite(['ingredients', 'sessions'], expectedRevision, async (changes, state) => {
        if (!await changes.get('ingredients', id)) {
          throw new InventoryError('この食材は見つかりません。冷蔵庫の一覧を開き直してください。');
        }
        if (await isReferenced(changes, state, id)) {
          throw new InventoryError('会で使っている食材です。会を完了または取り消すと、削除できます。');
        }
        await changes.delete('ingredients', id);
        return id;
      });
    },
  };
}
