// Pure logic, no DOM. Checked by test.js.

const MINUTE = 60_000;
const MODES = { focus: 'Focus', short: 'Short break', long: 'Long break' };

const openFirst = (tasks) => [...tasks].sort((a, b) => a.done - b.done);

// Fills in anything missing, including fields that data saved by older versions lacks.
function withDefaults(stored) {
  const state = { theme: null, tasks: [], log: {}, ...stored };
  state.tasks = openFirst(state.tasks);
  state.lengths = { focus: 25, short: 5, long: 15, ...stored?.lengths };
  const mode = stored?.timer?.mode ?? 'focus';
  state.timer = { ...freshTimer(state, mode, 0), ...stored?.timer };
  return state;
}

// `from` is how far into the session the current task (`taskId`) took over.
function freshTimer(state, mode, completed) {
  const total = state.lengths[mode] * MINUTE;
  return { mode, total, left: total, endsAt: null, completed, taskId: null, from: 0 };
}

// Local calendar day as YYYY-MM-DD (toISOString would give the UTC day).
const dayKey = (date) => date.toLocaleDateString('sv-SE');

const remaining = (timer, now) =>
  timer.endsAt === null ? timer.left : Math.max(0, timer.endsAt - now);

const elapsed = (timer, now) => timer.total - remaining(timer, now);

// The task being worked on is simply the first one that is not done.
const currentTask = (state) => state.tasks.find((task) => !task.done);

// Credits focus time so far to the task it was spent on. Call after anything that may change the current task.
function settleTask(state, now) {
  const { timer } = state;
  if (timer.mode === 'focus') {
    const spent = elapsed(timer, now);
    const task = state.tasks.find(({ id }) => id === timer.taskId);
    if (task) task.ms = (task.ms ?? 0) + spent - timer.from;
    timer.from = spent;
  }
  timer.taskId = currentTask(state)?.id ?? null;
}

// Moves to another mode, keeping any focus time already put in. Returns the minutes logged.
function switchMode(state, mode, now) {
  settleTask(state, now);
  const { timer } = state;
  const minutes = timer.mode === 'focus' ? Math.round(elapsed(timer, now) / MINUTE) : 0;
  if (minutes) {
    const day = dayKey(new Date(now));
    state.log[day] = (state.log[day] ?? 0) + minutes;
  }
  state.timer = freshTimer(state, mode, timer.completed);
  settleTask(state, now);
  return minutes;
}

// Ends the session and queues what comes next: every fourth focus earns a long break.
function finishSession(state, now) {
  if (state.timer.mode !== 'focus') return switchMode(state, 'focus', now);
  state.timer.completed += 1;
  return switchMode(state, state.timer.completed % 4 === 0 ? 'long' : 'short', now);
}

// Winds a stopped timer. A session not yet begun also remembers the length for next time.
function windTimer(state, minutes) {
  const { timer } = state;
  const spent = timer.total - timer.left;
  if (spent === 0) state.lengths[timer.mode] = minutes;
  timer.left = minutes * MINUTE;
  timer.total = spent + timer.left;
}

// The last seven days, oldest first, today last.
function lastSevenDays(log, today) {
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + i);
    return { date, minutes: log[dayKey(date)] ?? 0 };
  });
}

function formatClock(ms) {
  const seconds = Math.ceil(ms / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function formatMinutes(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
}
