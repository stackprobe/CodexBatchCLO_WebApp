import { ALL, freezeData, isUnique } from './model.js';

export function createSession({ router, catalog }) {
  const state = {
    catalog: { environmentId: ALL },
    comparison: { clipIds: [null, null], origin: null, draft: null },
    practice: { regular: { difficulty: 'single', lastPromptId: null, question: null }, retries: new Map() },
    observations: { statusFilter: ALL, draft: null, comparisonReturn: null },
    playback: { status: 'stopped', target: null, positionSec: 0, loopRange: null },
  };

  async function openComparison({ clipIds, origin = null, replaceSlot } = {}) {
    if (!Array.isArray(clipIds) || ![1, 2].includes(clipIds.length) ||
        !isUnique(clipIds) || !clipIds.every(id => catalog.getClip(id))) {
      return { ok: false, code: 'invalid', message: '聞き比べる音声例を選んでください。' };
    }

    const selection = state.comparison.clipIds.slice();
    if (clipIds.length === 2) {
      selection.splice(0, 2, ...clipIds);
    } else if (!selection.includes(clipIds[0])) {
      const vacant = selection.indexOf(null);
      if (vacant === -1 && replaceSlot !== 0 && replaceSlot !== 1) {
        return { ok: false, code: 'slot-required', clipIds: selection };
      }
      selection[vacant === -1 ? replaceSlot : vacant] = clipIds[0];
    }

    const changed = selection.some((id, index) => id !== state.comparison.clipIds[index]);
    const nextOrigin = origin && freezeData(structuredClone({
      ...origin,
      ...(origin.route?.screen === 'observations' && {
        candidateClipIds: origin.candidateClipIds ?? selection.filter(Boolean),
      }),
    }));
    const accepted = await router.navigate({ screen: 'compare' }, {
      beforeRender() {
        state.comparison.clipIds = selection;
        state.comparison.origin = nextOrigin;
        if (changed) state.comparison.draft = null;
      },
    });
    return accepted ? { ok: true } : { ok: false, code: 'cancelled' };
  }

  async function selectComparisonClip(slot, clipId) {
    if (router.getCurrent().route.screen !== 'compare' || ![0, 1].includes(slot) ||
        (clipId !== null && !catalog.getClip(clipId))) return false;
    if (state.comparison.clipIds[slot] === clipId) return true;
    return router.navigate({ screen: 'compare' }, {
      beforeRender() {
        state.comparison.clipIds[slot] = clipId;
        state.comparison.draft = null;
      },
    });
  }

  async function returnFromComparison() {
    const { origin } = state.comparison;
    if (!origin || router.getCurrent().route.screen !== 'compare') return false;
    return router.navigate(origin.route, {
      beforeRender() {
        if (origin.route.screen === 'observations') {
          state.observations.comparisonReturn = {
            observationId: origin.route.observationId ?? null,
            candidateClipIds: [...origin.candidateClipIds],
          };
        }
        state.comparison.origin = null;
      },
    });
  }

  function resetPlayback() {
    Object.assign(state.playback, { status: 'stopped', target: null, positionSec: 0, loopRange: null });
  }

  return { state, openComparison, selectComparisonClip, returnFromComparison, resetPlayback };
}
