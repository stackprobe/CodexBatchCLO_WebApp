import { routeHash } from '../core/router.js';

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(text, action, className = 'button') {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

export function linkTo(route, className, text) {
  const link = element('a', className, text);
  link.href = routeHash(route);
  return link;
}
