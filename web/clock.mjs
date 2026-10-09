const segments = ['abcedf', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgecd', 'abc', 'abcdefg', 'abcdfg'];
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// SVG-free, seven-segment clock with one accessible time label, not 42 spoken
// decorative elements. English local date stays separate from the digital clock.
export function clockMarkup(value) {
  if (!/^\d{2}:\d{2}:\d{2}$/.test(value)) throw new Error('Clock needs HH:MM:SS.');
  return [...value].map(digit => digit === ':' ? '<span class="clock-colon" aria-hidden="true"></span>' : `<span class="clock-digit" aria-hidden="true">${[...'abcdefg'].map(segment => `<i class="segment segment-${segment}${segments[Number(digit)].includes(segment) ? ' on' : ''}"></i>`).join('')}</span>`).join('');
}

export function clockValues(date = new Date()) {
  if (!Number.isFinite(date.getTime())) throw new RangeError('Clock needs a valid local date.');
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(value => String(value).padStart(2, '0')).join(':');
  const day = date.getDate(), teens = day % 100;
  const suffix = teens >= 11 && teens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[day % 10] ?? 'th');
  return { time, date: `${weekdays[date.getDay()]}, ${months[date.getMonth()]} ${day}${suffix}, ${date.getFullYear()}` };
}
