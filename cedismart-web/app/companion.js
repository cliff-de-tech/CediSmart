// Signed-in device sync. Keep drafts and audio local to the active tab.
const byId = (id) => document.getElementById(id);
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function action(label, handler, className) {
  const button = element('button', label, className);
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}
function stored(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
let session;
function endLiveSync() {
  endConversationAudio();
  if (session) {
    clearTimeout(session.timer);
    clearTimeout(session.refresh);
    session.poll?.abort();
    session.fetch?.abort();
  }
  session = null;
  state.latest = [];
  byId('activity').close();
  byId('activity-rows').replaceChildren();
  byId('threads').replaceChildren();
  byId('txn-search-input').value = '';
  byId('txn-type-filter').value = '';
  invalidateInsights();
}

function beginLiveSync(owner) {
  if (!owner || session?.owner === owner) return;
  const key = 'chat-edits-' + owner;
  session = { owner, key, pending: stored(key, {}), chats: [], first: true, needsHistory: true };
  state.isMasked = stored('privacy-' + owner, stored('cedismart_mask_balance', false));
  displayPrivacy();
  renderThreads();
  void listenForChanges();
  void syncHistory();
}

function scheduleRefresh(delay = 10000) {
  const scope = session;
  if (!scope) return;
  clearTimeout(scope.refresh);
  scope.refresh = setTimeout(async () => {
    if (scope !== session) return;
    if (document.hidden) {
      scope.dirty = true;
      return;
    }
    scope.dirty = false;
    await loadAppData(true);
    if (scope !== session) return;
    if (state.currentView !== 'parser') renderActiveView(state.currentView);
  }, delay);
}

async function listenForChanges() {
  const scope = session;
  if (!scope || document.hidden) return;
  clearTimeout(scope.timer);
  scope.poll?.abort();
  const controller = (scope.poll = new AbortController());
  const timeout = setTimeout(() => controller.abort(), 25000);
  let delay = 500;
  try {
    const prev = scope.clock;
    const clock = await apiFetch('/sync/changes?since=' + encodeURIComponent(prev?.cursor || ''), {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (clock.owner !== scope.owner || !clock.cursor) throw Error('Invalid session');
    if (scope !== session || scope.poll !== controller) return;
    if ((prev && prev.ledger !== clock.ledger) || scope.dirty) scheduleRefresh(150);
    if (prev && prev.chats !== clock.chats) scope.needsHistory = true;
    scope.clock = clock;
    if (scope.needsHistory || Object.keys(scope.pending).length) void syncHistory();
  } catch {
    delay = 8000;
  } finally {
    clearTimeout(timeout);
    if (scope === session && scope.poll === controller && !document.hidden) {
      scope.timer = setTimeout(listenForChanges, delay);
    }
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    endConversationAudio();
    session?.poll?.abort();
    clearTimeout(session?.timer);
  } else if (session) {
    if (session.clock) session.clock.cursor = '';
    void listenForChanges();
  }
});
window.addEventListener('online', () => {
  if (!session) return;
  void syncHistory();
  void listenForChanges();
});

function persistEdits(scope) {
  try {
    if (Object.keys(scope.pending).length) localStorage.setItem(scope.key, JSON.stringify(scope.pending));
    else localStorage.removeItem(scope.key);
  } catch {
    showToast('Storage full. Keep this tab open until history syncs.', 'error');
  }
}

function editThread(id, patch) {
  if (!session) return;
  session.pending[id] = patch.deleted ? { deleted: true } : { ...session.pending[id], ...patch };
  persistEdits(session);
  session.needsHistory = true;
  void syncHistory();
}

async function syncHistory() {
  const scope = session;
  if (!scope || scope.fetch) return;
  const controller = (scope.fetch = new AbortController());
  const timeout = setTimeout(() => controller.abort(), 25000);
  const status = byId('chat-status');
  let success = false;
  try {
    status.textContent = 'Syncing history…';
    scope.needsHistory = false;
    for (const [id, edit] of Object.entries(scope.pending)) {
      if (scope !== session) return;
      await apiFetch('/sync/chats/' + encodeURIComponent(id), {
        method: 'PUT',
        body: JSON.stringify({ owner: scope.owner, ...edit }),
        signal: controller.signal,
      });
      if (scope !== session) return;
      if (edit === scope.pending[id]) delete scope.pending[id];
      persistEdits(scope);
    }
    const data = await apiFetch('/sync/chats', { cache: 'no-store', signal: controller.signal });
    if (session !== scope || data.owner !== scope.owner) throw Error('Account changed');
    if (!Object.keys(scope.pending).length) {
      scope.received = data.threads.filter((t) => !t.deleted);
      applyThreads();
      status.textContent = 'Text history synced across devices';
    }
    success = true;
  } catch {
    if (scope === session) {
      status.textContent = 'History sync pending · will retry';
      scope.needsHistory = true;
    }
  } finally {
    clearTimeout(timeout);
    scope.fetch = null;
    if (scope === session && success && scope.needsHistory) void syncHistory();
  }
}

function applyThreads() {
  if (!session?.received || chatRequest || Object.keys(session.pending).length) return;
  const scope = session;
  scope.chats = scope.received.sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt,
  );
  scope.received = null;
  const active = scope.chats.find((t) => t.id === scope.id);
  const resume =
    scope.first && !scope.id && !byId('ai-chat-input').value && !state.stagedReceipt && !currentVoice;
  scope.first = false;
  if (resume && scope.chats.length) {
    chooseThread(scope.chats[0]);
  } else if (scope.id && !active) {
    chooseThread(null);
    showToast('This conversation was deleted on another device.');
  } else {
    if (active && JSON.stringify(active.messages) !== JSON.stringify(state.aiMessages)) {
      state.aiMessages = active.messages;
      drawConversation();
    }
    renderThreads();
  }
}

function saveConversation() {
  if (!session) return;
  session.id ||= crypto.randomUUID();
  const messages = state.aiMessages.map(({ id, role, content }) => ({
    id,
    role,
    content: content.slice(0, 16000),
  }));
  const { id, chats } = session;
  const previous = chats.find((item) => item.id === id);
  session.chats = [
    { ...previous, id, messages, updatedAt: Date.now() },
    ...chats.filter((item) => item.id !== id),
  ];
  session.received = null;
  renderThreads();
  editThread(id, { messages });
}

function renderThreads() {
  if (!session) return;
  const choices = byId('threads');
  choices.replaceChildren(new Option('New chat', ''));
  for (const thread of session.chats) {
    const title = thread.messages.find((m) => m.role === 'user')?.content || 'Conversation';
    choices.add(new Option((thread.pinned ? '★ ' : '') + privacyText(title.slice(0, 54)), thread.id));
  }
  choices.value = session.id || '';
  const pin = byId('pin-chat');
  pin.hidden = !session.id;
  pin.textContent = session.chats.find((t) => t.id === session.id)?.pinned ? 'Unpin' : 'Pin';
}
function drawConversation() {
  const box = byId('ai-messages-box');
  box.replaceChildren();
  if (!state.aiMessages.length) appendAiMessage('assistant', 'How can I help you today?');
  state.aiMessages.forEach((m) => appendAiMessage(m.role === 'user' ? 'user' : 'assistant', m.content));
  box.scrollTo({ top: box.scrollHeight, behavior: 'instant' });
}
function chooseThread(thread) {
  endConversationAudio();
  resetSupportChat();
  session.first = false;
  session.id = thread?.id;
  state.aiMessages = thread?.messages || [];
  drawConversation();
  renderThreads();
}
byId('threads').onchange = (e) => chooseThread(session.chats.find((t) => t.id === e.target.value));
byId('new-chat').onclick = () => chooseThread(null);
byId('pin-chat').onclick = () => {
  const thread = session.chats.find((t) => t.id === session.id);
  if (!thread) return;
  thread.pinned = !thread.pinned;
  editThread(thread.id, { pinned: thread.pinned });
  renderThreads();
};
byId('clear-ai-chat-btn').onclick = () => {
  if (!confirm('Delete this conversation on your signed-in devices?')) return;
  if (session.id) {
    editThread(session.id, { deleted: true });
    session.chats = session.chats.filter((t) => t.id !== session.id);
  }
  chooseThread(null);
};

function privacyText(text) {
  return state.isMasked ? text.replace(/(?:GH[S₵]|₵)?\s*\d[\d,.]*/gi, ' ••••') : text;
}
function displayPrivacy() {
  const label = state.isMasked ? 'Show amounts' : 'Hide amounts';
  byId('privacy-btn').title = label;
  byId('privacy-btn').setAttribute('aria-label', label);
  byId('privacy-btn').setAttribute('aria-pressed', String(state.isMasked));
  byId('privacy-slash').style.display = state.isMasked ? '' : 'none';
  byId('ai-autospeak-toggle').disabled = state.isMasked;
  if (state.isMasked) byId('ai-autospeak-toggle').checked = false;
}
function toggleAppPrivacy() {
  if (!session) return;
  endConversationAudio();
  state.isMasked = !state.isMasked;
  localStorage.setItem('privacy-' + session.owner, JSON.stringify(state.isMasked));
  displayPrivacy();
  if (chatRequest) {
    chatRequest.abort();
    chatRequest = null;
    setChatBusy(false);
    showToast('Reply stopped. Check your ledger before resending.');
  }
  drawConversation();
  renderThreads();
  renderActiveView(state.currentView);
  updateActivity();
}
byId('privacy-btn').onclick = toggleAppPrivacy;

function addMessageTools(meta, text, role) {
  meta.append(
    action(
      'Reply',
      () => {
        const input = byId('ai-chat-input');
        input.value = '“' + privacyText(text.slice(0, 110)) + '” ' + input.value;
        input.focus();
      },
      'message-action',
    ),
  );
  if (role === 'assistant' && !state.isMasked) {
    meta.append(
      action(
        'Read aloud',
        () => {
          if (!state.isMasked) void speakWebReply(text);
        },
        'message-action',
      ),
    );
  }
}

async function streamAnswer(payload, controller) {
  const response = await apiFetch('/support/respond', {
    method: 'POST',
    signal: controller.signal,
    headers: { Accept: 'application/x-ndjson' },
    body: JSON.stringify(payload),
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '',
    preview = '',
    result;
  const bubble = byId('ai-typing-indicator')?.querySelector('.ai-msg-bubble');
  const box = byId('ai-messages-box');
  while (true) {
    const { value, done } = await reader.read();
    if (controller.signal.aborted) throw Error('Stopped');
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = done ? '' : lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line);
      if (typeof event.response === 'string') result = event;
      if (typeof event.delta === 'string') {
        preview = event.delta ? preview + event.delta : '';
        if (!bubble) continue;
        const follow = box.scrollHeight - box.scrollTop - box.clientHeight < 100;
        bubble.classList.remove('typing-bubble');
        bubble.textContent = privacyText(preview.split('[')[0]);
        if (follow) box.scrollTop = box.scrollHeight;
      }
    }
    if (done) break;
  }
  return result;
}
byId('stop-reply').onclick = () => {
  if (!chatRequest) return;
  chatRequest.stopped = true;
  chatRequest.abort();
};

// Load breakdowns only when the user opens a report or expands an insight.
let reportCache, weekCache;
function invalidateInsights() {
  reportCache = weekCache = null;
  const chart = byId('chat-chart');
  if (chart && session && state.currentView === 'parser') void openInsight(chart.dataset.topic);
}
function day(date) {
  return date.toISOString().slice(0, 10);
}
function categoryTotals(from, to) {
  return apiFetch(
    '/reports/categories?start_date=' + day(from) + '&end_date=' + day(to) + '&transaction_type=expense',
  );
}
function reports() {
  if (reportCache) return reportCache;
  const now = new Date();
  const year = now.getUTCFullYear(),
    month = now.getUTCMonth();
  const task = (reportCache = Promise.all([
    apiFetch('/reports/monthly?year=' + year + '&month=' + (month + 1)),
    categoryTotals(new Date(Date.UTC(year, month, 1)), new Date(Date.UTC(year, month + 1, 0))),
    apiFetch('/reports/trends?months=6'),
  ])
    .then(([monthlyReport, categoryReport, trendsReport]) => {
      if (reportCache === task) Object.assign(state, { monthlyReport, categoryReport, trendsReport });
      return trendsReport.months || trendsReport.trends || [];
    })
    .catch((error) => {
      if (reportCache === task) reportCache = null;
      throw error;
    }));
  return task;
}
async function showReports() {
  const scope = session;
  const task = reports();
  if (!state.monthlyReport) {
    for (const id of [
      'report-total-income',
      'report-total-expense',
      'report-net-savings',
      'report-savings-rate',
    ]) {
      if (byId(id)) byId(id).textContent = '…';
    }
  } else renderReportsView();
  try {
    await task;
    if (reportCache === task && scope === session && state.currentView === 'reports') renderReportsView();
  } catch {
    if (scope === session) showToast('Reports are unavailable. Try again when connected.', 'error');
  }
}

function weeklyExpenses() {
  if (weekCache) return weekCache;
  const today = new Date();
  const ago = (n) => new Date(today.getTime() - 86400000 * n);
  const monday = (today.getUTCDay() + 6) % 7;
  const task = (weekCache = Promise.all([
    categoryTotals(ago(monday), today),
    categoryTotals(ago(monday + 7), ago(7)),
  ])
    .then((periods) => {
      const totals = new Map();
      periods.forEach((p, i) =>
        p.categories.forEach((c) => {
          const name = c.category_name || c.name || 'Other';
          const values = totals.get(name) || [0, 0];
          values[i] += Number(c.amount ?? c.total ?? 0);
          totals.set(name, values);
        }),
      );
      return [...totals].map(([name, [a, b]]) => ({ name, a, b })).sort((x, y) => y.a - x.a);
    })
    .catch((error) => {
      if (weekCache === task) weekCache = null;
      throw error;
    }));
  return task;
}
const topics = {
  week: ['Week so far', 'This week', 'Same days last week', 'Where could I cut back this week?'],
  budgets: ['Monthly budgets', 'Spent', 'Limit', 'Which budget needs my attention?'],
  trends: ['Six-month cash flow', 'Income', 'Expenses', 'How has my saving changed over six months?'],
};
async function openInsight(topic) {
  const box = byId('ai-messages-box');
  byId('chat-chart')?.remove();
  const card = element('section', undefined, 'chart-card');
  card.id = 'chat-chart';
  card.dataset.topic = topic;
  const [title, a, b, prompt] = topics[topic];
  const header = element('header');
  const close = action('✕', () => card.remove());
  close.setAttribute('aria-label', 'Close chart');
  header.append(element('strong', title), close);
  const chart = element('div', 'Loading…');
  card.append(header, chart);
  box.append(card);
  const follow = () => {
    box.scrollTop = box.scrollHeight;
  };
  follow();
  if (state.isMasked) {
    chart.textContent = 'Show amounts to see the breakdown.';
    return;
  }
  try {
    let rows;
    if (topic === 'week') rows = await weeklyExpenses();
    if (topic === 'budgets')
      rows = state.budgets.map((item) => ({
        name: getBudgetCategoryName(item),
        a: getBudgetSpent(item),
        b: getBudgetLimit(item),
      }));
    if (topic === 'trends')
      rows = (await reports()).map((m) => ({
        name: m.month_label || m.year + '-' + String(m.month).padStart(2, '0'),
        a: Number(m.income ?? m.total_income ?? 0),
        b: Number(m.expense ?? m.total_expense ?? 0),
      }));
    if (!card.isConnected || state.isMasked) return;
    if (!rows.length || rows.every((r) => !r.a && !r.b)) {
      chart.textContent =
        topic === 'budgets'
          ? 'Add a monthly limit in Budgets to get started.'
          : 'No activity recorded for this period.';
      return;
    }
    const max = Math.max(...rows.flatMap((r) => [r.a, r.b]), 1);
    const legend = element('div', undefined, 'chart-key');
    legend.append(element('span', a), element('span', b));
    chart.replaceChildren(legend);
    for (const row of rows) {
      const details = element('details');
      const summary = element('summary');
      summary.append(element('span', row.name + ' · ' + formatCedi(row.a)));
      for (const value of [row.a, row.b]) {
        const bar = element('i');
        bar.style.width = (value / max) * 100 + '%';
        summary.append(bar);
      }
      details.append(
        summary,
        element(
          'p',
          a +
            ' ' +
            formatCedi(row.a) +
            ' · ' +
            b +
            ' ' +
            formatCedi(row.b) +
            ' · Difference ' +
            formatCedi(row.a - row.b, { showSign: true }),
        ),
      );
      chart.append(details);
    }
    chart.append(
      action(
        prompt,
        () => {
          byId('ai-chat-input').value = prompt;
          byId('ai-chat-input').focus();
        },
        'insight-chip',
      ),
    );
    follow();
  } catch {
    chart.replaceChildren(action('Couldn’t load this chart. Try again', () => openInsight(topic)));
  }
}
document
  .querySelectorAll('[data-insight]')
  .forEach((btn) => (btn.onclick = () => openInsight(btn.dataset.insight)));

const changes = [
  [
    'Pick up where you left off',
    'Signed-in chat and voice share text history across Android and web. Pin a conversation for quick access or delete it on all your devices.',
  ],
  [
    'Talk hands-free',
    'Start Voice in Support, then speak and pause. You can interrupt, mute the microphone or choose quiet replies.',
  ],
  [
    'Explore your spending',
    'Open This week, Budget check or Cash flow in Support. Select a bar for the numbers.',
  ],
  [
    'Hide amounts',
    'Use the eye or press M to hide amounts on this device. Exports and the fields you edit can still show amounts.',
  ],
  [
    'Stay up to date',
    'Active devices refresh after wallet, transaction and budget changes. The bell collects activity and reminders.',
  ],
  [
    'Android wallet sync',
    'Build 4 saves eligible confirmations securely on your phone and retries automatically after a connection or service failure.',
  ],
];
const releaseKey = 'web-2.2.0';
function activityEntries() {
  const today = day(new Date());
  const entries = [[releaseKey, 'What’s new', 'Voice, privacy and connected devices', 'changes']];
  for (const budget of state.budgets) {
    const limit = getBudgetLimit(budget);
    const used = limit ? Math.round((100 * getBudgetSpent(budget)) / limit) : 0;
    if (used >= (budget.alert_at_percent || 80)) {
      entries.push([
        'budget-' + budget.id + '-' + used,
        getBudgetCategoryName(budget),
        used + '% of the monthly budget used',
        'budgets',
      ]);
    }
  }
  if (state.latest?.length && !state.latest.some((t) => t.transaction_date.startsWith(today))) {
    entries.push([today, 'Daily reminder', 'Review today’s cash payments.', 'transactions']);
  }
  for (const t of state.latest || []) {
    entries.push([
      t.id,
      getTxnCategoryName(t),
      [t.transaction_date, t.transaction_type, formatCedi(t.amount)].join(' · '),
      'transactions',
    ]);
  }
  return entries;
}
function updateActivity(page) {
  if (!session) return;
  const dialog = byId('activity');
  const bell = byId('activity-btn');
  const key = 'activity-' + session.owner;
  const seen = new Set(stored(key, []));
  const rows = byId('activity-rows');
  const entries = activityEntries();
  const mark = (ids) => {
    ids.forEach((id) => seen.add(id));
    localStorage.setItem(key, JSON.stringify([...seen].slice(-250)));
    updateActivity();
  };
  const count = entries.filter(([id]) => !seen.has(id)).length;
  bell.classList.toggle('unread', count > 0);
  bell.title = count ? count + ' unread notifications' : 'Notifications';
  bell.setAttribute('aria-label', bell.title);
  if (!page && !dialog.open) return;
  if (page) dialog.dataset.page = page;
  const notes = dialog.dataset.page === 'changes';
  byId('activity-heading').textContent = notes ? 'What’s new' : 'Notifications';
  rows.replaceChildren();
  if (notes) {
    rows.append(action('← Notifications', () => updateActivity('alerts'), 'insight-chip'));
    for (const [title, description] of changes) {
      const item = element('article');
      item.append(element('strong', title), element('p', description));
      rows.append(item);
    }
  } else {
    if (count) rows.append(action('Mark all as read', () => mark(entries.map((e) => e[0])), 'insight-chip'));
    for (const [id, title, description, target] of entries) {
      const item = action(
        '',
        () => {
          mark([id]);
          if (target === 'changes') updateActivity('changes');
          else {
            dialog.close();
            navigateToView(target);
          }
        },
        seen.has(id) ? 'activity-row' : 'activity-row unread',
      );
      item.append(element('strong', title), element('p', description));
      rows.append(item);
    }
  }
  if (!dialog.open) {
    endConversationAudio();
    dialog.showModal();
  }
}
byId('activity-btn').onclick = () => updateActivity('alerts');
byId('release-notes').onclick = () => updateActivity('changes');
byId('activity-close').onclick = () => byId('activity').close();
