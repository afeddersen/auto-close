// popup.js
'use strict';

var M = self.AutoCloseMatch;

var DEFAULT_SETTINGS = { enabled: true, closeDelayMs: 0 };
var MT_LABEL = { prefix: 'starts with', exact: 'exact', contains: 'contains', wildcard: 'wildcard' };
var MT_HINT = {
  prefix:   'Closes tabs whose URL begins with this text. Best for pages that tack on changing query strings (?code=…).',
  exact:    'Closes only when the URL matches this character-for-character.',
  contains: 'Closes when this text appears anywhere in the URL.',
  wildcard: 'Use * to stand in for anything. e.g. https://*.google.com/*/auth_success'
};
// Patterns broad enough to close almost everything — blocked from saving.
var HARD_BLOCK = new Set(['', '*', '/', 'http', 'https', 'http://', 'https://',
  'http://*', 'https://*', '*://*/*', 'http://*/*', 'https://*/*', 'http*', '*://*']);

// ---- state ----
var state = {
  rules: [],
  settings: Object.assign({}, DEFAULT_SETTINGS),
  stats: { total: 0, perRule: {} },
  currentTab: null,
  tabUrls: [],
  editingId: null,
  draftMatchType: 'prefix'
};

// ---- dom ----
var $ = function (id) { return document.getElementById(id); };
var el = {
  led: $('led'), master: $('master'), masterTxt: $('masterTxt'),
  totalClosed: $('totalClosed'), ruleCount: $('ruleCount'),
  capture: $('capture'), capUrl: $('capUrl'), addCurrent: $('addCurrent'),
  editor: $('editor'), edTitle: $('edTitle'), edClose: $('edClose'),
  pattern: $('pattern'), seg: $('seg'), mtHint: $('mtHint'),
  label: $('label'), caseSensitive: $('caseSensitive'), preview: $('preview'),
  edCancel: $('edCancel'), edSave: $('edSave'),
  addBlank: $('addBlank'), ruleList: $('ruleList'), empty: $('empty'),
  backupBtn: $('backupBtn'),
  delay: $('delay'), toast: $('toast')
};

// ---- storage helpers ----
function getSync() { return chrome.storage.sync.get(['rules', 'settings']); }
function setRules(rules) { return chrome.storage.sync.set({ rules: rules }); }
function setSettings(s) { return chrome.storage.sync.set({ settings: s }); }
function getStats() { return chrome.storage.local.get('stats'); }
function setStats(s) { return chrome.storage.local.set({ stats: s }); }

