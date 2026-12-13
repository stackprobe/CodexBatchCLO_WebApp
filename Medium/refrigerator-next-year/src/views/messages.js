function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, style) {
  const control = element('button', label, 'button ' + style);
  control.type = 'button';
  return control;
}

function openingDate(openOn) {
  const date = element('time', openOn);
  date.dateTime = openOn;
  const line = element('p', '開封日 ／ ');
  line.append(date);
  return line;
}

function appendContents(panel, message) {
  panel.append(element('p', message.body, 'meal-note'));
  if (message.note?.trim()) {
    panel.append(element('h3', '次の夕食へのひとこと'), element('p', message.note, 'meal-note'));
  }
}

export function renderMessage(panel, { message, getPreview, onSeal, onError }) {
  const heading = element('h2', '伝言');
  heading.tabIndex = -1;
  panel.replaceChildren(heading);
  if (message) {
    panel.append(element('p', message.openedAt ? '読める' : '封印中', 'message-state'), openingDate(message.openOn));
    if (message.openedAt) {
      appendContents(panel, message);
      if (message.note?.trim()) panel.append(element('p', 'このメモは次の夕食の会で手札にできます。'));
    }
    return heading;
  }

  const description = element('p', 'この食後の記録から、来年に届く伝言を作れます。');
  const previewButton = button('伝言をプレビュー', 'secondary');
  panel.append(description, previewButton);
  previewButton.addEventListener('click', () => {
    const preview = getPreview();
    const title = element('h3', '封をする前のプレビュー');
    title.tabIndex = -1;
    const seal = button('封をする', 'primary');
    const back = button('プレビューを閉じる', 'secondary');
    const actions = element('div', '', 'form-actions');
    const errorNotice = element('p', '', 'notice error');
    errorNotice.hidden = true;
    errorNotice.tabIndex = -1;
    errorNotice.setAttribute('role', 'alert');
    actions.append(seal, back);
    panel.replaceChildren(heading, title, openingDate(preview.openOn));
    appendContents(panel, preview);
    panel.append(errorNotice, actions);
    title.focus();
    back.addEventListener('click', () => {
      panel.replaceChildren(heading, description, previewButton);
      previewButton.focus();
    });
    seal.addEventListener('click', async () => {
      seal.disabled = back.disabled = true;
      errorNotice.hidden = true;
      try {
        const saved = await onSeal();
        if (seal.isConnected) renderMessage(panel, { message: saved }).focus();
      } catch (error) {
        if (!seal.isConnected) return;
        errorNotice.textContent = onError(error);
        errorNotice.hidden = false;
        errorNotice.focus();
      } finally {
        seal.disabled = back.disabled = false;
      }
    });
  });
  return heading;
}

export function renderHomeMessages(panel, messages, records, recordRoute) {
  const openedRecordIds = new Set(messages.filter(message => message.openedAt).map(message => message.mealRecordId));
  const links = records.filter(record => openedRecordIds.has(record.id));
  if (!links.length) {
    panel.replaceChildren(element('p', '封をした伝言は、開封日になるとここで確認できます。'));
    return;
  }
  const list = element('ul', '', 'message-links');
  const focusedHref = panel.contains(document.activeElement) ? document.activeElement.hash : undefined;
  let focusTarget;
  for (const record of links.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))) {
    const item = element('li');
    const link = element('a', record.actualDishName + 'の伝言（' + record.recordedLocalDate + 'の記録）');
    link.href = recordRoute(record.sessionId);
    if (link.hash === focusedHref) focusTarget = link;
    item.append(link);
    list.append(item);
  }
  panel.replaceChildren(element('p', '読める伝言が' + links.length + '通あります。'), list);
  focusTarget?.focus();
}
