const storageKey = 'quiz-hosting-app-state';

const defaultState = {
  role: 'teacher',
  quizzes: [],
  notifications: [],
  activeAttempt: null,
  selectedQuizId: null,
};

// Clear old cached quiz data on first load so only new quizzes show
localStorage.removeItem(storageKey);

const $ = (selector, root = document) => root.querySelector(selector);
const formatDate = (value) => value ? new Date(value).toLocaleString() : 'Not scheduled';

function loadState() {
  const raw = localStorage.getItem(storageKey);
  if (!raw) return structuredClone(defaultState);
  try {
    return JSON.parse(raw);
  } catch {
    return structuredClone(defaultState);
  }
}

function saveState() {
  localStorage.setItem(storageKey, JSON.stringify(state));
}

let state = loadState();

// Clear old cached data on startup - only show quizzes you actually create
if (!localStorage.getItem(storageKey)) {
  localStorage.setItem(storageKey, JSON.stringify(state));
}

// If a role is provided via URL (e.g. ?role=student) use it for the initial view
const urlRole = new URLSearchParams(location.search).get('role');
if (urlRole === 'teacher' || urlRole === 'student') {
  state.role = urlRole;
  saveState();
}

function setRole(role) {
  state.role = role;
  saveState();
  render();
}

function parseQuestions(text) {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const parts = line.split('|').map((part) => part.trim());
    const [prompt, ...rest] = parts;
    const answerToken = (rest.pop() || '').toString().trim().toLowerCase();
    const options = rest.filter(Boolean);
    const correctIndexFromNumber = Number(answerToken) - 1;
    const correctIndexFromLetter = 'abcdefghijklmnopqrstuvwxyz'.indexOf(answerToken);
    const correctIndex = Number.isFinite(correctIndexFromNumber) && correctIndexFromNumber >= 0
      ? correctIndexFromNumber
      : correctIndexFromLetter;
    if (!prompt || options.length < 2 || correctIndex < 0 || correctIndex >= options.length) {
      throw new Error('Each question must include a prompt, at least two options, and a correct answer as a number or letter, like 2 or b.');
    }
    return { prompt, options, correctIndex };
  });
}

function addQuiz(form) {
  const formData = new FormData(form);
  const questions = parseQuestions(formData.get('questions') || '');
  const quiz = {
    id: crypto.randomUUID(),
    title: formData.get('title').trim(),
    code: formData.get('code').trim().toUpperCase(),
    instructions: formData.get('instructions').trim(),
    timer: Number(formData.get('timer')),
    scheduledFor: formData.get('scheduledFor') || '',
    negativeMarking: Number(formData.get('negativeMarking')),
    published: true,
    questions,
    attempts: [],
  };
  state.quizzes.unshift(quiz);
  state.notifications.unshift(`Quiz created: ${quiz.title}`);
  saveState();
  render();
  form.reset();
  if (form.timer) form.timer.value = 10;
}

function selectQuizByCode(code) {
  const normalizedCode = (code || '').toString().trim().toUpperCase();
  return state.quizzes.find((quiz) => quiz.code === normalizedCode && quiz.published);
}

function startAttempt(quiz, studentName) {
  state.activeAttempt = {
    quizId: quiz.id,
    studentName,
    answers: Array(quiz.questions.length).fill(null),
    startedAt: Date.now(),
    remaining: quiz.timer * 60,
  };
  state.selectedQuizId = quiz.id;
  saveState();
  render();
  startCountdown();
}

let countdownHandle = null;
function startCountdown() {
  if (countdownHandle) clearInterval(countdownHandle);
  countdownHandle = setInterval(() => {
    if (!state.activeAttempt) {
      clearInterval(countdownHandle);
      return;
    }
    state.activeAttempt.remaining -= 1;
    if (state.activeAttempt.remaining <= 0) {
      submitAttempt(true);
      return;
    }
    updateTimerDisplay();
    saveState();
  }, 1000);
}

