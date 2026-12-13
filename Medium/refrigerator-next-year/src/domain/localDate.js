export function toLocalDate(date) {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}

export function nextYearLocalDate(localDate) {
  const year = Number(localDate.slice(0, 4)) + 1;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDay = localDate.slice(5);
  return String(year).padStart(4, '0') + '-' + (monthDay === '02-29' && !leapYear ? '02-28' : monthDay);
}
