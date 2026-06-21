// options.js
'use strict';

var MT_LABEL = { prefix: 'starts with', exact: 'exact', contains: 'contains', wildcard: 'wildcard' };
var DEFAULT_SETTINGS = { enabled: true, closeDelayMs: 0 };

var $ = function (id) { return document.getElementById(id); };
var state = { rules: [], settings: Object.assign({}, DEFAULT_SETTINGS), stats: { total: 0, perRule: {} } };

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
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

var toastTimer = null;
function toast(msg) {
  var t = $('toast');
  t.textContent = msg; t.hidden = false;
  requestAnimationFrame(function () { t.classList.add('show'); });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () {
    t.classList.remove('show');
    setTimeout(function () { t.hidden = true; }, 220);
  }, 2400);
}

function render() {
  $('led').classList.toggle('off', !state.settings.enabled);
  $('ruleCount').textContent = String(state.rules.length);
  $('totalClosed').textContent = String(state.stats.total || 0);

  var ul = $('ovw');
  ul.innerHTML = '';
  $('oEmpty').hidden = state.rules.length > 0;

  state.rules.forEach(function (r) {
    var name = r.label && r.label.trim() ? r.label.trim() : deriveName(r.pattern);
    var closed = (state.stats.perRule && state.stats.perRule[r.id]) || 0;
    var li = document.createElement('li');
    if (r.enabled === false) li.className = 'off';
    li.innerHTML =
      '<div style="min-width:0">' +
        '<div class="nm">' + escapeHtml(name) + (r.enabled === false ? ' · off' : '') + '</div>' +
        '<div class="pt">' + escapeHtml(r.pattern) + '</div>' +
      '</div>' +
      '<div class="rt">' + escapeHtml(MT_LABEL[r.matchType] || 'starts with') + ' · closed <b>' + closed + '</b></div>';
    ul.appendChild(li);
  });
}

function exportRules() {
  var payload = {
    app: 'auto-close', version: 1, exportedAt: new Date().toISOString(),
    rules: state.rules, settings: state.settings
  };
  var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url; a.download = 'auto-close-rules.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  toast('Exported ' + state.rules.length + (state.rules.length === 1 ? ' rule' : ' rules'));
}

function importRules(file) {
  var reader = new FileReader();
  reader.onload = async function () {
    try {
      var data = JSON.parse(reader.result);
      var incoming = Array.isArray(data) ? data : (data && data.rules);
      if (!Array.isArray(incoming)) { toast('That file has no rules'); return; }

      var seen = {};
      state.rules.forEach(function (r) { seen[(r.matchType || 'prefix') + '\u0000' + r.pattern] = true; });
      var added = 0;
      incoming.forEach(function (r) {
        if (!r || !r.pattern) return;
        var key = (r.matchType || 'prefix') + '\u0000' + r.pattern;
        if (seen[key]) return;
        seen[key] = true; added++;
        state.rules.push({
          id: crypto.randomUUID ? crypto.randomUUID() : 'r' + Date.now() + Math.random().toString(16).slice(2),
          label: typeof r.label === 'string' ? r.label : '',
          pattern: String(r.pattern),
          matchType: MT_LABEL[r.matchType] ? r.matchType : 'prefix',
          caseSensitive: !!r.caseSensitive,
          enabled: r.enabled !== false
        });
      });

      await chrome.storage.sync.set({ rules: state.rules });
      render();
      toast(added ? 'Imported ' + added + (added === 1 ? ' rule' : ' rules') : 'Nothing new to import');
      if (added) chrome.runtime.sendMessage({ type: 'rescan' }, function () { void chrome.runtime.lastError; });
    } catch (e) { toast('Could not read that file'); }
  };
  reader.readAsText(file);
}

chrome.storage.onChanged.addListener(function (changes, area) {
  if (area === 'sync') {
    if (changes.rules) state.rules = Array.isArray(changes.rules.newValue) ? changes.rules.newValue : [];
    if (changes.settings) state.settings = Object.assign({}, DEFAULT_SETTINGS, changes.settings.newValue || {});
    render();
  }
  if (area === 'local' && changes.stats) { state.stats = changes.stats.newValue || state.stats; render(); }
});

async function init() {
  var sync = await chrome.storage.sync.get(['rules', 'settings']);
  state.rules = Array.isArray(sync.rules) ? sync.rules : [];
  state.settings = Object.assign({}, DEFAULT_SETTINGS, sync.settings || {});
  var local = await chrome.storage.local.get('stats');
  state.stats = local.stats || { total: 0, perRule: {} };

  $('exportBtn').addEventListener('click', exportRules);
  $('importBtn').addEventListener('click', function () { $('importFile').click(); });
  $('importFile').addEventListener('change', function () {
    if (this.files && this.files[0]) importRules(this.files[0]);
    this.value = '';
  });

  render();
}

document.addEventListener('DOMContentLoaded', init);
