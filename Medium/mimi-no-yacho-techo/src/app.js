import { stop } from "./audio.js";
import { createRouter } from "./router.js";
import { openDatabase } from "./storage.js";
import { mount as mountCatalog } from "./views/catalog.js";
import { mount as mountCompare } from "./views/compare.js";
import { mount as mountJournal } from "./views/journal.js";
import { mount as mountQuiz } from "./views/quiz.js";

const main = document.querySelector("#main");
const status = document.querySelector("#storage-status");
const navLinks = document.querySelectorAll(".main-nav a");
const titles = { catalog: "鳴き声図鑑", compare: "聞き比べ", quiz: "耳ならしクイズ", journal: "観察手帖" };
let started = false;

function navigate(hash, context) {
  return router.navigate(hash, context);
}

function mount(container, route, context) {
  if (route.view === "catalog") return mountCatalog(container);
  if (route.view === "compare") return mountCompare(container, context, navigate);
  if (route.view === "quiz") return mountQuiz(container, context, navigate);
  if (route.section === "journal") return mountJournal(container, route, context, navigate);
}

const router = createRouter(document.querySelector("#view"), {
  mount,
  stopAudio: stop,
  onRouteChange(route) {
    for (const link of navLinks) {
      if (link.dataset.section === route.section) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    document.title = `${titles[route.section]} | 耳の野鳥手帖`;
    if (started) main.focus();
    started = true;
  },
});

document.addEventListener("click", (event) => {
  const link = event.target.closest("a");
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey ||
    event.ctrlKey || event.shiftKey || event.altKey) return;
  const href = link.getAttribute("href");
  if (href === "#main") {
    event.preventDefault();
    main.focus();
  } else if (href?.startsWith("#/")) {
    event.preventDefault();
    router.navigate(href);
  }
});

window.addEventListener("pagehide", () => stop());

async function connectStorage() {
  status.hidden = false;
  status.textContent = "保存領域を読み込み中です。";
  try {
    await openDatabase();
    status.hidden = true;
  } catch {
    const message = document.createElement("p");
    message.textContent = "保存領域を開けませんでした。図鑑の試聴と見本音の聞き比べは利用できます。";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "button button-secondary";
    retry.textContent = "保存領域を再読み込み";
    retry.addEventListener("click", connectStorage, { once: true });
    status.replaceChildren(message, retry);
  }
}

connectStorage();
