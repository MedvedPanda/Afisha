const dayFormat = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit'});
const fullDate = new Intl.DateTimeFormat('ru', {timeZone:'UTC', day:'numeric', month:'long'});
export const today = () => dayFormat.format(new Date());
export const utc = iso => new Date(iso + 'T12:00:00Z');
export const key = date => date.toISOString().slice(0, 10);
export const shift = (iso, days) => key(new Date(utc(iso).getTime() + days * 86400000));
export const weekday = iso => (utc(iso).getUTCDay() + 6) % 7;
export function dateLabel(start, end) {
  const year = today().slice(0,4);
  const crossesYear = start.slice(0,4) !== end.slice(0,4);
  function label(iso) {
    const date = fullDate.format(utc(iso));
    return crossesYear || iso.slice(0,4) !== year ? date + ' ' + iso.slice(0,4) : date;
  }
  if (start === end) return label(start);
  const first = start.slice(0,7) === end.slice(0,7) ? Number(start.slice(-2)) : label(start);
  return 'с ' + first + ' по ' + label(end);
}
export function nextDay(event, start, end = '9999-12-31') {
  for (const [first, last] of event.spans) {
    const low = [first || event.published, start].sort().at(-1);
    const high = [last, end].sort()[0];
    for (let day = low, i = 0; i < 7 && day <= high; i++, day = shift(day, 1)) {
      if (event.weekdays.includes(weekday(day))) return day;
    }
  }
  return null;
}
