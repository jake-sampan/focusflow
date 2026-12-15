const $ = (id) => document.getElementById(id);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/* Storage */

const KEY = 'focusflow';

// Returns null when nothing is stored or storage is unreadable.
function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

let state = withDefaults(load());

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    notify('Your browser is blocking storage, so changes will be lost when you close this page.');
  }
}

let noticeTimeout;
function notify(message, undo) {
  $('message').textContent = message;
  $('undo').hidden = !undo;
  $('undo').onclick = () => {
    $('notice').hidden = true;
    undo();
  };
  $('notice').hidden = false;
  clearTimeout(noticeTimeout);
  noticeTimeout = setTimeout(() => { $('notice').hidden = true; }, undo ? 8000 : 5000);
}

// Keeps several open tabs in step, so one never overwrites another with old data.
addEventListener('storage', (event) => {
  if (event.key !== KEY || !event.newValue) return;
  state = withDefaults({ ...state, ...load() });
  if (state.theme) document.documentElement.dataset.theme = state.theme;
  if (state.timer.endsAt === null) {
    cancelChime();
    setImmersive(false);
  }
  renderTasks();
  renderTimer();
  renderStats();
});

// Animates a layout change where the browser can, and just applies it where it cannot.
function morph(change) {
  if (!document.startViewTransition || reducedMotion.matches) return change();
  // `ready` rejects when a newer transition cuts this one short. The change still applies.
  document.startViewTransition(change).ready.catch(() => {});
}

/* Theme */

function labelTheme() {
  $('theme').setAttribute('aria-pressed', document.documentElement.dataset.theme === 'dark');
}

$('theme').addEventListener('click', () => morph(() => {
  state.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = state.theme;
  save();
  labelTheme();
  drawChart();
}));

/* Tasks */

const list = $('list');
const taskOf = (element) => state.tasks.find((task) => task.id === element.closest('li').dataset.id);

function createItem(task) {
  const li = $('task').content.firstElementChild.cloneNode(true);
  li.dataset.id = task.id;
  return li;
}

function renderItem(li, task) {
  const text = li.querySelector('.text');
  if (text !== document.activeElement) text.textContent = task.text;
  const minutes = Math.round((task.ms ?? 0) / MINUTE);
  li.querySelector('.spent').textContent = minutes ? formatMinutes(minutes) : '';
  li.classList.toggle('done', task.done);
  li.classList.toggle('current', task === currentTask(state));
  li.querySelector('.check').setAttribute('aria-checked', task.done);
  li.querySelector('.check').setAttribute('aria-label', `${task.text}, done`);
  text.setAttribute('aria-label', `Edit ${task.text}`);
  li.querySelector('.handle').setAttribute('aria-label', `Reorder ${task.text}. Drag, or press the up and down arrow keys.`);
  li.querySelector('.focus-on').setAttribute('aria-label', `Focus on ${task.text}`);
  li.querySelector('.delete').setAttribute('aria-label', `Delete ${task.text}`);
}

// Matches the list on screen to state, moving only the items that are out of place.
function renderTasks() {
  const items = new Map([...list.children].map((li) => [li.dataset.id, li]));
  if (!list.querySelector('.dragging')) {
    const focused = document.activeElement;
    const ids = new Set(state.tasks.map((task) => task.id));
    items.forEach((li, id) => ids.has(id) || li.remove());
    state.tasks.forEach((task, i) => {
      const li = items.get(task.id) ?? createItem(task);
      items.set(task.id, li);
      if (list.children[i] !== li) list.insertBefore(li, list.children[i] ?? null);
    });
    if (focused !== document.activeElement && focused.isConnected) focused.focus({ preventScroll: true });
  }
  state.tasks.forEach((task) => items.has(task.id) && renderItem(items.get(task.id), task));

  const open = state.tasks.filter((task) => !task.done).length;
  $('count').textContent = open ? `${open} ${open === 1 ? 'thing' : 'things'} to do`
    : state.tasks.length ? 'All done. Nice work.' : 'Nothing planned yet';
  $('clear').hidden = open === state.tasks.length;
  renderNow();
}

function renderNow() {
  const task = currentTask(state);
  const onBreak = state.timer.mode !== 'focus';
  $('now-title').textContent = onBreak ? 'Step away for a bit' : task?.text ?? 'Ready when you are';
  $('now-done').hidden = onBreak || !task;
}

