import { getBird, getSample } from "../catalog-data.js";
import { listNotes } from "../storage.js";
import { button, element } from "./ui.js";

export function describeSource(ref) {
  const sample = ref?.kind === "sample" && getSample(ref.id);
  if (sample) return `${getBird(sample.birdId).nameJa}・${sample.callType}`;
  return ref?.kind === "observation" ? "観察音声" : "未選択";
}

export function createNotesList(container) {
  let latestRequest = 0;

  async function load(filter) {
    const request = ++latestRequest;
    if (!filter) {
      container.replaceChildren();
      return;
    }
    const status = element("p", "note-status", "メモを読み込み中です。");
    status.setAttribute("role", "status");
    container.replaceChildren(status);
    try {
      const notes = await listNotes(filter);
      if (request !== latestRequest) return;
      if (!notes.length) {
        status.textContent = "保存されたメモはありません。";
        return;
      }
      const list = element("ul", "notes-list");
      for (const note of notes) {
        const row = element("li");
        const date = element("time", "", new Date(note.createdAt).toLocaleString("ja-JP"));
        date.dateTime = note.createdAt;
        row.append(
          element("p", "note-pair", note.sources.map(describeSource).join(" ／ ")),
          date,
          element("p", "note-body", note.body),
        );
        list.append(row);
      }
      container.replaceChildren(list);
    } catch {
      if (request !== latestRequest) return;
      status.textContent = "メモを読み込めませんでした。";
      status.dataset.error = "true";
      const retry = button("メモを再読み込み");
      retry.addEventListener("click", () => load(filter));
      container.append(retry);
    }
  }

  return { load };
}