// ---- utils ----
function basePattern(url) {
  try { var u = new URL(url); return u.origin + u.pathname; }
  catch (e) { return String(url || '').split('#')[0].split('?')[0]; }
}
function deriveName(pattern) {
  try {
    var u = new URL(pattern);
    var seg = u.pathname.split('/').filter(Boolean).pop();
    return seg || u.hostname;
  } catch (e) {}
  var cleaned = String(pattern).replace(/^https?:\/\//, '').replace(/[*?].*$/, '');
  var parts = cleaned.split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : String(pattern).slice(0, 28);
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
var toastTimer = null;
function toast(msg) {
  el.toast.textContent = msg;
  el.toast.hidden = false;
  requestAnimationFrame(function () { el.toast.classList.add('show'); });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () {
    el.toast.classList.remove('show');
    setTimeout(function () { el.toast.hidden = true; }, 220);
  }, 2200);
}

// ---- tabs ----
async function refreshTabs() {
  try {
    var active = await chrome.tabs.query({ active: true, currentWindow: true });
    state.currentTab = active && active[0] ? active[0] : null;
  } catch (e) { state.currentTab = null; }
  try {
    var all = await chrome.tabs.query({});
    state.tabUrls = all.map(function (t) { return t.url; }).filter(Boolean);
  } catch (e) { state.tabUrls = []; }
  el.capUrl.textContent = state.currentTab && state.currentTab.url ? state.currentTab.url : 'No active tab';
  el.addCurrent.disabled = !(state.currentTab && /^https?:/.test(state.currentTab.url || ''));
}

// ---- render ----
function renderHeader() {
  var on = !!state.settings.enabled;
  el.master.setAttribute('aria-checked', String(on));
  el.masterTxt.textContent = on ? 'On' : 'Off';
  el.led.classList.toggle('off', !on);
}
function renderStats(bump) {
  el.ruleCount.textContent = String(state.rules.length);
  var prev = el.totalClosed.textContent;
  el.totalClosed.textContent = String(state.stats.total || 0);
  if (bump && prev !== el.totalClosed.textContent) {
    el.totalClosed.classList.remove('bump');
    void el.totalClosed.offsetWidth;
    el.totalClosed.classList.add('bump');
  }
}
function renderRules() {
  el.ruleList.innerHTML = '';
  el.empty.hidden = state.rules.length > 0;

  state.rules.forEach(function (r) {
    var li = document.createElement('li');
    li.className = 'rule' + (r.enabled === false ? ' disabled' : '');
    var name = r.label && r.label.trim() ? r.label.trim() : deriveName(r.pattern);
    var closed = (state.stats.perRule && state.stats.perRule[r.id]) || 0;

    li.innerHTML =
      '<div class="rule-main">' +
        '<div class="rule-name">' + escapeHtml(name) + '</div>' +
        '<div class="rule-pattern">' + escapeHtml(r.pattern) + '</div>' +
        '<div class="rule-meta">' +
          '<span class="badge">' + escapeHtml(MT_LABEL[r.matchType] || 'starts with') + '</span>' +
          (r.caseSensitive ? '<span class="badge">Aa</span>' : '') +
          '<span class="closed-n">closed <b>' + closed + '</b></span>' +
        '</div>' +
      '</div>' +
      '<div class="rule-side">' +
        '<button class="toggle" role="switch" aria-checked="' + (r.enabled === false ? 'false' : 'true') +
          '" data-action="toggle" data-id="' + r.id + '" title="Enable / disable">' +
          '<span class="track sm"><span class="thumb"></span></span></button>' +
        '<button class="icon-btn" data-action="edit" data-id="' + r.id + '" aria-label="Edit rule">✎</button>' +
        '<button class="icon-btn del" data-action="delete" data-id="' + r.id + '" aria-label="Delete rule">🗑</button>' +
      '</div>';
    el.ruleList.appendChild(li);
  });
}
function renderAll(bump) { renderHeader(); renderStats(bump); renderRules(); }

// ---- editor ----
function setSeg(mt) {
  state.draftMatchType = mt;
  Array.prototype.forEach.call(el.seg.children, function (b) {
    b.setAttribute('aria-checked', String(b.dataset.mt === mt));
  });
  el.mtHint.textContent = MT_HINT[mt] || '';
}
function draftRule() {
  return {
    pattern: el.pattern.value.trim(),
    matchType: state.draftMatchType,
    caseSensitive: el.caseSensitive.checked,
    enabled: true
  };
}
function updatePreview() {
  var d = draftRule();
  var pat = d.pattern;
  var blocked = HARD_BLOCK.has(pat) || HARD_BLOCK.has(pat.toLowerCase());

  el.edSave.disabled = pat === '' || blocked;

  if (pat === '') { el.preview.hidden = true; return; }
  el.preview.hidden = false;

  if (blocked) {
    el.preview.className = 'preview warn';
    el.preview.innerHTML =
      '<div class="pv-row"><span class="pv-dot">●</span><span>That pattern would close almost every tab. Make it more specific.</span></div>';
    return;
  }

  var matchesCurrent = state.currentTab && M.ruleMatches(state.currentTab.url, d);
  var count = state.tabUrls.filter(function (u) { return M.ruleMatches(u, d); }).length;
  var total = state.tabUrls.length;
  var broad = (count >= 8) || (total > 2 && count === total);

  var cls = broad ? 'warn' : (matchesCurrent || count > 0 ? 'match' : 'none');
  el.preview.className = 'preview ' + cls;

  var line1 = matchesCurrent
    ? 'Matches the current tab — it will close.'
    : (count > 0 ? 'Doesn\u2019t match the current tab.' : 'No open tab matches this yet.');

  var countTxt = '';
  if (count > 0) {
    countTxt = '<div class="pv-count">' + (broad ? '\u26a0\ufe0f ' : '') +
      'Would close <b>' + count + '</b> of your <b>' + total + '</b> open tabs right now.</div>';
  }

  el.preview.innerHTML =
    '<div class="pv-row"><span class="pv-dot">' + (cls === 'none' ? '○' : '●') + '</span><span>' +
    escapeHtml(line1) + '</span></div>' + countTxt;
}

function openEditor(rule) {
  state.editingId = rule ? rule.id : null;
  el.edTitle.textContent = rule ? 'Edit rule' : 'New rule';

  if (rule) {
    el.pattern.value = rule.pattern || '';
    el.label.value = rule.label || '';
    el.caseSensitive.checked = !!rule.caseSensitive;
    setSeg(rule.matchType || 'prefix');
  } else {
    var pre = state.currentTab ? basePattern(state.currentTab.url) : '';
    el.pattern.value = pre;
    el.label.value = pre ? deriveName(pre) : '';
    el.caseSensitive.checked = false;
    setSeg('prefix');
  }

  el.capture.hidden = true;
  el.editor.hidden = false;
  updatePreview();
  el.pattern.focus();
  var v = el.pattern.value; el.pattern.value = ''; el.pattern.value = v; // cursor to end
}
function closeEditor() {
  el.editor.hidden = true;
  el.capture.hidden = false;
  state.editingId = null;
  el.pattern.value = ''; el.label.value = ''; el.caseSensitive.checked = false;
}

async function saveRule() {
  var d = draftRule();
  if (!d.pattern || HARD_BLOCK.has(d.pattern) || HARD_BLOCK.has(d.pattern.toLowerCase())) return;

  var rule = {
    id: state.editingId || (crypto.randomUUID ? crypto.randomUUID() : 'r' + Date.now() + Math.random().toString(16).slice(2)),
    label: el.label.value.trim(),
    pattern: d.pattern,
    matchType: d.matchType,
    caseSensitive: d.caseSensitive,
    enabled: true
  };

  var idx = state.rules.findIndex(function (r) { return r.id === rule.id; });
  if (idx >= 0) { rule.enabled = state.rules[idx].enabled !== false; state.rules[idx] = rule; }
  else state.rules.push(rule);

  try {
    await setRules(state.rules);
  } catch (e) {
    toast('Could not save — storage is full');
    return;
  }
  closeEditor();
  renderAll();
  var res = await rescan();
  toast(idx >= 0 ? 'Rule updated' : (res && res.closed ? 'Saved · closed ' + res.closed + (res.closed === 1 ? ' tab' : ' tabs') : 'Rule saved'));
  await refreshTabs();
}

function rescan() {
  return new Promise(function (resolve) {
    chrome.runtime.sendMessage({ type: 'rescan' }, function (res) {
      void chrome.runtime.lastError; // swallow if worker asleep
      resolve(res || { closed: 0 });
    });
  });
}

// ---- rule actions ----
async function toggleRule(id) {
  var r = state.rules.find(function (x) { return x.id === id; });
  if (!r) return;
  r.enabled = r.enabled === false ? true : false;
  await setRules(state.rules);
  renderRules();
  if (r.enabled) { var res = await rescan(); if (res && res.closed) { toast('Closed ' + res.closed + (res.closed === 1 ? ' tab' : ' tabs')); await refreshTabs(); } }
}
async function deleteRule(id) {
  state.rules = state.rules.filter(function (x) { return x.id !== id; });
  if (state.stats.perRule && state.stats.perRule[id] != null) {
    delete state.stats.perRule[id];
    setStats(state.stats);
  }
  if (state.editingId === id) closeEditor();
  await setRules(state.rules);
  renderAll();
  toast('Rule deleted');
}

// ---- master + delay ----
async function toggleMaster() {
  state.settings.enabled = !state.settings.enabled;
  await setSettings(state.settings);
  renderHeader();
  if (state.settings.enabled) {
    var res = await rescan();
    toast(res && res.closed ? 'Armed · closed ' + res.closed + (res.closed === 1 ? ' tab' : ' tabs') : 'Auto-close is on');
    await refreshTabs();
  } else {
    toast('Auto-close is off');
  }
}
async function changeDelay() {
  state.settings.closeDelayMs = Number(el.delay.value) || 0;
  await setSettings(state.settings);
}

// ---- live storage updates (background closes a tab while popup is open) ----
chrome.storage.onChanged.addListener(function (changes, area) {
  if (area === 'local' && changes.stats) {
    state.stats = changes.stats.newValue || state.stats;
    renderStats(true);
    renderRules();
  }
  if (area === 'sync') {
    if (changes.rules) { state.rules = Array.isArray(changes.rules.newValue) ? changes.rules.newValue : []; renderAll(); }
    if (changes.settings) { state.settings = Object.assign({}, DEFAULT_SETTINGS, changes.settings.newValue || {}); renderHeader(); }
  }
});

// ---- wiring ----
function wire() {
  el.master.addEventListener('click', toggleMaster);
  el.addCurrent.addEventListener('click', function () { openEditor(null); });
  el.addBlank.addEventListener('click', function () {
    state.currentTab = null; // blank means blank
    openEditor(null);
    refreshTabs();
  });
  el.edClose.addEventListener('click', closeEditor);
  el.edCancel.addEventListener('click', closeEditor);
  el.edSave.addEventListener('click', saveRule);

  el.seg.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-mt]');
    if (!b) return;
    setSeg(b.dataset.mt);
    updatePreview();
  });

  var t;
  el.pattern.addEventListener('input', function () { clearTimeout(t); t = setTimeout(updatePreview, 90); });
  el.label.addEventListener('input', function () {});
  el.caseSensitive.addEventListener('change', updatePreview);

  el.editor.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { e.preventDefault(); closeEditor(); }
    else if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); if (!el.edSave.disabled) saveRule(); }
  });

  el.ruleList.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-action]');
    if (!b) return;
    var id = b.dataset.id;
    if (b.dataset.action === 'toggle') toggleRule(id);
    else if (b.dataset.action === 'edit') { var r = state.rules.find(function (x) { return x.id === id; }); if (r) openEditor(r); }
    else if (b.dataset.action === 'delete') deleteRule(id);
  });

  el.delay.addEventListener('change', changeDelay);
  el.backupBtn.addEventListener('click', function () {
    if (chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
    else window.open(chrome.runtime.getURL('options.html'));
  });
}

// ---- init ----
async function init() {
  var sync = await getSync();
  state.rules = Array.isArray(sync.rules) ? sync.rules : [];
  state.settings = Object.assign({}, DEFAULT_SETTINGS, sync.settings || {});
  var st = await getStats();
  state.stats = st.stats || { total: 0, perRule: {} };

  el.delay.value = String(state.settings.closeDelayMs || 0);
  wire();
  await refreshTabs();
  renderAll();
  setSeg('prefix');
}

document.addEventListener('DOMContentLoaded', init);