function submitAttempt(isAuto = false) {
  const attempt = state.activeAttempt;
  if (!attempt) return;
  const quiz = state.quizzes.find((item) => item.id === attempt.quizId);
  if (!quiz) return;
  let score = 0;
  quiz.questions.forEach((question, index) => {
    if (attempt.answers[index] === question.correctIndex) {
      score += 1;
    } else if (attempt.answers[index] !== null) {
      score -= quiz.negativeMarking;
    }
  });
  score = Math.max(0, Number(score.toFixed(2)));
  quiz.attempts.unshift({
    studentName: attempt.studentName,
    score,
    total: quiz.questions.length,
    submittedAt: new Date().toISOString(),
  });
  state.notifications.unshift(`${attempt.studentName} ${isAuto ? 'auto-submitted' : 'submitted'} ${quiz.title}.`);
  state.activeAttempt = null;
  saveState();
  render();
  if (countdownHandle) clearInterval(countdownHandle);
}

function renderStats() {
  const el = $('#stats');
  if (!el) return;
  const stats = [
    { label: 'Quizzes', value: state.quizzes.length },
    { label: 'Students', value: new Set(state.quizzes.flatMap((quiz) => quiz.attempts.map((attempt) => attempt.studentName))).size },
    { label: 'Notifications', value: state.notifications.length },
    { label: 'Completed attempts', value: state.quizzes.reduce((count, quiz) => count + quiz.attempts.length, 0) },
  ];
  el.innerHTML = stats.map((stat) => `<div class="stat-card"><strong>${stat.value}</strong><span class="meta">${stat.label}</span></div>`).join('');
}

function renderQuizzes() {
  const container = $('#quizList');
  if (!container) return;
  container.innerHTML = state.quizzes.length ? state.quizzes.map((quiz) => `
    <div class="quiz-card">
      <div class="spaced">
        <h3>${quiz.title}</h3>
        <span class="pill">${quiz.code}</span>
      </div>
      <p class="meta">${quiz.instructions || 'No instructions added.'}</p>
      <div class="tag-row">
        <span class="tag">${quiz.questions.length} questions</span>
        <span class="tag">${quiz.timer} min timer</span>
        <span class="tag">Negative marking: ${quiz.negativeMarking || 'off'}</span>
        <span class="tag">${quiz.published ? 'Published' : 'Draft'}</span>
      </div>
      <p class="meta">Scheduled: ${formatDate(quiz.scheduledFor)}</p>
    </div>
  `).join('') : '<div class="empty">No quizzes yet. Create one using the teacher form.</div>';
}

function renderLeaderboard() {
  const el = $('#leaderboard');
  if (!el) return;
  const rows = state.quizzes.flatMap((quiz) => quiz.attempts.map((attempt) => ({ ...attempt, quizTitle: quiz.title }))).sort((a, b) => b.score - a.score).slice(0, 5);
  el.innerHTML = rows.length ? rows.map((row, index) => `
    <div class="result-card">
      <div class="spaced">
        <h3>#${index + 1} ${row.studentName}</h3>
        <strong>${row.score}/${row.total}</strong>
      </div>
      <p class="meta">${row.quizTitle} • ${formatDate(row.submittedAt)}</p>
    </div>
  `).join('') : '<div class="empty">No results yet. Student submissions will appear here.</div>';
}

function renderHistory() {
  const el = $('#history');
  if (!el) return;
  const attempts = state.quizzes.flatMap((quiz) => quiz.attempts.map((attempt) => ({ ...attempt, quizTitle: quiz.title }))).slice(0, 4);
  el.innerHTML = attempts.length ? attempts.map((attempt) => `
    <div class="history-card">
      <h3>${attempt.studentName} • ${attempt.quizTitle}</h3>
      <p class="meta">Score: ${attempt.score}/${attempt.total}</p>
      <p class="meta">Submitted: ${formatDate(attempt.submittedAt)}</p>
    </div>
  `).join('') : '<div class="empty">History will show recently attempted quizzes.</div>';
}