// Runs a DOM change, then glides every item from where it was to where it ended up.
function glide(change, skip) {
  const items = [...list.children].filter((li) => li !== skip);
  const before = items.map((li) => li.getBoundingClientRect());
  items.forEach((li) => li.getAnimations().forEach((animation) => animation.id === 'glide' && animation.cancel()));
  change();
  if (reducedMotion.matches) return;
  items.forEach((li, i) => {
    const after = li.getBoundingClientRect();
    const x = before[i].left - after.left;
    const y = before[i].top - after.top;
    if (li.isConnected && (x || y)) {
      li.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }],
        { id: 'glide', duration: 320, easing: 'cubic-bezier(.22, 1, .36, 1)' });
    }
  });
}

// The one way the list changes: open tasks stay above finished ones, and time is credited before the current task moves on.
function setTasks(tasks, before) {
  state.tasks = openFirst(tasks);
  settleTask(state, Date.now());
  save();
  glide(() => {
    before?.();
    renderTasks();
  });
}

function toggleDone(task) {
  task.done = !task.done;
  setTasks(state.tasks);
}

function focusOn(task, before) {
  task.done = false;
  setTasks([task, ...state.tasks.filter((other) => other !== task)], before);
}

function removeTasks(tasks, message) {
  const removed = tasks.map((task) => [state.tasks.indexOf(task), task]);
  setTasks(state.tasks.filter((task) => !tasks.includes(task)));
  notify(message, () => {
    const restored = [...state.tasks];
    removed.forEach(([index, task]) => restored.splice(index, 0, task));
    setTasks(restored);
  });
}

document.querySelectorAll('.add').forEach((form) => form.addEventListener('submit', (event) => {
  event.preventDefault();
  const input = form.querySelector('input');
  const text = input.value.trim();
  if (!text) return;
  // Not crypto.randomUUID: it is missing when the page is served over plain http.
  const task = { id: `${Date.now()}-${Math.random()}`, text, done: false, ms: 0 };
  setTasks([...state.tasks, task]);
  const li = [...list.children].find((item) => item.dataset.id === task.id);
  li?.classList.add('enter');
  li?.addEventListener('animationend', () => li.classList.remove('enter'), { once: true });
  form.reset();
  if (form.classList.contains('park')) notify('Saved for later');
}));

$('now-done').addEventListener('click', () => {
  const task = currentTask(state);
  toggleDone(task);
  notify(`Finished: ${task.text}`, () => {
    // Looked up again: another tab may have replaced the task objects.
    const same = state.tasks.find((other) => other.id === task.id);
    if (same) focusOn(same);
  });
});

$('clear').addEventListener('click', () => {
  const done = state.tasks.filter((task) => task.done);
  removeTasks(done, `Cleared ${done.length} finished ${done.length === 1 ? 'task' : 'tasks'}`);
});

list.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const task = taskOf(button);
  if (button.matches('.check')) toggleDone(task);
  if (button.matches('.focus-on')) {
    focusOn(task);
    document.activeElement.blur();
  }
  if (button.matches('.delete')) {
    const li = button.closest('li');
    const next = li.nextElementSibling ?? li.previousElementSibling;
    removeTasks([task], `Deleted: ${task.text}`);
    next?.querySelector('.handle').focus({ preventScroll: true });
  }
});

// Keeps the task focused while its buttons are pressed, otherwise they would vanish mid-tap on touch screens.
list.addEventListener('mousedown', (event) => {
  if (event.target.closest('.actions')) event.preventDefault();
});

list.addEventListener('focusout', (event) => {
  if (!event.target.matches('.text')) return;
  const task = taskOf(event.target);
  if (!task) return;
  const text = event.target.textContent.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (text && text !== task.text) {
    task.text = text;
    save();
  }
  event.target.textContent = task.text;
  renderNow();
});

