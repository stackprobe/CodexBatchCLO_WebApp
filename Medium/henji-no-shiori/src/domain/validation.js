import { isCalendarDate, localDate } from './dates.js';

function characterCount(value) {
  return Array.from(value).length;
}

function validateText(value, label, max, required) {
  if (required && !value.trim()) return `${label}を入力してください。`;
  if (characterCount(value) > max) return `${label}は${max.toLocaleString('ja-JP')}文字以内で入力してください。`;
  return '';
}

export const validateQuestion = value => validateText(value, '問い', 300, true);
export const validateExcerpt = value => validateText(value, '引用', 300, true);
export const validateNote = value => validateText(value, 'メモ', 1000, false);
export const validateLetterBody = (value, { required = false } = {}) =>
  validateText(value, '手紙の本文', 20000, required);
export const validateReplyBody = (value, { required = false } = {}) =>
  validateText(value, '返事の本文', 20000, required);

export function normalizeTags(values) {
  return Array.from(new Set(values.map(value => value.trim()).filter(Boolean)));
}

export function validateTags(values) {
  const tags = normalizeTags(values);
  if (tags.length > 10) return 'タグは10件まで入力できます。';
  if (tags.some(tag => characterCount(tag) > 20)) return 'タグは1件20文字以内で入力してください。';
  return '';
}

export function validateDate(value, { label = '日付', required = false, min = null } = {}) {
  if (value == null || value === '') return required ? `${label}を入力してください。` : '';
  if (!isCalendarDate(value)) return `${label}に実在する年月日を入力してください。`;
  if (min && value < min) return `${label}は今日以降の日付を入力してください。`;
  return '';
}

export function validateOpeningDate(value, { sealing = false, today = localDate() } = {}) {
  return validateDate(value, { label: '開封日', required: sealing, min: sealing ? today : null });
}
