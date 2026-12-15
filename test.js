// Run with: node test.js
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// const declarations stay script-scoped, so hand MINUTE over explicitly.
vm.runInThisContext(fs.readFileSync(path.join(__dirname, 'logic.js'), 'utf8') + '\nglobalThis.MIN = MINUTE;');

const at = new Date(2026, 0, 2, 0, 5).getTime();
const run = (state, minutes) => { state.timer.endsAt = at + minutes * MIN; };

// Data saved by the first version still loads: no lengths, no total, no task time.
const old = withDefaults({
  theme: 'dark',
  tasks: [{ id: 'a', text: 'A', done: false }],
  log: { '2026-01-01': 50 },
  timer: { mode: 'focus', left: 10 * MIN, endsAt: null, completed: 2 },
});
assert.strictEqual(old.timer.total, 25 * MIN);
assert.strictEqual(old.timer.completed, 2);
assert.strictEqual(old.log['2026-01-01'], 50);

// A finished session logs to the day it ended and to the current task.
const state = withDefaults({ tasks: [{ id: 'a', done: false }, { id: 'b', done: false }] });
settleTask(state, at);
run(state, 0);
assert.strictEqual(finishSession(state, at), 25);
assert.deepStrictEqual(state.log, { '2026-01-02': 25 });
assert.strictEqual(state.tasks[0].ms, 25 * MIN);
assert.strictEqual(state.timer.mode, 'short');

// Breaks log nothing.
run(state, 0);
assert.strictEqual(finishSession(state, at), 0);
assert.strictEqual(state.timer.mode, 'focus');

// Finishing a task mid-session splits the time between the two tasks.
run(state, 15);
state.tasks[0].done = true;
settleTask(state, at);
run(state, 0);
finishSession(state, at);
assert.strictEqual(state.tasks[0].ms, 35 * MIN);
assert.strictEqual(state.tasks[1].ms, 15 * MIN);
assert.strictEqual(state.log['2026-01-02'], 50);

// Every fourth focus session earns a long break.
for (const expected of ['short', 'long']) {
  switchMode(state, 'focus', at);
  run(state, 0);
  finishSession(state, at);
  assert.strictEqual(state.timer.mode, expected);
}

// Leaving focus early keeps the minutes put in.
switchMode(state, 'focus', at);
state.timer.left = 13 * MIN;
assert.strictEqual(switchMode(state, 'short', at), 12);

// Winding remembers the length, but topping up a paused session does not.
switchMode(state, 'focus', at);
windTimer(state, 40);
assert.strictEqual(state.lengths.focus, 40);
state.timer.left = 30 * MIN;
windTimer(state, 50);
assert.strictEqual(state.lengths.focus, 40);
assert.strictEqual(state.timer.total, 60 * MIN);

// The week crosses a year boundary and ends today.
assert.deepStrictEqual(lastSevenDays({}, new Date(2026, 0, 2, 23, 59)).map((d) => dayKey(d.date)), [
  '2025-12-27', '2025-12-28', '2025-12-29', '2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02',
]);

assert.strictEqual(formatClock(60 * MIN), '60:00');
assert.strictEqual(formatClock(59_001), '01:00');
assert.strictEqual(formatMinutes(125), '2h 5m');

console.log('All checks passed');