list.addEventListener('keydown', (event) => {
  if (event.target.matches('.text')) {
    if (event.key === 'Escape') event.target.textContent = taskOf(event.target).text;
    if ((event.key === 'Enter' && !event.isComposing) || event.key === 'Escape') {
      event.preventDefault();
      event.target.blur();
    }
    return;
  }
  if (!event.target.matches('.handle') || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  const tasks = [...state.tasks];
  const from = tasks.indexOf(taskOf(event.target));
  const to = from + (event.key === 'ArrowUp' ? -1 : 1);
  if (!tasks[to]) return;
  [tasks[from], tasks[to]] = [tasks[to], tasks[from]];
  setTasks(tasks);
});

// Pointer events instead of HTML5 drag and drop, which does not work on touch screens.
list.addEventListener('pointerdown', (event) => {
  const handle = event.target.closest('.handle');
  if (!handle || event.button !== 0 || list.querySelector('.dragging')) return;
  const li = handle.closest('li');
  const startX = event.pageX;
  let startY = event.pageY;
  let overStage = false;
  li.classList.add('dragging');
  document.body.classList.add('sorting');
  handle.setPointerCapture(event.pointerId);

  const centre = (item) => item.offsetTop + item.offsetHeight / 2;
  const move = (e) => {
    const stage = $('stage').getBoundingClientRect();
    overStage = e.clientX > stage.left && e.clientX < stage.right && e.clientY > stage.top && e.clientY < stage.bottom;
    document.querySelector('.drop-hint').classList.toggle('over', overStage);

    // Neighbours move around the dragged item: re-inserting it would drop pointer capture.
    const swap = (change) => {
      const top = li.offsetTop;
      glide(change, li);
      startY += li.offsetTop - top;
    };
    const y = () => centre(li) + e.pageY - startY;
    while (!overStage && li.nextElementSibling && y() > centre(li.nextElementSibling)) {
      swap(() => li.before(li.nextElementSibling));
    }
    while (!overStage && li.previousElementSibling && y() < centre(li.previousElementSibling)) {
      swap(() => li.after(li.previousElementSibling));
    }
    li.style.transform = `translate(${e.pageX - startX}px, ${e.pageY - startY}px)`;
  };

  handle.addEventListener('pointermove', move);
  // Fires on release, cancel, and removal alike.
  handle.addEventListener('lostpointercapture', () => {
    handle.removeEventListener('pointermove', move);
    li.classList.remove('dragging');
    document.body.classList.remove('sorting');
    const settle = () => { li.style.transform = ''; };
    const task = taskOf(li);
    if (task && overStage) return focusOn(task, settle);
    const order = [...list.children].map((item) => item.dataset.id);
    setTasks([...state.tasks].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)), settle);
  }, { once: true });
});

/* Timer */

let chime = null;

// Booked on the audio clock up front: browsers slow page timers in background tabs by up to a minute.
// shortcut: no chime if the page is reloaded mid-session, since audio needs a click first. Pause and resume restores it.
function bookChime(ms) {
  chime = new AudioContext();
  [660, 880].forEach((frequency, i) => {
    const at = chime.currentTime + ms / 1000 + i * 0.18;
    const oscillator = chime.createOscillator();
    const gain = chime.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.2, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.6);
    oscillator.connect(gain).connect(chime.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.6);
  });
}

function cancelChime() {
  chime?.close();
  chime = null;
}

// Full view covers the page with the timer, so the plan behind it must not be reachable.
function setImmersive(on) {
  const apply = () => {
    document.body.classList.toggle('immersive', on);
    $('plan').inert = on;
    $('view').textContent = on ? 'Show my tasks' : 'Full view';
  };
  if (document.body.classList.contains('immersive') === on) apply();
  else morph(apply);
}

$('view').addEventListener('click', () => setImmersive(!document.body.classList.contains('immersive')));
addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !event.defaultPrevented) setImmersive(false);
});

// Call after any change to the timer itself.
function timerChanged() {
  save();
  renderTimer();
  renderTasks();
}

$('start').addEventListener('click', () => {
  const { timer } = state;
  const now = Date.now();
  if (timer.endsAt === null) {
    settleTask(state, now);
    timer.endsAt = now + timer.left;
    bookChime(timer.left);
    setImmersive(true);
  } else {
    timer.left = remaining(timer, now);
    timer.endsAt = null;
    cancelChime();
    setImmersive(false);
  }
  timerChanged();
});

$('reset').addEventListener('click', () => {
  state.timer = freshTimer(state, state.timer.mode, state.timer.completed);
  timerChanged();
});

