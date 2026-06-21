// background.js — MV3 service worker (classic worker so importScripts works).
importScripts('match.js');

var DEFAULT_SETTINGS = { enabled: true, closeDelayMs: 0 };

// In-memory cache. The worker can be torn down at any time, so we lazily
// reload from storage and keep the cache fresh via storage.onChanged.
var cache = null;

async function loadState() {
  var data = await chrome.storage.sync.get(['rules', 'settings']);
  cache = {
    rules: Array.isArray(data.rules) ? data.rules : [],
    settings: Object.assign({}, DEFAULT_SETTINGS, data.settings || {})
  };
  return cache;
}

async function getState() {
  if (!cache) await loadState();
  return cache;
}

chrome.storage.onChanged.addListener(function (changes, area) {
  if (area !== 'sync' || !cache) return;
  if (changes.rules) cache.rules = Array.isArray(changes.rules.newValue) ? changes.rules.newValue : [];
  if (changes.settings) cache.settings = Object.assign({}, DEFAULT_SETTINGS, changes.settings.newValue || {});
});

// Tally closes in local storage. This fires on every auto-close, and sync
// storage has an ~1,800 writes/hour ceiling — local has no such limit and
// doesn't need to travel between machines.
async function recordClose(ruleId) {
  var got = await chrome.storage.local.get('stats');
  var s = got.stats || { total: 0, perRule: {}, lastClosedAt: 0 };
  s.total = (s.total || 0) + 1;
  s.perRule = s.perRule || {};
  s.perRule[ruleId] = (s.perRule[ruleId] || 0) + 1;
  s.lastClosedAt = Date.now();
  await chrome.storage.local.set({ stats: s });
}

function closeTab(tabId) {
  return chrome.tabs.remove(tabId).catch(function () { /* tab already gone */ });
}

async function maybeClose(tabId, url) {
  if (!url || tabId == null) return;
  var state = await getState();
  if (!state.settings.enabled) return;

  var rule = AutoCloseMatch.firstMatch(url, state.rules);
  if (!rule) return;

  var delay = Math.max(0, Number(state.settings.closeDelayMs) || 0);
  if (delay > 0) {
    setTimeout(function () { closeTab(tabId); }, delay);
  } else {
    closeTab(tabId);
  }
  recordClose(rule.id);
}

// A tab gets the freshest URL either from changeInfo.url (set while loading,
// including each redirect hop) or from tab.url once it reports complete.
chrome.tabs.onUpdated.addListener(function (tabId, changeInfo, tab) {
  var url = changeInfo.url || (changeInfo.status ? tab && tab.url : null);
  if (url) maybeClose(tabId, url);
});

// Popup talks to us here.
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg) return;

  // Close any currently-open tabs that match the current ruleset. Called
  // right after a rule is added/enabled so the page you're sitting on closes
  // immediately rather than only on its next appearance.
  if (msg.type === 'rescan') {
    (async function () {
      var state = await getState();
      if (!state.settings.enabled) { sendResponse({ closed: 0 }); return; }
      var tabs = await chrome.tabs.query({});
      var closed = 0;
      for (var i = 0; i < tabs.length; i++) {
        var t = tabs[i];
        if (!t.url || t.id == null) continue;
        var rule = AutoCloseMatch.firstMatch(t.url, state.rules);
        if (rule) {
          try { await chrome.tabs.remove(t.id); closed++; recordClose(rule.id); } catch (e) {}
        }
      }
      sendResponse({ closed: closed });
    })();
    return true; // keep the message channel open for the async reply
  }

  if (msg.type === 'reload') {
    loadState().then(function () { sendResponse({ ok: true }); });
    return true;
  }
});

chrome.runtime.onInstalled.addListener(function () { loadState(); });
chrome.runtime.onStartup.addListener(function () { loadState(); });
