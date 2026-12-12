(() => {
  "use strict";

  function formatClock(minutes) {
    const day = Math.floor(minutes / 1440);
    const clock = minutes % 1440;
    const hours = String(Math.floor(clock / 60)).padStart(2, "0");
    const mins = String(clock % 60).padStart(2, "0");
    const suffix = day === 0 ? "" : day === 1 ? "（翌日）" : `（${day}日後）`;
    return `${hours}:${mins}${suffix}`;
  }

  function calculateSchedule(plan) {
    const cardsById = new Map(plan.cards.map((card, index) => [card.id, { card, index }]));
    const [hours, minutes] = plan.startTime.split(":").map(Number);
    const start = hours * 60 + minutes;
    let totalMinutes = 0;
    let warningCount = 0;
    const rows = plan.cards.map((card, index) => {
      const startLabel = formatClock(start + totalMinutes);
      totalMinutes += card.plannedMinutes;
      const remainingMinutes = plan.slotMinutes - totalMinutes;
      const overflowMinutes = Math.max(0, -remainingMinutes);
      const latePrerequisites = card.prerequisiteIds.map((id) => cardsById.get(id))
        .filter((entry) => entry && entry.index > index).map((entry) => entry.card);
      warningCount += Number(overflowMinutes > 0) + latePrerequisites.length;
      return {
        cardId: card.id,
        startLabel,
        endLabel: formatClock(start + totalMinutes),
        remainingMinutes,
        overflowMinutes,
        latePrerequisites,
      };
    });
    return {
      rows,
      totalMinutes,
      remainingMinutes: plan.slotMinutes - totalMinutes,
      warningCount,
      canAdopt: rows.length > 0 && warningCount === 0,
    };
  }

  function snapshotCard(card, assigneeName) {
    const { id, title, type, plannedMinutes, assigneeId, notes, preparationText, prerequisiteIds } = card;
    return {
      id, title, type, plannedMinutes, assigneeId, notes, preparationText,
      prerequisiteIds: [...prerequisiteIds],
      assigneeName,
    };
  }

  function createSnapshot(project) {
    const names = new Map(project.people.map((person) => [person.id, person.name]));
    return {
      projectId: project.id,
      title: project.title,
      startTime: project.startTime,
      slotMinutes: project.slotMinutes,
      cards: project.cards.map((card) => snapshotCard(card, names.get(card.assigneeId) ?? null)),
    };
  }

  function hasDraftChanges(project, snapshot) {
    const draft = createSnapshot(project);
    if (draft.projectId !== snapshot.projectId || draft.title !== snapshot.title ||
        draft.startTime !== snapshot.startTime || draft.slotMinutes !== snapshot.slotMinutes ||
        draft.cards.length !== snapshot.cards.length) return true;
    return draft.cards.some((card, index) => {
      const saved = snapshotCard(snapshot.cards[index], snapshot.cards[index].assigneeName);
      card.prerequisiteIds.sort();
      saved.prerequisiteIds.sort();
      return JSON.stringify(card) !== JSON.stringify(saved);
    });
  }

  window.Dandori.schedule = Object.freeze({ calculateSchedule, createSnapshot, hasDraftChanges });
})();