$('finish').addEventListener('click', () => {
  announce(finishSession(state, Date.now()));
  timerChanged();
  renderStats();
});

$('modes').addEventListener('click', (event) => {
  const { mode } = event.target.dataset;
  if (!mode || mode === state.timer.mode) return;
  const minutes = switchMode(state, mode, Date.now());
  if (minutes) notify(`Logged ${formatMinutes(minutes)} of focus`);
  timerChanged();
  renderStats();
});

function announce(minutes) {
  if (!minutes) notify('Break over. Ready for the next one?');
  else notify(`${formatMinutes(minutes)} of focus logged. ${state.timer.mode === 'long' ? 'That is four sessions, so take a long break.' : 'Time for a short break.'}`);
}

function tick() {
  const done = () => state.timer.endsAt !== null && remaining(state.timer, Date.now()) === 0;
  if (state.timer.endsAt === null) return;
  if (done()) {
    // Another tab may have recorded this session already, so check the stored copy first.
    state = withDefaults({ ...state, ...load() });
    if (done()) {
      announce(finishSession(state, state.timer.endsAt));
      save();
    }
    chime = null; // Already ringing; let it finish.
    if (state.timer.endsAt === null) setImmersive(false);
    renderTasks();
    renderStats();
  }
  renderTimer();
}

function drawDial(minutes) {
  $('arc').style.strokeDashoffset = 60 - minutes;
  $('knob').style.transform = `rotate(${minutes * 6}deg)`;
}

