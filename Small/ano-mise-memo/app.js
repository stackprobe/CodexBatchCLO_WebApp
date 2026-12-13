"use strict";

const byId = (id) => document.getElementById(id);
const views = { list: byId("list-view"), new: byId("new-view"), detail: byId("detail-view") };
const search = byId("search");
const startDate = byId("start-date");
const endDate = byId("end-date");
const sort = byId("sort");
const form = byId("record-form");
const memo = byId("memo");
const saveButton = byId("save");
const locationButton = byId("get-location");
const preview = byId("preview");
const detailPhoto = byId("detail-photo");
const list = byId("record-list");
const dateFormat = new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "long", day: "numeric" });
const dateTimeFormat = new Intl.DateTimeFormat("ja-JP", { dateStyle: "long", timeStyle: "short" });
const distanceFormat = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 1 });

let database;
let loaded = false;
let records = [];
let currentView = "list";
let listScroll = 0;
let listFocus;
let activeSort = "newest";
let sortOrigin;
let sortRequest = 0;
let recordDraft;
let previewUrl;
let detailUrl;
let cardUrls = [];
let detailRecord;
let saving = false;

function showMessage(id, text = "", isError = false) {
  const element = byId(id);
  element.textContent = text;
  element.classList.toggle("error", isError);
  element.hidden = !text;
}

function openDatabase() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      const request = indexedDB.open("ano-mise-memo", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("records", { keyPath: "id", autoIncrement: true });
      };
      request.onsuccess = () => {
        const connection = request.result;
        connection.onversionchange = () => {
          connection.close();
          database = undefined;
        };
        connection.onclose = () => { database = undefined; };
        resolve(connection);
      };
      request.onerror = () => reject(request.error);
    }).catch((error) => {
      database = undefined;
      throw error;
    });
  }
  return database;
}

async function useRecords(mode, operation) {
  const connection = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = connection.transaction("records", mode);
    const request = operation(transaction.objectStore("records"));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error || new Error("Transaction aborted"));
  });
}

async function loadRecords() {
  records = await useRecords("readonly", (store) => store.getAll());
  loaded = true;
  showMessage("storage-error");
}