function renderNotifications() {
  const el = $('#notifications');
  if (!el) return;
  const notes = state.notifications.slice(0, 3).map((note) => `<div class="history-card">${note}</div>`).join('');
  const rolePill = $('#rolePill');
  if (rolePill) rolePill.textContent = state.role === 'teacher' ? 'Teacher' : 'Student';
  if ($('#stats')) document.title = state.role === 'teacher' ? 'Dashboard — Quiz Hosting and Management System' : 'Dashboard — Quiz Hosting and Management System';
  el.innerHTML = notes || '<div class="empty">No notifications yet.</div>';
}

function renderAttemptPanel() {
  const panel = $('#activeQuiz');
  if (!panel) return;
  const attempt = state.activeAttempt;
  if (!attempt) {
    panel.innerHTML = '<div class="empty">Join a quiz by code to start attempting questions.</div>';
    return;
  }
  const quiz = state.quizzes.find((item) => item.id === attempt.quizId);
  if (!quiz) {
    panel.innerHTML = '<div class="empty">Quiz not found.</div>';
    return;
  }
  panel.innerHTML = `
    <div class="question-card">
      <div class="spaced">
        <div>
          <p class="eyebrow">Attempting</p>
          <h3>${quiz.title}</h3>
        </div>
        <strong id="timerDisplay">${Math.ceil(attempt.remaining / 60)}:${String(attempt.remaining % 60).padStart(2, '0')}</strong>
      </div>
      <p class="meta">${quiz.instructions}</p>
      <form id="attemptForm" class="stacked-form"></form>
      <button class="btn btn-primary" id="submitAttempt" type="button">Submit quiz</button>
    </div>
  `;
  const form = $('#attemptForm');
  quiz.questions.forEach((question, questionIndex) => {
    const template = $('#questionTemplate').content.cloneNode(true);
    template.querySelector('.question-title').textContent = `${questionIndex + 1}. ${question.prompt}`;
    const options = template.querySelector('.options');
    question.options.forEach((option, optionIndex) => {
      const wrapper = document.createElement('label');
      wrapper.className = 'option';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = `question-${questionIndex}`;
      input.value = String(optionIndex);
      if (attempt.answers[questionIndex] === optionIndex) {
        input.checked = true;
      }
      const label = document.createElement('span');
      label.textContent = option;
      wrapper.appendChild(input);
      wrapper.appendChild(label);
      options.appendChild(wrapper);
    });
    form.appendChild(template);
  });
  form.addEventListener('change', (event) => {
    const target = event.target.closest && event.target.closest('input[type="radio"]');
    if (!target) return;
    const name = target.name.split('-')[1];
    attempt.answers[Number(name)] = Number(target.value);
    saveState();
  });
  const submitBtn = $('#submitAttempt');
  if (submitBtn) submitBtn.addEventListener('click', () => submitAttempt(false));
}

function updateTimerDisplay() {
  const timer = $('#timerDisplay');
  if (!timer || !state.activeAttempt) return;
  timer.textContent = `${Math.floor(state.activeAttempt.remaining / 60)}:${String(state.activeAttempt.remaining % 60).padStart(2, '0')}`;
}

function render() {
  if ($('#stats')) renderStats();
  if ($('#quizList')) renderQuizzes();
  if ($('#leaderboard')) renderLeaderboard();
  if ($('#history')) renderHistory();
  if ($('#activeQuiz')) renderAttemptPanel();
  if ($('#notifications')) renderNotifications();
  // Profile display: show current user's name and sign-out button
  const current = getCurrentUser();
  const profileContainer = $('#profileContainer');
  const authLinks = document.querySelector('.auth-links');
  if (profileContainer) {
    if (current) {
      profileContainer.style.display = 'inline-flex';
      const pn = $('#profileName'); 
      if (pn) {
        pn.textContent = current.name || current.email;
        // Make profile name clickable
        pn.style.cursor = 'pointer';
        pn.onclick = () => location.href = 'profile.html';
      }
      if (authLinks) authLinks.style.display = 'none';
    } else {
      profileContainer.style.display = 'none';
      if (authLinks) authLinks.style.display = 'flex';
    }
  }
  const teacherPanel = $('#teacherPanel');
  if (teacherPanel) {
    teacherPanel.style.display = state.role === 'teacher' ? 'block' : 'none';
  }
}

