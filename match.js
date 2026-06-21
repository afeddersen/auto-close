// match.js
// Shared matching logic. Loaded by the service worker via importScripts()
// and by the popup via a <script> tag. Keeping it in one place means the
// "what will this rule catch?" preview in the popup uses the exact same
// logic the background uses to actually close tabs — no drift.

(function (root) {
  function normalize(s, caseSensitive) {
    return caseSensitive ? s : String(s).toLowerCase();
  }

  // Convert a glob ("*" wildcards) into an anchored RegExp. All other regex
  // metacharacters are escaped so a pattern like "a.b/c?d" is treated literally.
  function wildcardToRegExp(pattern) {
    var escaped = String(pattern).replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('^' + escaped.replace(/\*/g, '.*') + '$');
  }

  function ruleMatches(url, rule) {
    if (!url || !rule || !rule.pattern) return false;
    var cs = !!rule.caseSensitive;
    var u = normalize(url, cs);
    var p = normalize(rule.pattern, cs);

    switch (rule.matchType) {
      case 'exact':
        return u === p;
      case 'contains':
        return u.indexOf(p) !== -1;
      case 'wildcard':
        try { return wildcardToRegExp(p).test(u); }
        catch (e) { return false; }
      case 'prefix':
      default:
        return u.indexOf(p) === 0;
    }
  }

  // Returns the first enabled rule that matches, or null.
  function firstMatch(url, rules) {
    if (!Array.isArray(rules)) return null;
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (r && r.enabled !== false && ruleMatches(url, r)) return r;
    }
    return null;
  }

  root.AutoCloseMatch = { ruleMatches: ruleMatches, firstMatch: firstMatch, wildcardToRegExp: wildcardToRegExp };
})(typeof self !== 'undefined' ? self : this);
