export function element(tag, { className, text } = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function plainText(value) {
  return element('p', { className: 'plain-text', text: value });
}

let fieldErrorNumber = 0;

// Entries follow the order of the inputs in the form.
export function showFieldErrors(entries, { focus = true } = {}) {
  let firstInvalid;
  for (const { input, errorNode, message } of entries) {
    if (!errorNode.id) errorNode.id = `field-error-${++fieldErrorNumber}`;
    errorNode.classList.add('field-error');
    errorNode.textContent = message || '';
    errorNode.hidden = !message;
    const descriptions = (input.getAttribute('aria-describedby') || '').split(/\s+/)
      .filter(id => id && id !== errorNode.id);
    if (message) {
      descriptions.push(errorNode.id);
      input.setAttribute('aria-invalid', 'true');
      firstInvalid ??= input;
    } else {
      input.removeAttribute('aria-invalid');
    }
    if (descriptions.length) input.setAttribute('aria-describedby', descriptions.join(' '));
    else input.removeAttribute('aria-describedby');
  }
  if (focus) firstInvalid?.focus();
  return !firstInvalid;
}