const quizFormEl = $('#quizForm');
if (quizFormEl) {
  quizFormEl.addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      addQuiz(event.currentTarget);
    } catch (error) {
      alert(error.message);
    }
  });
}

const joinFormEl = $('#joinForm');
if (joinFormEl) {
  joinFormEl.addEventListener('submit', (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const quiz = selectQuizByCode(formData.get('joinCode'));
    if (!quiz) {
      alert('No published quiz found for that code.');
      return;
    }
    startAttempt(quiz, formData.get('studentName').trim());
  });
}

document.querySelectorAll('[data-switch-role]').forEach((button) => {
  button.addEventListener('click', () => setRole(button.dataset.switchRole));
});

// Simple client-side auth helpers for demo purposes
function getUsers() {
  try { return JSON.parse(localStorage.getItem('users') || '[]'); } catch { return []; }
}
function saveUsers(users) { localStorage.setItem('users', JSON.stringify(users)); }

function getCurrentUser() {
  try { return JSON.parse(localStorage.getItem('currentUser') || 'null'); } catch { return null; }
}
function setCurrentUser(user) { localStorage.setItem('currentUser', JSON.stringify(user)); }
function clearCurrentUser() { localStorage.removeItem('currentUser'); }

function registerUser(form) {
  const fd = new FormData(form);
  const name = (fd.get('name') || '').trim();
  const email = (fd.get('email') || '').toString().trim().toLowerCase();
  const password = fd.get('password') || '';
  const confirm = fd.get('confirm') || '';
  const role = fd.get('role') === 'student' ? 'student' : 'teacher';
  if (!name || !email || !password) return alert('Please fill all required fields.');
  if (password !== confirm) return alert('Passwords do not match.');
  const users = getUsers();
  if (users.some((u) => u.email === email)) return alert('An account with that email already exists.');
  users.push({ name, email, password, role, teacherId: fd.get('teacherId') || '' });
  saveUsers(users);
  // persist the logged-in user so the dashboard can show profile info
  setCurrentUser({ name, email, role });
  setRole(role);
  alert('Registration successful — redirecting to dashboard.');
  location.href = 'index.html?role=' + role;
}

function loginUser(form) {
  const fd = new FormData(form);
  const email = (fd.get('email') || '').toString().trim().toLowerCase();
  const password = fd.get('password') || '';
  const role = fd.get('role') === 'student' ? 'student' : 'teacher';
  const users = getUsers();
  const user = users.find((u) => u.email === email && u.password === password && u.role === role);
  if (!user) return alert('Invalid credentials or role.');
  // persist current user for profile display
  setCurrentUser({ name: user.name, email: user.email, role: user.role });
  setRole(role);
  alert('Login successful — redirecting to dashboard.');
  location.href = 'index.html?role=' + role;
}

const loginForm = $('#loginForm');
if (loginForm) loginForm.addEventListener('submit', (e) => { e.preventDefault(); loginUser(e.currentTarget); });
const registerForm = $('#registerForm');
if (registerForm) registerForm.addEventListener('submit', (e) => { e.preventDefault(); registerUser(e.currentTarget); });

render();
if (state.activeAttempt) startCountdown();

// Attach logout handler (if present in DOM)
const logoutLink = $('#logoutLink');
if (logoutLink) {
  logoutLink.addEventListener('click', (e) => {
    e.preventDefault();
    clearCurrentUser();
    location.href = 'index.html';
  });
}