function localDate(timestamp) {
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${month}-${day}`;
}

function straightDistance(first, second) {
  const radians = Math.PI / 180;
  const latitude = (second.latitude - first.latitude) * radians;
  const longitude = (second.longitude - first.longitude) * radians;
  const a = Math.sin(latitude / 2) ** 2 + Math.cos(first.latitude * radians) *
    Math.cos(second.latitude * radians) * Math.sin(longitude / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, a))));
}

function displayDistance(meters) {
  return Math.round(meters) < 1000 ? `${Math.round(meters)} m` : `${distanceFormat.format(meters / 1000)} km`;
}

function coordinateLabel({ latitude, longitude }) {
  return `緯度 ${latitude} ／ 経度 ${longitude}`;
}

function setImage(image, url) {
  if (url) image.src = url;
  else image.removeAttribute("src");
  image.hidden = !url;
}

function makeCard({ record, distance }) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "record";
  if (record.photo) {
    const image = document.createElement("img");
    const url = URL.createObjectURL(record.photo);
    cardUrls.push(url);
    image.src = url;
    image.alt = "記録した写真";
    image.loading = "lazy";
    card.append(image);
  }
  const body = document.createElement("span");
  body.className = "record-body";
  if (record.memo) {
    const note = document.createElement("span");
    note.className = "record-note";
    note.textContent = record.memo;
    body.append(note);
  }
  const meta = document.createElement("span");
  meta.className = "record-meta";
  const time = document.createElement("time");
  time.dateTime = localDate(record.createdAt);
  time.textContent = dateFormat.format(record.createdAt);
  meta.append(time);
  if (Number.isFinite(distance)) {
    const badge = document.createElement("span");
    badge.className = "distance";
    badge.textContent = displayDistance(distance);
    meta.append(badge);
  }
  body.append(meta);
  card.append(body);
  card.addEventListener("click", () => openDetail(record));
  return card;
}

function renderList() {
  const query = search.value.trim().toLowerCase();
  const start = startDate.value;
  const end = endDate.value;
  const invalid = Boolean(start && end && start > end);
  const filtering = Boolean(query || start || end);
  byId("clear-filters").hidden = !filtering;
  for (const input of [startDate, endDate]) {
    if (invalid) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }
  showMessage("date-error", invalid ? "開始日が終了日より後になっています。日付を確認してください。" : "", true);

  const visible = records.filter((record) => {
    const day = localDate(record.createdAt);
    return !invalid && record.memo.toLowerCase().includes(query) &&
      (!start || day >= start) && (!end || day <= end);
  }).map((record) => ({
    record,
    distance: activeSort === "nearby" && record.location ? straightDistance(sortOrigin, record.location) : Infinity
  }));
  visible.sort((first, second) => (first.distance - second.distance) ||
    (second.record.createdAt - first.record.createdAt) || (second.record.id - first.record.id));

  for (const url of cardUrls) URL.revokeObjectURL(url);
  cardUrls = [];
  const cards = document.createDocumentFragment();
  for (const item of visible) cards.append(makeCard(item));
  list.replaceChildren(cards);
  byId("count").textContent = loaded ? `${visible.length}件` : "…";
  const empty = byId("empty");
  empty.hidden = !loaded || invalid || visible.length > 0;
  if (!empty.hidden) {
    const noRecords = records.length === 0;
    byId("empty-title").textContent = noRecords ? "まだ記録がありません" : "条件に合う記録がありません";
    byId("empty-text").textContent = noRecords ? "気になるお店を見つけたら、最初の1件を残しましょう。" : "キーワードや記録日の範囲を変えてみてください。";
    byId("empty-action").textContent = noRecords ? "＋ 新規記録" : "絞り込みを解除";
  }
}

function clearFilters() {
  search.value = "";
  startDate.value = "";
  endDate.value = "";
  renderList();
  search.focus();
}

function getCurrentLocation() {
  if (!navigator.geolocation) return Promise.reject(new Error("このブラウザは位置情報の取得に対応していません。"));
  if (!window.isSecureContext || location.protocol === "file:") {
    return Promise.reject(new Error("位置情報を取得するには、HTTPS または localhost で開いてください。"));
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      resolve({ latitude: coords.latitude, longitude: coords.longitude });
    }, (error) => {
      const messages = {
        1: "位置情報の利用が許可されていません。ブラウザの設定を確認してください。",
        2: "現在地を特定できませんでした。端末の位置情報設定を確認して、もう一度お試しください。",
        3: "現在地の取得がタイムアウトしました。もう一度お試しください。"
      };
      reject(new Error(messages[error.code] || "現在地を取得できませんでした。もう一度お試しください。"));
    }, { timeout: 12000, maximumAge: 0 });
  });
}

sort.addEventListener("change", async () => {
  const request = ++sortRequest;
  if (sort.value === "newest") {
    activeSort = "newest";
    sortOrigin = undefined;
    showMessage("sort-feedback");
    renderList();
    return;
  }
  showMessage("sort-feedback", "現在地を取得しています…");
  try {
    const position = await getCurrentLocation();
    if (request !== sortRequest) return;
    sortOrigin = position;
    activeSort = "nearby";
    showMessage("sort-feedback");
    renderList();
  } catch (error) {
    if (request !== sortRequest) return;
    sort.value = activeSort;
    showMessage("sort-feedback", error.message, true);
  }
});

function switchView(view, restoreListPosition = false) {
  if (currentView === "list" && view !== "list") {
    listScroll = window.scrollY;
    listFocus = document.activeElement;
  }
  currentView = view;
  for (const [name, section] of Object.entries(views)) section.hidden = name !== view;
  const restoredFocus = restoreListPosition && listFocus?.isConnected ? listFocus : byId(`${view}-title`);
  restoredFocus.focus({ preventScroll: true });
  window.scrollTo(0, restoreListPosition ? listScroll : 0);
}

function clearPreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  setImage(preview);
  byId("photo-placeholder").hidden = false;
  byId("remove-photo").hidden = true;
}

function updateSaveButton() {
  saveButton.disabled = saving || recordDraft?.photoLoading === true || locationButton.disabled;
}

function openNew() {
  form.reset();
  recordDraft = { photo: null, location: null, photoRequest: 0, photoLoading: false };
  clearPreview();
  for (const id of ["photo-feedback", "form-feedback", "location-feedback", "form-coordinates"]) showMessage(id);
  locationButton.disabled = false;
  updateSaveButton();
  switchView("new");
}

async function selectPhoto(event) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  if (file.type && !file.type.startsWith("image/")) {
    showMessage("photo-feedback", "画像ファイルを選んでください。", true);
    return;
  }
  const draft = recordDraft;
  const request = ++draft.photoRequest;
  draft.photoLoading = true;
  updateSaveButton();
  showMessage("photo-feedback");
  const candidate = URL.createObjectURL(file);
  const image = new Image();
  image.src = candidate;
  try {
    await image.decode();
    if (recordDraft !== draft || request !== draft.photoRequest) return;
    clearPreview();
    draft.photo = file;
    previewUrl = candidate;
    setImage(preview, previewUrl);
    byId("photo-placeholder").hidden = true;
    byId("remove-photo").hidden = false;
  } catch {
    if (recordDraft !== draft || request !== draft.photoRequest) return;
    showMessage("photo-feedback", "この画像を表示できません。別の画像を選んでください。", true);
  } finally {
    if (previewUrl !== candidate) URL.revokeObjectURL(candidate);
    if (recordDraft === draft && request === draft.photoRequest) {
      draft.photoLoading = false;
      updateSaveButton();
    }
  }
}

byId("camera-file").addEventListener("change", selectPhoto);
byId("image-file").addEventListener("change", selectPhoto);
byId("remove-photo").addEventListener("click", () => {
  recordDraft.photo = null;
  recordDraft.photoRequest++;
  recordDraft.photoLoading = false;
  updateSaveButton();
  clearPreview();
  showMessage("photo-feedback");
  byId("image-file").focus();
});

locationButton.addEventListener("click", async () => {
  const draft = recordDraft;
  locationButton.disabled = true;
  updateSaveButton();
  showMessage("location-feedback", "現在地を取得しています…");
  try {
    const position = await getCurrentLocation();
    if (recordDraft !== draft) return;
    draft.location = position;
    showMessage("form-coordinates", coordinateLabel(position));
    showMessage("location-feedback");
  } catch (error) {
    if (recordDraft === draft) showMessage("location-feedback", error.message, true);
  } finally {
    if (recordDraft === draft) {
      locationButton.disabled = false;
      updateSaveButton();
    }
  }
});

const initialLoad = loadRecords().catch(() => {
  showMessage("storage-error", "記録を読み込めませんでした。ページを開き直すか、ブラウザのサイトデータ設定を確認してください。", true);
}).then(renderList);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!recordDraft || saveButton.disabled) return;
  const record = { photo: recordDraft.photo, memo: memo.value.trim(), location: recordDraft.location, createdAt: Date.now() };
  if (!record.photo && !record.memo && !record.location) {
    showMessage("form-feedback", "写真・メモ・現在地のいずれかひとつを追加してください。", true);
    return;
  }
  saving = true;
  updateSaveButton();
  form.inert = true;
  showMessage("form-feedback");
  try {
    await initialLoad;
    if (!loaded) await loadRecords();
    record.id = await useRecords("readwrite", (store) => store.add(record));
  } catch {
    showMessage("form-feedback", "記録を保存できませんでした。ブラウザの空き容量や設定を確認し、もう一度「保存」を押してください。", true);
    return;
  } finally {
    saving = false;
    form.inert = false;
    updateSaveButton();
    if (!byId("form-feedback").hidden) saveButton.focus();
  }
  records.push(record);
  recordDraft = undefined;
  clearPreview();
  search.value = startDate.value = endDate.value = "";
  sortRequest++;
  sort.value = activeSort = "newest";
  sortOrigin = undefined;
  showMessage("sort-feedback");
  renderList();
  switchView("list");
  const newestCard = list.querySelector(".record");
  newestCard?.focus({ preventScroll: true });
  newestCard?.scrollIntoView({ block: "nearest" });
});

function openDetail(record) {
  detailRecord = record;
  detailUrl = record.photo ? URL.createObjectURL(record.photo) : undefined;
  setImage(detailPhoto, detailUrl);
  const time = byId("detail-time");
  time.dateTime = new Date(record.createdAt).toISOString();
  time.textContent = dateTimeFormat.format(record.createdAt);
  byId("detail-note-group").hidden = !record.memo;
  byId("detail-note").textContent = record.memo;
  byId("detail-location-group").hidden = !record.location;
  byId("detail-coordinates").textContent = record.location ? coordinateLabel(record.location) : "";
  showMessage("copy-feedback");
  switchView("detail");
}

byId("copy-coordinates").addEventListener("click", async () => {
  const record = detailRecord;
  const { latitude, longitude } = record.location;
  const text = `${latitude}, ${longitude}`;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    if (detailRecord !== record) return;
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(byId("detail-coordinates"));
    selection.removeAllRanges();
    selection.addRange(range);
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      // Keep the displayed coordinates selected for manual copying.
    }
    if (!copied) {
      showMessage("copy-feedback", "自動でコピーできませんでした。選択した座標を端末の操作でコピーしてください。", true);
      return;
    }
    selection.removeAllRanges();
  }
  if (detailRecord === record) showMessage("copy-feedback", "座標をコピーしました。");
});

for (const filter of [search, startDate, endDate]) filter.addEventListener("input", renderList);
for (const button of document.querySelectorAll(".new-button")) button.addEventListener("click", openNew);
byId("clear-filters").addEventListener("click", clearFilters);
byId("empty-action").addEventListener("click", () => records.length ? clearFilters() : openNew());
for (const button of document.querySelectorAll(".back-button")) {
  button.addEventListener("click", () => {
    if (saving) return;
    recordDraft = undefined;
    detailRecord = undefined;
    clearPreview();
    setImage(detailPhoto);
    if (detailUrl) URL.revokeObjectURL(detailUrl);
    detailUrl = undefined;
    switchView("list", true);
  });
}
