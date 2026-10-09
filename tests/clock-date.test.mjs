import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { clockValues, clockMarkup } from '../web/clock.mjs';

test('the home clock shows the requested full English local date and unchanged HH:MM:SS', () => {
  assert.deepEqual(clockValues(new Date(2026, 9, 3, 19, 4, 9)), { time: '19:04:09', date: 'Saturday, October 3rd, 2026' });
  assert.deepEqual(clockValues(new Date(2026, 9, 3, 0, 0, 0)), { time: '00:00:00', date: 'Saturday, October 3rd, 2026' });
  assert.throws(() => clockValues(new Date(NaN)), RangeError);
});

test('every calendar-day ordinal is correct, especially 11th/12th/13th and 21st/22nd/23rd/31st', () => {
  const ordinals = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th', '13th', '14th', '15th', '16th', '17th', '18th', '19th', '20th', '21st', '22nd', '23rd', '24th', '25th', '26th', '27th', '28th', '29th', '30th', '31st'];
  for (const [index, ordinal] of ordinals.entries()) {
    const value = clockValues(new Date(2026, 9, index + 1, 12));
    assert.ok(value.date.endsWith('October ' + ordinal + ', 2026'), value.date);
  }
});

test('English weekday and month names are complete rather than abbreviated', () => {
  for (const [index, weekday] of ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].entries()) {
    assert.ok(clockValues(new Date(2026, 9, 3 + index)).date.startsWith(weekday + ', '));
  }
  for (const [index, month] of ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].entries()) {
    assert.ok(clockValues(new Date(2026, index, 1)).date.includes(', ' + month + ' 1st, 2026'));
  }
});

test('leap days and the local year boundary retain their calendar date', () => {
  assert.equal(clockValues(new Date(2024, 1, 29, 12)).date, 'Thursday, February 29th, 2024');
  assert.deepEqual(clockValues(new Date(2026, 11, 31, 23, 59, 59)), { time: '23:59:59', date: 'Thursday, December 31st, 2026' });
  assert.deepEqual(clockValues(new Date(2027, 0, 1)), { time: '00:00:00', date: 'Friday, January 1st, 2027' });
});

test('local dates do not move to the previous or next UTC day in either hemisphere', () => {
  const moduleURL = new URL('../web/clock.mjs', import.meta.url).href;
  for (const fixture of [
    { zone: 'Pacific/Kiritimati', hours: 0, minutes: 5, utc: '2026-10-02', time: '00:05:00' },
    { zone: 'America/Los_Angeles', hours: 23, minutes: 59, utc: '2026-10-04', time: '23:59:00' },
  ]) {
    const code = `import { clockValues } from ${JSON.stringify(moduleURL)}; const date = new Date(2026, 9, 3, ${fixture.hours}, ${fixture.minutes}); console.log(JSON.stringify({ value: clockValues(date), utc: date.toISOString().slice(0, 10) }));`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, TZ: fixture.zone }, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stderr || String(result.error));
    const observed = JSON.parse(result.stdout.trim());
    assert.equal(observed.utc, fixture.utc, 'Fixture must actually straddle a UTC date boundary.');
    assert.deepEqual(observed.value, { time: fixture.time, date: 'Saturday, October 3rd, 2026' });
  }
});

test('the full date does not change digital clock markup or its accessible decoration', () => {
  const { time } = clockValues(new Date(2026, 9, 3, 7, 8, 9)), markup = clockMarkup(time);
  assert.equal(time, '07:08:09');
  assert.equal((markup.match(/class="clock-digit"/g) ?? []).length, 6);
  assert.equal((markup.match(/class="clock-colon"/g) ?? []).length, 2);
  assert.doesNotMatch(markup, /October|Saturday|<svg|NaN/);
  assert.equal((markup.match(/aria-hidden="true"/g) ?? []).length, 8);
});