function renderTimer() {
  const { timer } = state;
  const now = Date.now();
  const running = timer.endsAt !== null;
  const left = remaining(timer, now);
  const spent = elapsed(timer, now);
  const clock = formatClock(left);

  $('clock').textContent = clock;
  $('status').textContent = running
    ? `Ends at ${new Date(timer.endsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : spent ? 'Paused' : 'Turn to set';
  if (!$('dial').classList.contains('winding')) drawDial(left / MINUTE);
  $('minutes').value = Math.ceil(left / MINUTE);
  $('minutes').disabled = running;

  $('stage').classList.toggle('running', running);
  document.body.classList.toggle('on-break', timer.mode !== 'focus');
  $('start').textContent = running ? 'Pause' : spent ? 'Resume' : timer.mode === 'focus' ? 'Start' : 'Start break';
  $('view').hidden = !running;
  $('modes').hidden = running;
  $('paused').hidden = running || !spent;
  const minutes = Math.round(spent / MINUTE);
  $('finish').hidden = timer.mode === 'focus' && !minutes;
  $('finish').textContent = timer.mode === 'focus' ? `Finish and log ${formatMinutes(minutes)}` : 'End break';
  for (const button of $('modes').children) {
    button.setAttribute('aria-pressed', button.dataset.mode === timer.mode);
  }
  document.title = running ? `${clock} ${MODES[timer.mode]} · FocusFlow` : 'FocusFlow';
}

/* Winding the dial */

$('scale').innerHTML = Array.from({ length: 60 }, (_, i) => {
  const major = i % 5 === 0;
  const angle = (i * Math.PI) / 30;
  return `<path d="M200 ${major ? 36 : 40}V32" transform="rotate(${i * 6} 200 200)"/>`
    + (major ? `<text x="${200 + 184 * Math.sin(angle)}" y="${200 - 184 * Math.cos(angle)}">${i || 60}</text>` : '');
}).join('');

$('minutes').addEventListener('input', (event) => {
  windTimer(state, Number(event.target.value));
  timerChanged();
});

$('ring').addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || state.timer.endsAt !== null || $('dial').classList.contains('winding')) return;
  const ring = $('ring');
  const box = ring.getBoundingClientRect();
  const minuteAt = (e) => {
    const x = e.clientX - box.left - box.width / 2;
    const y = e.clientY - box.top - box.height / 2;
    return ((Math.atan2(x, -y) / (2 * Math.PI)) * 60 + 60) % 60;
  };
  // Shortest way round, so crossing 12 o'clock does not jump from 60 to 0.
  const gap = (a, b) => a - b - 60 * Math.round((a - b) / 60);

  let last = minuteAt(event);
  let wound = state.timer.left / MINUTE;
  let set = null;
  const apply = () => {
    const minutes = Math.min(60, Math.max(1, wound));
    if (Math.round(minutes) !== set) {
      if (set !== null) navigator.vibrate?.(4);
      set = Math.round(minutes);
      windTimer(state, set);
      renderTimer();
    }
    drawDial(minutes);
  };
  const move = (e) => {
    const at = minuteAt(e);
    wound += gap(at, last);
    last = at;
    $('dial').classList.add('winding');
    apply();
  };

  ring.setPointerCapture(event.pointerId);
  // Pressing away from the knob sends it there; pressing the knob itself just picks it up.
  if (Math.abs(gap(last, wound)) > 3) {
    wound = last < 0.5 ? 60 : last;
    apply();
  }
  ring.addEventListener('pointermove', move);
  ring.addEventListener('lostpointercapture', () => {
    ring.removeEventListener('pointermove', move);
    $('dial').classList.remove('winding');
    timerChanged();
  }, { once: true });
});

/* Weekly stats */

const canvas = $('chart');
let week = [];
let growth = 1;
let growthFrame;

function renderStats() {
  const now = new Date();
  $('day').textContent = now.toLocaleDateString(undefined, { weekday: 'long' });
  week = lastSevenDays(state.log, now);
  const today = week[6].minutes;
  const total = week.reduce((sum, day) => sum + day.minutes, 0);
  $('today').textContent = today ? `${formatMinutes(today)} of focus today` : 'No focus time yet today';
  $('total').textContent = total ? `${formatMinutes(total)} over the last 7 days` : 'Finish a session and your first bar appears here.';
  canvas.hidden = !total;
  canvas.setAttribute('aria-label', 'Focus time per day. ' + week
    .map((day) => `${day.date.toLocaleDateString(undefined, { weekday: 'long' })}: ${formatMinutes(day.minutes)}`)
    .join(', '));

  cancelAnimationFrame(growthFrame);
  if (reducedMotion.matches) return drawChart();
  const start = performance.now();
  const step = (time) => {
    const t = Math.min(1, Math.max(0, (time - start) / 700));
    growth = 1 - (1 - t) ** 3;
    drawChart();
    if (t < 1) growthFrame = requestAnimationFrame(step);
  };
  growthFrame = requestAnimationFrame(step);
}

function drawChart() {
  const { width, height } = canvas.getBoundingClientRect();
  canvas.width = Math.round(width * devicePixelRatio);
  canvas.height = Math.round(height * devicePixelRatio);
  const ctx = canvas.getContext('2d');
  ctx.scale(devicePixelRatio, devicePixelRatio);
  const style = getComputedStyle(document.documentElement);
  const color = (name) => style.getPropertyValue(name);

  const top = 24;
  const base = height - 28;
  const slot = width / 7;
  const barWidth = Math.min(24, slot * 0.6);
  // An hour is the least the scale covers, so one short session does not look like a record.
  const max = Math.max(60, ...week.map((day) => day.minutes));

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color('--sunken');
  ctx.fillRect(0, base, width, 2);
  week.forEach(({ date, minutes }, i) => {
    const centre = slot * (i + 0.5);
    const isToday = i === 6;
    ctx.font = `${isToday ? 600 : 400} 14px Gabarito, system-ui, sans-serif`;
    if (minutes) {
      const barHeight = (minutes / max) * (base - top) * growth;
      ctx.fillStyle = color(isToday ? '--focus' : '--bar');
      ctx.beginPath();
      ctx.roundRect(centre - barWidth / 2, base - barHeight, barWidth, barHeight, [4, 4, 0, 0]);
      ctx.fill();
      ctx.fillStyle = color(isToday ? '--ink' : '--muted');
      ctx.fillText(formatMinutes(minutes), centre, base - barHeight - 12);
    }
    ctx.fillStyle = color(isToday ? '--ink' : '--muted');
    ctx.fillText(isToday ? 'Today' : date.toLocaleDateString(undefined, { weekday: 'short' }), centre, height - 10);
  });
}

new ResizeObserver(drawChart).observe(canvas);
document.fonts.ready.then(drawChart);

/* Start */

labelTheme();
renderTimer();
renderTasks();
renderStats();
tick();
setImmersive(state.timer.endsAt !== null);
setInterval(tick, 250);
// Catches up after the tab was in the background, including past midnight.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  tick();
  renderStats();
});
