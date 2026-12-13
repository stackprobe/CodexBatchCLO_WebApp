export const units = Object.freeze(['g', 'ml', '個', '本', '袋', '束', '人分']);
export const defaultLocation = '冷蔵庫の奥';
export const maxQuantity100 = 9999999;

const textFields = {
  name: { label: '食材名', maximum: 60 },
  participantName: { label: '参加者名', maximum: 60 },
  location: { label: '置き場所', maximum: 40 },
  actualDishName: { label: '料理名', maximum: 120 },
  note: { label: 'ひとことメモ', maximum: 300, optional: true },
};

export function validateText(field, input) {
  const { label, maximum, optional } = textFields[field];
  const value = typeof input === 'string' ? input.trim() : '';
  if (!value && !optional) return { error: label + 'を入力してください。' };
  if (Array.from(value).length > maximum) {
    return { error: label + 'を' + maximum + '文字以内にしてください。' };
  }
  return { value };
}

export function validateUnit(value) {
  return units.includes(value) ? { value } : { error: '一覧から単位を選んでください。' };
}

export function parseQuantity(input, { minimum100 = 0, maximum100 = maxQuantity100, unit = '' } = {}) {
  const text = typeof input === 'string' ? input.trim() : '';
  if (!text) return { error: '数量を入力してください。' };
  if (!/^(?:[0-9]+(?:\.[0-9]{1,2})?|\.[0-9]{1,2})$/.test(text)) {
    return { error: '数量をゼロ以上、小数第2位までの数字で入力してください。' };
  }
  const [whole, fraction = ''] = text.split('.');
  const value = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (value > maximum100) {
    return { error: '数量を' + formatQuantity(maximum100, unit) + '以下にしてください。' };
  }
  if (value < minimum100) {
    return { error: '数量を' + formatQuantity(minimum100, unit) + '以上にしてください。' };
  }
  return { value };
}

export function formatQuantity(quantity100, unit = '') {
  const whole = Math.floor(quantity100 / 100);
  const fraction = String(quantity100 % 100).padStart(2, '0').replace(/0+$/, '');
  const value = fraction ? whole + '.' + fraction : String(whole);
  return unit ? value + ' ' + unit : value;
}

export function validateIngredient(input) {
  const fields = {
    name: validateText('name', input.name),
    quantity: parseQuantity(input.quantity),
    unit: validateUnit(input.unit),
    location: validateText('location', input.location),
  };
  const errors = Object.fromEntries(Object.entries(fields)
    .filter(([, result]) => result.error)
    .map(([field, result]) => [field, result.error]));
  if (Object.keys(errors).length) return { errors };
  return {
    value: {
      name: fields.name.value,
      quantity100: fields.quantity.value,
      unit: fields.unit.value,
      location: fields.location.value,
    },
  };
}
