// Scripts injected into pages. Plain functions here are stringified with
// toString() and evaluated in the page, so they may only use page globals,
// the closure-local __bb helpers and their own arguments.


export const EXTRACT_READABLE_TEXT = `
  (function () {
    const ct = (document.contentType || '').toLowerCase();
    if (ct && !ct.includes('html') && !ct.includes('xml') && !ct.includes('text/plain')) {
      return { error: 'Page content type is ' + ct + ' (not HTML).' };
    }
    if (!document.body) {
      return { error: 'Document has no body to read.' };
    }
    // Read innerText off the LIVE document, not a clone. innerText is defined in
    // terms of rendered output, so on a detached clone (which is never rendered)
    // it silently degrades to textContent: every word boundary collapses
    // ("Sign inRegisterPricing") and display:none content — mega-menus, cookie
    // banners, unrendered SPA routes — gets pulled in. Reading the live node
    // fixes both, and makes the old script/style/noscript stripping redundant:
    // those aren't rendered, so innerText already skips them. Nothing is
    // mutated, so the user's page is untouched.
    // Prefer the main content, but not when it is a sliver of the page: forms,
    // results and sidebars often live outside <main>, and reading only it hid
    // them from the agent.
    const tidy = (el) => (el.innerText || el.textContent || '').replace(/\\n{3,}/g, '\\n\\n').trim();
    const main = document.querySelector('main, article, [role="main"]');
    let text = main ? tidy(main) : '';
    if (text.length < 600) text = tidy(document.body);
    if (!text) {
      return { error: 'Page is empty or rendered entirely client-side.' };
    }
    // Long pages are cut; the model is told so it can scroll or extract.
    return {
      text: text.length > 30_000 ? text.slice(0, 30_000) + '\\n… [page text continues — scroll and read again, or use extract]' : text,
    };
  })();
`;

// The same, as a bare expression for evalPage (no trailing semicolon).
export const READABLE_TEXT_EXPR = EXTRACT_READABLE_TEXT.trim().replace(/;$/, '');

export const EXTRACT_STRUCTURED = `
  (function () {
    const headings = Array.from(document.querySelectorAll('h1,h2,h3'))
      .slice(0, 50)
      .map((h) => ({ level: h.tagName, text: (h.innerText || '').trim() }));
    const links = Array.from(document.querySelectorAll('a[href]'))
      .slice(0, 200)
      .map((a) => ({ text: (a.innerText || '').trim().slice(0, 120), href: a.href }));
    const tables = Array.from(document.querySelectorAll('table'))
      .slice(0, 10)
      .map((t) => Array.from(t.rows).slice(0, 50).map((r) => Array.from(r.cells).map((c) => (c.innerText || '').trim())));
    return { url: location.href, title: document.title, headings, links, tables };
  })();
`;

export const LIST_LINKS = `
  (function () {
    const out = [];
    const seen = new Set();
    // A search engine's navigation, account and advertising links aren't
    // organic sources. Limit search-page discovery to result headings,
    // including Bing's tracked links, whose destination browserSearch decodes.
    const bingSearch = /(^|\\.)bing\\.com$/.test(location.hostname) && location.pathname === '/search';
    const startpageSearch = /(^|\\.)startpage\\.com$/.test(location.hostname) && /^\\/(?:do|sp)\\/search/.test(location.pathname);
    const selector = bingSearch
      ? '#b_results h2 a[href], #b_results [role="heading"] a[href], #b_results a[href]:has(h2)'
      : startpageSearch
        // .w-gl is the desktop layout, .w-bg the phone layout (iPhone and Android web views).
        ? '.w-gl .result a.result-title[href], .w-bg .result a.result-title[href]'
        : 'a[href]';
    for (const a of Array.from(document.querySelectorAll(selector))) {
      // Skip links the user cannot see and non-navigational hrefs, so the
      // model isn't handed a mega-menu it can't act on.
      const href = a.href;
      if (!href || !/^https?:/i.test(href)) continue;
      if (seen.has(href)) continue;
      if (bingSearch && a.closest('.b_ad, .b_adTop, .b_adBottom, .b_ans, [aria-hidden="true"], [inert]')) continue;
      if (startpageSearch && a.closest('[aria-hidden="true"], [inert]')) continue;
      const style = getComputedStyle(a);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      // Inline/display:contents links can have no box even though their text
      // is painted. Check the text range before rejecting a visible result.
      const range = document.createRange();
      range.selectNodeContents(a);
      const rects = [...a.getClientRects(), ...range.getClientRects()];
      if (!rects.some((rect) => rect.width > 0 && rect.height > 0)) continue;
      seen.add(href);
      out.push({ text: (a.innerText || a.textContent || '').trim().slice(0, 120), href });
      if (out.length >= 200) break;
    }
    return out;
  })();
`;

export function QUERY_DOM_FN(selector: string): number {
  try {
    return document.querySelectorAll(selector).length;
  } catch {
    throw new Error(`Invalid CSS selector: ${selector}`);
  }
}

// In-page helpers, injected before every action. One place decides how an
// element is found — by a ref from find_elements ("@12"), a CSS selector, or
// its visible label — so click, type, select_option, find_elements and the
// consent check (inspectTarget) always agree on which element is meant.
//
// Everything walks shadow roots too: document.querySelector does not pierce
// shadow DOM, so on any web-component site (YouTube's ytd-*, Salesforce
// Lightning, most modern design systems) a plain query failed with "No
// element matched" even though the control was right there.
//
// Plain JS in a raw string (no `${}`). It defines a local `__bb` inside each
// evaluated script, never anything on window: helpers kept on the page's
// window could be replaced by the page itself — a hostile page defining its
// own "facts" to dodge the consent check, or a no-op field guard.
export const PAGE_HELPERS = String.raw`
var __bb = (function () {
  var api = {};
  var FIELD_SEL = 'input:not([type=hidden]), textarea, select, [contenteditable=""], [contenteditable="true"], [role=textbox], [role=combobox], [role=searchbox]';
  var ACTION_SEL = 'a[href], button, summary, label, input[type=submit], input[type=button], input[type=reset], input[type=image], input[type=checkbox], input[type=radio], [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=checkbox], [role=radio], [role=switch], [onclick]';

  api.DeepAll = function (selector) {
    var out = [];
    var walk = function (node) {
      if (!node) return;
      var found;
      try { found = node.querySelectorAll(selector); } catch (e) { return; }
      for (var i = 0; i < found.length; i++) out.push(found[i]);
      var hosts;
      try { hosts = node.querySelectorAll('*'); } catch (e) { return; }
      for (var j = 0; j < hosts.length; j++) if (hosts[j].shadowRoot) walk(hosts[j].shadowRoot);
    };
    walk(document);
    return out;
  };
  api.DeepQuery = function (selector) {
    var all = api.DeepAll(selector);
    return all.length ? all[0] : null;
  };

  var clean = function (s) { return String(s || '').replace(/\s+/g, ' ').trim(); };
  var visible = api.Visible = function (el) {
    var r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    var cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  var labelOf = api.Label = function (el) {
    var aria = el.getAttribute('aria-label');
    if (aria && clean(aria)) return clean(aria);
    var by = el.getAttribute('aria-labelledby');
    if (by) {
      var t = by.split(/\s+/).map(function (id) {
        var n = document.getElementById(id);
        return n ? n.innerText : '';
      }).join(' ');
      if (clean(t)) return clean(t);
    }
    if (el.labels && el.labels.length && clean(el.labels[0].innerText)) return clean(el.labels[0].innerText);
    var tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      var buttonish = tag === 'INPUT' && /^(submit|button|reset)$/i.test(el.type);
      return clean((buttonish && el.value) || el.placeholder || el.getAttribute('title') || el.name || el.id);
    }
    var img = el.querySelector && el.querySelector('img[alt]');
    return clean(el.innerText || el.textContent || el.getAttribute('title') || el.getAttribute('alt') || (img ? img.alt : ''));
  };

  var refSelector = function (target) {
    var m = /^\s*(?:@|ref\s*[:=#]?\s*)(\d+)\s*$/i.exec(target);
    return m ? '[data-bb-ref="' + m[1] + '"]' : null;
  };
  // A durable identity for an element: what it is (tag, role, accessible
  // name), where it sits (nearest landmark, position among its siblings) and
  // the attributes that rarely change. A ref remembers this fingerprint, so
  // after a re-render — when the original node is gone or a new one took its
  // place — the ref still finds the same control.
  var LANDMARK_SEL = 'main, nav, header, footer, aside, form, dialog, section[aria-label], section[aria-labelledby], [role=main], [role=navigation], [role=banner], [role=contentinfo], [role=complementary], [role=form], [role=dialog], [role=search], [role=region]';
  api.Fingerprint = function (el) {
    var land = el.parentElement && el.parentElement.closest ? el.parentElement.closest(LANDMARK_SEL) : null;
    var parent = el.parentElement;
    var index = parent ? Array.prototype.filter.call(parent.children, function (c) { return c.tagName === el.tagName; }).indexOf(el) : 0;
    return {
      tag: el.tagName,
      role: el.getAttribute('role') || '',
      name: labelOf(el).slice(0, 80).toLowerCase(),
      landmark: land ? (land.getAttribute('role') || land.tagName) + ':' + labelOf(land).slice(0, 30).toLowerCase() : '',
      index: index,
      id: el.id || '',
      attr: el.getAttribute('name') || '',
      type: el.getAttribute('type') || '',
      href: el.getAttribute('href') || '',
      placeholder: el.getAttribute('placeholder') || '',
    };
  };
  // How well an element matches a fingerprint. Tag and role must agree; the
  // accessible name must agree when the original had one.
  var fpScore = function (el, fp) {
    if (el.tagName !== fp.tag || (el.getAttribute('role') || '') !== fp.role) return -1;
    var now = api.Fingerprint(el);
    if (fp.name && now.name !== fp.name) return -1;
    var score = fp.name ? 4 : 0;
    ['id', 'attr', 'type', 'href', 'placeholder'].forEach(function (k) { if (fp[k] && now[k] === fp[k]) score += 3; });
    if (now.landmark === fp.landmark) score += 2;
    if (now.index === fp.index) score += 1;
    return score;
  };
  api.Refs = api.Refs || {};
  var byRef = function (target) {
    var sel = refSelector(target);
    if (!sel) return null;
    var n = sel.match(/"(\d+)"/)[1];
    var fp = api.Refs[n];
    var el = api.DeepQuery(sel);
    // Same node, still the same control: done.
    if (el && (!fp || fpScore(el, fp) >= 0)) return el;
    // Re-rendered (node replaced, or the number now sits on something else):
    // find the control by its fingerprint and move the ref onto it.
    if (fp) {
      if (el) el.removeAttribute('data-bb-ref');
      var best = null, bestScore = 0;
      api.DeepAll(fp.tag.toLowerCase()).forEach(function (c) {
        var sc = fpScore(c, fp) + (visible(c) ? 0.5 : 0);
        if (sc > bestScore) { best = c; bestScore = sc; }
      });
      // A name match alone, or two stable attributes, is enough to be sure.
      if (best && bestScore >= 3) {
        best.setAttribute('data-bb-ref', n);
        return best;
      }
    }
    throw new Error('No element matched ' + target.trim() + ' — it is no longer on the page and nothing like it was found. Call find_elements again.');
  };
  var bySelector = function (target) {
    try { return api.DeepQuery(target); } catch (e) { return null; }
  };
  var byText = function (target, selector, exactOnly) {
    var tl = clean(target).toLowerCase();
    var pool = api.DeepAll(selector);
    var vis = pool.filter(visible);
    if (vis.length) pool = vis;
    var part = null;
    for (var i = 0; i < pool.length; i++) {
      var l = labelOf(pool[i]).toLowerCase();
      if (!l) continue;
      if (l === tl) return pool[i];
      if (!part && l.indexOf(tl) !== -1) part = pool[i];
    }
    return exactOnly ? null : part;
  };
  // Order matters: a ref, then an element whose label IS the target, then a
  // CSS selector, then a label that contains it. Trying the selector first
  // turned "Details" or "Menu" into the <details> / <menu> element instead
  // of the button with that label.
  var resolve = function (target, selector) {
    return byRef(target) || byText(target, selector, true) || bySelector(target) || byText(target, selector, false);
  };
  var nearby = function (selector) {
    var seen = {};
    return api.DeepAll(selector).filter(visible).map(labelOf).filter(function (l) {
      if (!l || seen[l]) return false;
      seen[l] = true;
      return true;
    }).slice(0, 8).map(function (l) { return '"' + l.slice(0, 50) + '"'; }).join(', ');
  };

  api.FindClickable = function (target) {
    var el = resolve(target, ACTION_SEL) || byText(target, FIELD_SEL, false);
    if (!el) {
      var near = nearby(ACTION_SEL);
      throw new Error('No element matched: ' + target + (near ? '. Clickable things on the page include ' + near + '. Call find_elements for exact refs.' : '.'));
    }
    return el;
  };
  // The page's main writing surface: the largest visible editor. Word and
  // PowerPoint Online, Google Docs, email bodies — asked for as "the
  // document", "the editor", "the body", these have no label that says so.
  var EDITOR_SEL = '[contenteditable=""], [contenteditable="true"], [role=textbox], textarea';
  api.MainEditor = function () {
    var best = null, area = 0;
    api.DeepAll(EDITOR_SEL).filter(visible).forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (r.width * r.height > area) { area = r.width * r.height; best = el; }
    });
    return area > 20000 ? best : null;
  };
  api.FindField = function (target) {
    var el = resolve(target, FIELD_SEL);
    if (!el && /\b(document|doc|editor|body|page|canvas|writing|text area|content)\b/i.test(target)) el = api.MainEditor();
    if (!el) {
      // A <label> naming the field ("Email") stands in for its control.
      var label = byText(target, 'label');
      if (label) el = label.control || label.querySelector(FIELD_SEL);
    }
    if (!el) {
      var near = nearby(FIELD_SEL);
      throw new Error('No input matched: ' + target + (near ? '. Fields on the page include ' + near + '. Call find_elements for exact refs.' : '.'));
    }
    if (el.tagName === 'LABEL') el = el.control || el.querySelector(FIELD_SEL) || el;
    return el;
  };

  // A hard stop, independent of how the model named the field: a ref or a
  // selector carries none of the words the policy's name check looks for.
  api.GuardField = function (el) {
    var type = (el.getAttribute('type') || '').toLowerCase();
    var ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (type === 'password' || /cc-(number|csc|exp)|current-password|new-password|one-time-code/.test(ac)) {
      throw new Error('Typing into password, one-time-code or payment-card fields is blocked. Ask the user to fill that field in themselves.');
    }
  };

  api.Select = function (el, option) {
    if (el.tagName !== 'SELECT') {
      throw new Error('That element is not a <select> dropdown. Click it to open the menu, then click the option.');
    }
    var ol = clean(option).toLowerCase();
    var opts = Array.prototype.slice.call(el.options);
    var o = opts.filter(function (x) { return clean(x.text).toLowerCase() === ol; })[0] ||
      opts.filter(function (x) { return String(x.value).toLowerCase() === ol; })[0] ||
      opts.filter(function (x) { return clean(x.text).toLowerCase().indexOf(ol) !== -1; })[0];
    if (!o) {
      throw new Error('No option "' + option + '". The options are: ' + opts.slice(0, 25).map(function (x) { return clean(x.text); }).join(' | '));
    }
    window.__bbBeforeValues = window.__bbBeforeValues || new Map();
    if (!window.__bbBeforeValues.has(el)) window.__bbBeforeValues.set(el, String(el.value || ''));
    // The prototype setter, so React-style controlled selects see the change.
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, o.value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return clean(o.text);
  };

  // A form "carries the user's data" when it holds personal details: a
  // message box, an email, phone, password or a file. Search and filter forms
  // (keywords, agency, category, dates) do not, however many fields they have.
  var dataForm = function (form) {
    if (!form || form.getAttribute('role') === 'search') return false;
    var fields = Array.prototype.filter.call(form.elements || [], function (f) {
      return /^(INPUT|TEXTAREA|SELECT)$/.test(f.tagName) && !/^(hidden|submit|button|reset|image)$/i.test(f.type || '');
    });
    for (var i = 0; i < fields.length; i++) {
      if (fields[i].tagName === 'TEXTAREA' || /^(password|email|tel|file)$/i.test(fields[i].type || '')) return true;
    }
    return false;
  };
  // How = 'click', 'Enter' or 'Space'. Enter and Space on a focused button
  // press it exactly like a click; Enter in a text field also submits its
  // form. 'activates' says the gesture presses a control, so the policy can
  // judge that control's label ("Delete account") as it would a click.
  api.Facts = function (el, how) {
    var form = el.form || (el.closest && el.closest('form'));
    var tag = el.tagName;
    var type = (el.getAttribute('type') || '').toLowerCase();
    var role = el.getAttribute('role');
    var isSubmitControl = (tag === 'BUTTON' && (type === '' || type === 'submit')) ||
      (tag === 'INPUT' && (type === 'submit' || type === 'image'));
    var isPressable = tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || role === 'button' || role === 'link' ||
      (tag === 'INPUT' && /^(submit|image|button|reset)$/.test(type));
    var submits = false;
    if (form) {
      submits = isSubmitControl;
      if (how === 'Enter' && tag === 'INPUT' && !/^(checkbox|radio|button|reset|file|range|color|submit|image)$/.test(type)) submits = true;
    }
    return {
      label: labelOf(el).slice(0, 120),
      submitsForm: submits && dataForm(form),
      activates: how === 'click' || isPressable,
    };
  };
  api.Focused = function () {
    var el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el || document.body;
  };

  var describe = function (el, ref) {
    var tag = el.tagName;
    var role = el.getAttribute('role');
    var type = (el.getAttribute('type') || '').toLowerCase();
    var kind;
    if (tag === 'A') kind = 'link';
    else if (tag === 'BUTTON' || role === 'button' || (tag === 'INPUT' && /^(submit|button|reset|image)$/.test(type))) kind = 'button';
    else if (tag === 'SELECT') kind = 'select';
    else if (tag === 'TEXTAREA') kind = 'textarea';
    else if (tag === 'INPUT') kind = type === 'checkbox' || type === 'radio' ? type : 'input[' + (type || 'text') + ']';
    else if (el.isContentEditable) kind = 'editor';
    else kind = role || tag.toLowerCase();
    var s = '@' + ref + ' ' + kind + ' "' + labelOf(el).slice(0, 80) + '"';
    if (tag === 'SELECT') {
      var sel = el.selectedOptions && el.selectedOptions[0];
      s += ' = "' + clean(sel ? sel.text : '') + '" options: ' +
        Array.prototype.slice.call(el.options, 0, 20).map(function (o) { return clean(o.text); }).join(' | ');
    } else if ((tag === 'INPUT' && !/^(checkbox|radio|submit|button|reset|image|password)$/.test(type)) || tag === 'TEXTAREA') {
      // A password stays secret after "Show password" makes its field text.
      var secret = el.hasAttribute('data-bb-secret') || /(?:current|new)-password|one-time-code/.test(el.getAttribute('autocomplete') || '') ||
        /pass(?:word|code|wd)?|pwd|secret|pin\b/i.test((el.name || '') + ' ' + (el.id || ''));
      if (el.value) s += secret ? ' value="(hidden)"' : ' value="' + clean(el.value).slice(0, 60) + '"';
    }
    if (type === 'checkbox' || type === 'radio' || role === 'checkbox' || role === 'switch' || role === 'radio') {
      s += el.checked || el.getAttribute('aria-checked') === 'true' ? ' [checked]' : ' [unchecked]';
    }
    if (tag === 'A') {
      var h = el.getAttribute('href') || '';
      if (h && h.charAt(0) !== '#' && !/^javascript:/i.test(h)) s += ' -> ' + h.slice(0, 80);
    }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') s += ' [disabled]';
    if (el.getAttribute('aria-expanded')) s += ' [expanded=' + el.getAttribute('aria-expanded') + ']';
    return s;
  };

  // Tag every visible control with a stable ref and describe it, controls in
  // view first. Refs stick to their element, so a ref stays valid across calls
  // until the page replaces that element.
  api.FindElements = function (query) {
    var all = api.DeepAll(ACTION_SEL + ', ' + FIELD_SEL).filter(visible);
    var seen = new Set();
    var list = [];
    all.forEach(function (el) {
      if (seen.has(el)) return;
      seen.add(el);
      // A label is listed through its control rather than twice.
      if (el.tagName === 'LABEL' && el.control && visible(el.control)) return;
      list.push(el);
    });
    var inView = function (el) {
      var r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < innerHeight ? 0 : 1;
    };
    // Document editors first — on a page like Word Online hundreds of toolbar
    // buttons came before the one control that mattered and cut it off —
    // then whatever is in view.
    var isEditor = function (el) { return el.isContentEditable || el.tagName === 'TEXTAREA' || el.getAttribute('role') === 'textbox' ? 0 : 1; };
    list.sort(function (a, b) { return isEditor(a) - isEditor(b) || inView(a) - inView(b); });
    // Numbering continues from the highest ref this tab has handed out (the
    // browser keeps that count), so a number is never reused for a different
    // control even after the page dropped the old one.
    var seq = api.RefSeq || 0;
    var lines = [];
    var fps = {};
    var refOf = [];
    for (var i = 0; i < list.length && i < 400; i++) {
      var el = list[i];
      var ref = el.getAttribute('data-bb-ref');
      if (!ref || !/^\d+$/.test(ref)) {
        seq += 1;
        ref = String(seq);
        el.setAttribute('data-bb-ref', ref);
      }
      lines.push(describe(el, ref));
      refOf.push(ref);
      fps[ref] = api.Fingerprint(el);
    }
    var pick = function (idxs) {
      var out = { lines: [], fps: {}, seq: seq };
      idxs.forEach(function (i) { out.lines.push(lines[i]); out.fps[refOf[i]] = fps[refOf[i]]; });
      return out;
    };
    // The query is loose words ("contact form fields", "email input"), not a
    // phrase: rank by how many of its words each element mentions. If none
    // mention any, return everything rather than an empty list the model
    // would read as "this page has no controls".
    var words = clean(query).toLowerCase().split(/[^a-z0-9]+/).filter(function (w) { return w.length > 2; });
    if (words.length) {
      var scored = lines.map(function (line, idx) {
        var l = line.toLowerCase();
        var n = words.filter(function (w) { return l.indexOf(w) !== -1; }).length;
        return { line: line, n: n, idx: idx };
      }).filter(function (x) { return x.n > 0; });
      if (scored.length) {
        scored.sort(function (a, b) { return b.n - a.n || a.idx - b.idx; });
        return pick(scored.slice(0, 80).map(function (x) { return x.idx; }));
      }
    }
    var all80 = [];
    for (var k = 0; k < Math.min(80, lines.length); k++) all80.push(k);
    var res = pick(all80);
    if (lines.length > 80) res.lines.push('… ' + (lines.length - 80) + ' more here — call find_elements with a query to narrow');
    return res;
  };
  return api;
})();
`;

// A visible pointer for the agent's actions. The agent clicks and types through
// the DOM, which is invisible — the page just changes and the user has no idea
// what happened or where. This paints a cursor at the element, pulses a ring
// where the click lands, and briefly outlines the element it acted on, so the
// user can follow along on their own screen.
//
// Everything lives in a shadow root under a single host element so it cannot
// inherit or leak page CSS, is skipped by the agent's own readers (it is added
// after read_page runs, and carries aria-hidden), and can be torn down by
// removing one node.
export const AGENT_CURSOR = `
  window.__bbReduced = function () {
    return !!window.__bbReduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;
  };

  // The user's chosen browsing pace: relaxed, natural (default) or quick.
  window.__bbPaceFactor = function () {
    var pace = window.__bbPace;
    return pace === 'relaxed' ? 1.4 : pace === 'quick' ? 0.6 : 1;
  };

  // Move the visible pointer the way a hand moves a mouse: along a gentle arc,
  // speeding up and easing in, taking longer for longer trips (Fitts's law),
  // and on a long trip running a hair past the target before settling on it.
  // This is only the picture the user watches; it changes nothing on the page.
  // Returns how long the trip takes, in milliseconds.
  window.__bbGlide = function (ptr, x, y) {
    var from = window.__bbPtrPos || { x: x, y: y };
    cancelAnimationFrame(window.__bbGlideFrame);
    var place = function (px, py) {
      ptr.style.transform = 'translate(' + px + 'px,' + py + 'px)';
      window.__bbPtrPos = { x: px, y: py };
    };
    var dx = x - from.x, dy = y - from.y;
    var dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 2 || window.__bbReduced() || document.hidden) {
      place(x, y);
      window.__bbGlideEnd = Date.now();
      return 0;
    }
    var ms = (170 + 105 * Math.log2(1 + dist / 24)) * window.__bbPaceFactor();
    ms = Math.round(Math.max(200, Math.min(ms, 1400)));
    var bend = Math.min(dist * 0.16, 80) * (Math.random() < 0.5 ? -1 : 1);
    var cx = from.x + dx / 2 - (dy / dist) * bend;
    var cy = from.y + dy / 2 + (dx / dist) * bend;
    var past = dist > 260 ? Math.min(9, dist * 0.02) : 0;
    var tx = x + (dx / dist) * past, ty = y + (dy / dist) * past;
    var travel = past ? 0.86 : 1;
    var start = performance.now();
    window.__bbGlideEnd = Date.now() + ms;
    var frame = function (now) {
      var t = Math.min(1, (now - start) / ms);
      if (t < travel) {
        var u = t / travel;
        var e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
        var a = (1 - e) * (1 - e), b = 2 * (1 - e) * e, c = e * e;
        place(a * from.x + b * cx + c * tx, a * from.y + b * cy + c * ty);
      } else {
        var s = (t - travel) / (1 - travel);
        var k = 1 - (1 - s) * (1 - s);
        place(tx + (x - tx) * k, ty + (y - ty) * k);
      }
      if (t < 1) window.__bbGlideFrame = requestAnimationFrame(frame);
      else place(x, y);
    };
    window.__bbGlideFrame = requestAnimationFrame(frame);
    return ms;
  };

  // Bring an element into view by scrolling the page smoothly, as a reader
  // would, instead of jumping. Resolves once the page has come to rest.
  window.__bbBringIntoView = function (el) {
    return new Promise(function (resolve) {
      try {
        var r = el.getBoundingClientRect();
        var margin = Math.min(80, innerHeight / 6);
        if (r.top >= margin && r.bottom <= innerHeight - margin && r.left >= 0 && r.right <= innerWidth) return resolve();
        if (window.__bbReduced() || document.hidden) {
          el.scrollIntoView({ block: 'center', inline: 'nearest' });
          return resolve();
        }
        el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
        var last = null, still = 0, started = Date.now();
        var check = function () {
          var top = el.isConnected ? el.getBoundingClientRect().top : 0;
          still = last !== null && Math.abs(top - last) < 0.5 ? still + 1 : 0;
          last = top;
          if (still >= 3 || !el.isConnected) return resolve();
          if (Date.now() - started > 1500) {
            el.scrollIntoView({ block: 'center', inline: 'nearest' });
            return resolve();
          }
          setTimeout(check, 40);
        };
        setTimeout(check, 80);
      } catch (e) {
        resolve();
      }
    });
  };

  window.__bbCursor = function (el, opts) {
    opts = opts || {};
    try {
      var HOST_ID = '__bb_agent_cursor__';
      var host = document.getElementById(HOST_ID);
      if (!host) {
        host = document.createElement('div');
        host.id = HOST_ID;
        host.setAttribute('aria-hidden', 'true');
        host.style.cssText = 'position:fixed!important;left:0!important;top:0!important;width:0!important;height:0!important;z-index:2147483647!important;pointer-events:none!important;display:block!important;visibility:visible!important;opacity:1!important;';
        (document.body || document.documentElement).appendChild(host);
        var root = host.attachShadow({ mode: 'open' });
        var cursorStyle =
          ':host{all:initial}' +
          '.ptr{position:fixed;width:22px;height:22px;margin:-2px 0 0 -2px;' +
            'will-change:transform;' +
            'filter:drop-shadow(0 1px 3px rgba(0,0,0,.4))}' +
          '.ring{position:fixed;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;' +
            'border:2px solid #20BAD1;opacity:0;pointer-events:none}' +
          '.ring.go{animation:bb-ring .5s ease-out forwards}' +
          '.halo{position:fixed;border:2px solid rgba(32, 186, 209,.9);border-radius:4px;' +
            'box-shadow:0 0 0 3px rgba(32, 186, 209,.18);opacity:0;transition:opacity .2s}' +
          '.halo.go{opacity:1}' +
          '.toast{position:fixed;bottom:18px;left:18px;padding:6px 10px;border-radius:6px;background:#10232b;color:white;font:12px system-ui;pointer-events:none}' +
          '.scroll-glow{position:fixed;inset:0;box-shadow:inset 0 0 35px rgba(32,186,209,.25);pointer-events:none}' +
          '.label{position:fixed;padding:3px 6px;border-radius:4px;background:#10232b;color:white;font:12px system-ui;pointer-events:none}' +
          '@keyframes bb-ring{0%{opacity:.9;transform:scale(.4)}100%{opacity:0;transform:scale(3.2)}}' +
          '@media (prefers-reduced-motion:reduce){.ptr{transition:none}.ring.go{animation:none}}';
        var cursorSheet = new CSSStyleSheet();
        cursorSheet.replaceSync(cursorStyle);
        root.adoptedStyleSheets = [cursorSheet];
        root.innerHTML =
          '<svg class="ptr" viewBox="0 0 24 24" fill="none">' +
            '<path d="M5 3l14 8.5-6.2 1.4L9.8 19 5 3z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/>' +
          '</svg>' +
          '<div class="ring"></div><div class="halo"></div><div class="label" hidden></div><div class="toast" hidden></div><div class="scroll-glow" hidden></div>';
        // A new page starts with the pointer just above it, where the address
        // bar is: it glides in to the first thing the agent acts on, never
        // appearing parked on the page (a site's logo) doing nothing.
        root.querySelector('.ptr').style.transform = 'translate(' + Math.round(innerWidth / 2) + 'px,-40px)';
        window.__bbPtrPos = { x: Math.round(innerWidth / 2), y: -40 };
      }
      var root2 = host.shadowRoot;
      var ptr = root2.querySelector('.ptr');
      var ring = root2.querySelector('.ring');
      var halo = root2.querySelector('.halo');
      var reduced = window.__bbReduced();
      ptr.style.transition = 'none';
      ring.style.animation = reduced ? 'none' : '';
      halo.style.transition = reduced ? 'none' : '';
      // Only make sure the overlay exists (for a status toast): the pointer
      // stays where it is.
      if (opts.stay) return;

      var x, y, r;
      if (opts.at) {
        // A bare point — used for gestures with no element, like scrolling.
        x = opts.at.x;
        y = opts.at.y;
      } else {
        r = el.getBoundingClientRect();
        x = r.left + r.width / 2;
        y = r.top + r.height / 2;
      }

      // Glide there at a person's tempo; the label waits for the pointer.
      var travel = window.__bbGlide(ptr, x, y);
      var label = root2.querySelector('.label');
      label.hidden = true;
      label.textContent = opts.label || '';
      label.style.left = (x + 16) + 'px';
      label.style.top = (y + 16) + 'px';
      clearTimeout(window.__bbLabelTimer);
      if (opts.label) window.__bbLabelTimer = setTimeout(function () { label.hidden = false; }, travel);
      var glow = root2.querySelector('.scroll-glow');
      glow.hidden = !opts.scroll;
      if (opts.scroll) setTimeout(function () { glow.hidden = true; }, 500);

      if (r && opts.halo !== false) {
        halo.style.left = r.left + 'px';
        halo.style.top = r.top + 'px';
        halo.style.width = r.width + 'px';
        halo.style.height = r.height + 'px';
        halo.classList.add('go');
      } else {
        halo.classList.remove('go');
      }

      window.__bbLastCursor = { x: x, y: y, at: Date.now() };
      if (opts.click) {
        // The press ripple shows when the pointer has arrived and paused,
        // which is when the press itself happens.
        clearTimeout(window.__bbRingTimer);
        window.__bbRingTimer = setTimeout(function () {
          ring.style.left = x + 'px';
          ring.style.top = y + 'px';
          ring.classList.remove('go');
          void ring.offsetWidth; // restart the animation
          ring.classList.add('go');
        }, reduced ? 0 : Math.max(0, window.__bbDwell() - 40));
      }

      clearTimeout(window.__bbCursorTimer);
      // Only the halo fades. The pointer itself stays put, so the user can see
      // where the agent is between actions instead of it teleporting out of
      // nowhere on the next one.
      window.__bbCursorTimer = setTimeout(function () {
        halo.classList.remove('go');
      }, (opts.hold || 1400) + travel);
    } catch (e) {
      /* never let the overlay break the action it is illustrating */
    }
  };

  // A status line for an action with no element. The pointer is left where it
  // is: jumping to a fixed spot parked it on whatever was there, such as a
  // search engine's logo, while the agent read or searched.
  window.__bbToolToast = function (text) {
    window.__bbCursor(null, { stay: true });
    var host = document.getElementById('__bb_agent_cursor__');
    var toast = host && host.shadowRoot && host.shadowRoot.querySelector('.toast');
    if (!toast) return;
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(window.__bbToastTimer);
    window.__bbToastTimer = setTimeout(function () { toast.hidden = true; }, 1800);
  };

  // How long an action waits once the pointer starts moving: the rest of its
  // glide, then the short pause a person makes over a target before pressing
  // it, so the user always sees where it went first.
  window.__bbDwell = function () {
    if (window.__bbReduced()) return 150;
    var left = Math.max(0, (window.__bbGlideEnd || 0) - Date.now());
    var pace = window.__bbPace;
    var settle = pace === 'relaxed' ? 380 : pace === 'quick' ? 110 : 240;
    return left + settle + Math.round(Math.random() * 80);
  };

  // Move the pointer to a viewport point, no element involved.
  window.__bbCursorTo = function (x, y) {
    window.__bbCursor(null, { at: { x: x, y: y }, halo: false });
  };
`;

// The local the injected PAGE_HELPERS define; CLICK_FN / TYPE_FN are inlined
// into the same script, so they close over it.
declare const __bb: {
  FindClickable(target: string): HTMLElement;
  FindField(target: string): HTMLElement;
  GuardField(el: Element): void;
  Select(el: Element, option: string): string;
  Label(el: Element): string;
  DeepQuery(selector: string): Element | null;
  Focused(): HTMLElement;
};
type PageWindow = Window & {
  __bbCursor(el: Element | null, opts?: Record<string, unknown>): void;
  /** Pause for the pointer's glide; absent where the cursor script is not loaded. */
  __bbDwell?(): number;
  /** Smoothly scroll an element into view; absent without the cursor script. */
  __bbBringIntoView?(el: Element): Promise<void>;
  __bbPace?: string;
};

export interface ClickSpot {
  matched: string;
  /** Viewport point to press, within the element's own frame. */
  x: number;
  y: number;
  /** Nothing covers the element at that point (a banner, an overlay). */
  onTop: boolean;
  /** A selector for this exact element, so a fallback click hits it. */
  ref: string;
}

export async function CLICK_SPOT_FN(target: string): Promise<ClickSpot> {
  const w = window as unknown as PageWindow;
  const first = __bb.FindClickable(target);
  if (w.__bbBringIntoView) await w.__bbBringIntoView(first);
  else first.scrollIntoView({ block: 'center', inline: 'nearest' });
  w.__bbCursor(first, { click: true, label: /^@/.test(target) ? target : undefined });
  // Dwell so the user sees where it's going before the page changes.
  return new Promise<ClickSpot>((resolve, reject) => {
    setTimeout(() => {
      // A page can re-render during the dwell and replace the element; look it
      // up again (a ref resolves by its fingerprint) rather than measuring a
      // node that is no longer on the page.
      let node = first;
      if (!node.isConnected) {
        try {
          node = __bb.FindClickable(target);
        } catch (e) {
          return reject(e);
        }
      }
      const token = String(Date.now());
      node.setAttribute('data-bb-click', token);
      const label = __bb.Label(node).slice(0, 80);
      const tag = node.tagName.toLowerCase();
      const r = node.getBoundingClientRect();
      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + Math.min(r.height / 2, 20));
      let top = document.elementFromPoint(x, y);
      while (top && top.shadowRoot) {
        const inner = top.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === top) break;
        top = inner;
      }
      const host = top ? (top.getRootNode() as ShadowRoot).host : null;
      const onTop = !!top && (top === node || node.contains(top) || top.contains(node) || (!!host && node.contains(host)));
      resolve({ matched: label ? `${tag} "${label}"` : tag, x, y, onTop, ref: `[data-bb-click="${token}"]` });
    }, w.__bbDwell?.() ?? 150);
  });
}

export async function CLICK_FN(target: string, actionId = (window as unknown as { __bbRunId?: string }).__bbRunId): Promise<string> {
  if (actionId && (window as unknown as { __bbCancelledRun?: string }).__bbCancelledRun === actionId) throw new Error('cancelled');
  const w = window as unknown as PageWindow;
  const first = __bb.FindClickable(target);
  if (w.__bbBringIntoView) await w.__bbBringIntoView(first);
  else first.scrollIntoView({ block: 'center', inline: 'nearest' });
  // Paint the cursor first, then dwell briefly before actually clicking.
  // Without the pause the click fires in the same frame the cursor appears, so
  // the page changes before the user's eye has anywhere to land — the whole
  // point is to show them where it went.
  w.__bbCursor(first, { click: true, label: /^@/.test(target) ? target : undefined });
  return new Promise<string>((resolve, reject) => {
    setTimeout(() => {
      if (actionId && (window as unknown as { __bbCancelledRun?: string }).__bbCancelledRun === actionId) return reject(new Error('cancelled'));
      // A page can re-render during the dwell and replace the element; press
      // the one now on the page, as CLICK_SPOT_FN does, not a detached node.
      let node = first;
      if (!node.isConnected) {
        try {
          node = __bb.FindClickable(target);
        } catch (e) {
          return reject(e);
        }
      }
      const label = __bb.Label(node).slice(0, 80);
      const tag = node.tagName.toLowerCase();
      // The full press a mouse makes, not a bare click(): menus, date pickers
      // and many design-system buttons act on pointerdown/mousedown and
      // ignore a lone click event.
      const r = node.getBoundingClientRect();
      const at = {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: r.left + r.width / 2,
        clientY: r.top + r.height / 2,
        button: 0,
        view: window,
      };
      const ptr = { ...at, pointerId: 1, pointerType: 'mouse', isPrimary: true };
      try {
        node.dispatchEvent(new PointerEvent('pointerdown', ptr));
        node.dispatchEvent(new MouseEvent('mousedown', at));
        node.focus({ preventScroll: true });
        node.dispatchEvent(new PointerEvent('pointerup', ptr));
        node.dispatchEvent(new MouseEvent('mouseup', at));
      } catch {
        /* the click below still runs */
      }
      node.click();
      resolve(label ? `${tag} "${label}"` : tag);
    }, w.__bbDwell?.() ?? 150);
  });
}

export async function TYPE_FN(target: string, text: string, actionId = (window as unknown as { __bbRunId?: string }).__bbRunId): Promise<{ matched: string; native: boolean }> {
  if (actionId && (window as unknown as { __bbCancelledRun?: string }).__bbCancelledRun === actionId) throw new Error('cancelled');
  const w = window as unknown as PageWindow;
  let html = __bb.FindField(target);
  __bb.GuardField(html);
  const changes = ((window as unknown as { __bbBeforeValues?: Map<HTMLElement, string> }).__bbBeforeValues ??= new Map());
  if (!changes.has(html)) changes.set(html, String((html as HTMLInputElement).value ?? html.textContent ?? ''));
  const label = __bb.Label(html).slice(0, 80);
  const described = label ? `${html.tagName.toLowerCase()} "${label}"` : html.tagName.toLowerCase();

  if (w.__bbBringIntoView) await w.__bbBringIntoView(html);
  else html.scrollIntoView({ block: 'center' });
  w.__bbCursor(html, { click: true, hold: 4000, label: /^@/.test(target) ? target : undefined });
  await new Promise<void>((resolve) => setTimeout(resolve, w.__bbDwell?.() ?? 150));
  if (actionId && (window as unknown as { __bbCancelledRun?: string }).__bbCancelledRun === actionId) throw new Error('cancelled');
  // A page can re-render during the dwell and replace the field; type into
  // the one now on the page, not a detached node.
  if (!html.isConnected) {
    html = __bb.FindField(target);
    __bb.GuardField(html);
    if (!changes.has(html)) changes.set(html, String((html as HTMLInputElement).value ?? html.textContent ?? ''));
  }

  // A dropdown takes a choice, not keystrokes. Writing .value through the
  // input setter threw "Illegal invocation" on a <select>.
  if (html instanceof HTMLSelectElement) {
    const chose = __bb.Select(html, text);
    return Promise.resolve({ matched: `${described} = "${chose}"`, native: false });
  }

  html.scrollIntoView({ block: 'nearest' });
  w.__bbCursor(html, { hold: 4000 });
  html.focus();

  // Rich editors (Word Online, Google Docs, Gmail, Notion) — and any other
  // non-<input> field, like a role=combobox div — keep their own model and
  // ignore text written into the DOM, so the text itself
  // is sent afterwards as native keyboard input (see type() in the runtime).
  // Here: put the cursor in the editor — where it already is if the user or
  // the agent clicked into it, otherwise at the very end. Never select all:
  // in a document that would replace the whole thing with the new text.
  if (!(html instanceof HTMLInputElement) && !(html instanceof HTMLTextAreaElement)) {
    const sel = window.getSelection();
    if (sel && !(sel.rangeCount && html.contains(sel.anchorNode))) {
      const end = document.createRange();
      end.selectNodeContents(html);
      end.collapse(false);
      sel.removeAllRanges();
      sel.addRange(end);
    }
    return Promise.resolve({ matched: described, native: true });
  }

  const input = html as HTMLInputElement | HTMLTextAreaElement;
  const nativeSetter = Object.getOwnPropertyDescriptor(
    input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
    'value',
  )?.set;

  // Write the field a keystroke at a time so the user can watch it being
  // typed, at a typist's uneven rhythm: a little faster inside a word, a beat
  // longer after a space or punctuation. Each keystroke dispatches its own
  // input event, so controlled inputs (React et al) and live search
  // suggestions behave as they would for a person.
  //
  // The whole entry is capped (about 4s at the natural pace) however long the
  // text: typing a long body a character at a time outran the page-call
  // timeout, and the model's retry then typed into the field a second time.
  // Past the cap it types a few characters per keystroke. A hidden tab's
  // timers are throttled to ~1s, so there it is written in one go.
  const pace = w.__bbPace;
  const perChar = pace === 'relaxed' ? 85 : pace === 'quick' ? 30 : 55;
  const capMs = pace === 'relaxed' ? 5500 : pace === 'quick' ? 2000 : 4000;
  const steps = document.hidden ? 1 : Math.max(1, Math.min(text.length, Math.floor(capMs / perChar)));
  const chunk = Math.max(1, Math.ceil(text.length / steps));
  const beat = (typed: string) => {
    const last = typed.slice(-1);
    const pause = /[\s.,;:!?]/.test(last) ? perChar * 0.9 : 0;
    return Math.round(perChar * (0.55 + Math.random() * 0.8) + pause);
  };
  const write = (value: string) => {
    if (nativeSetter) nativeSetter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  write('');
  return new Promise<{ matched: string; native: boolean }>((resolve, reject) => {
    // change fires once at the end, as it would when a person leaves a field.
    const finish = () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
      resolve({ matched: described, native: false });
    };
    if (text.length === 0) return finish();
    let i = 0;
    const tick = () => {
      if (actionId && (window as unknown as { __bbCancelledRun?: string }).__bbCancelledRun === actionId) return reject(new Error('cancelled'));
      i = Math.min(text.length, i + chunk);
      write(text.slice(0, i));
      if (i < text.length) setTimeout(tick, beat(text.slice(0, i)));
      else finish();
    };
    setTimeout(tick, beat(''));
  });
}

export async function SCROLL_FN(
  direction: 'up' | 'down' | 'top' | 'bottom',
  amount: number,
): Promise<number> {
  const doc = document.scrollingElement || document.documentElement;
  const w = window as unknown as PageWindow & { __bbReduced?(): boolean };
  const run = window as unknown as { __bbRunId?: string; __bbCancelledRun?: string };
  const cancelled = () => !!run.__bbRunId && run.__bbCancelledRun === run.__bbRunId;
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const reduced = w.__bbReduced ? w.__bbReduced() : matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pace = w.__bbPace;
  const factor = pace === 'relaxed' ? 1.4 : pace === 'quick' ? 0.6 : 1;
  const up = direction === 'up' || direction === 'top';
  // The pointer moves to the reading column and drifts the way the page goes,
  // so a scroll reads as the agent doing something rather than the page
  // moving on its own. No halo: no element is being acted on.
  const cx = window.innerWidth / 2;
  const cy = window.innerHeight / 2;
  const cursor = w.__bbCursor;
  if (cursor) cursor(null, { at: { x: cx, y: cy }, scroll: true, label: up ? '↑' : '↓', halo: false });
  await sleep(w.__bbDwell ? Math.min(w.__bbDwell(), 900) : 150);
  if (cancelled()) throw new Error('cancelled');

  const distance = direction === 'top' ? -doc.scrollTop
    : direction === 'bottom' ? doc.scrollHeight - window.innerHeight - doc.scrollTop
      : up ? -amount : amount;
  if (reduced || document.hidden || Math.abs(distance) < 4) {
    window.scrollBy({ top: distance });
    return doc.scrollTop;
  }
  // Scroll the way a wheel or trackpad does: a run of notches that speed up
  // and then ease off, with a brief pause between them, at the chosen pace.
  // A very long trip (to the top or bottom of a long page) takes more notches
  // but stays within a few seconds.
  const notches = Math.max(3, Math.min(14, Math.round(Math.abs(distance) / 120)));
  const weights = Array.from({ length: notches }, (_, i) => Math.sin(((i + 0.5) / notches) * Math.PI));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const drift = up ? -28 : 28;
  for (let i = 0; i < notches; i += 1) {
    if (cancelled()) throw new Error('cancelled');
    window.scrollBy({ top: (distance * weights[i]!) / total });
    if (cursor && i % 3 === 0) cursor(null, { at: { x: cx, y: cy + drift * Math.sin(((i + 1) / notches) * Math.PI) }, halo: false });
    await sleep(Math.round((55 + Math.random() * 35) * factor));
  }
  // A beat to take in what came into view.
  await sleep(Math.round(180 * factor));
  return doc.scrollTop;
}

export function WAIT_FOR_SELECTOR(selector: string, timeoutMs: number): Promise<boolean> {
  // Deep query, like the actions: an element inside a shadow root counts.
  const find = (sel: string) => __bb.DeepQuery(sel);
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      if (find(selector)) return resolve(true);
      if (Date.now() - start > timeoutMs) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
}

// What a consequential action would send — shown on the confirmation card
// before it runs, and returned by preview_action as a dry run. `target` null
// means the focused element (for Enter / Space). Values are what the page
// would submit, passwords masked, long values cut.
export function PREVIEW_FN(target: string | null): Record<string, unknown> {
  const el = (target === null ? __bb.Focused() : __bb.FindClickable(target)) as HTMLElement & {
    form?: HTMLFormElement | null;
    formAction?: string;
    formMethod?: string;
  };
  const label = __bb.Label(el).slice(0, 80);
  const form = el.form || (el.closest('form') as HTMLFormElement | null);
  const cut = (v: string, n = 300) => (v.length > n ? `${v.slice(0, n)}…` : v);
  if (!form) {
    const ctx = el.closest('dialog, [role=dialog], [role=alertdialog], section, article, form, main');
    const heading = ctx?.querySelector('h1, h2, h3, h4, [role=heading]');
    return {
      summary: label ? `Press "${label}"` : 'Press this control',
      pageUrl: location.href,
      ...(heading || ctx ? { note: cut(((heading as HTMLElement | null)?.innerText || (ctx as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim(), 200) } : {}),
    };
  }
  const fields: { label: string; value: string }[] = [];
  const changes: { label: string; before: string; after: string }[] = [];
  const beforeValues = (window as unknown as { __bbBeforeValues?: Map<HTMLElement, string> }).__bbBeforeValues;
  const files: { name: string; size?: number }[] = [];
  for (const f of Array.from(form.elements) as (HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement)[]) {
    if (!f.name || f.disabled) continue;
    const type = (f.type || '').toLowerCase();
    if (/^(submit|button|reset|image)$/.test(type)) continue;
    if ((type === 'checkbox' || type === 'radio') && !f.checked) continue;
    const name = __bb.Label(f) || f.name;
    if (type === 'file') {
      for (const file of Array.from(f.files || [])) files.push({ name: file.name, size: file.size });
      continue;
    }
    let value: string;
    if (type === 'password') value = '•'.repeat(Math.min(12, Math.max(6, f.value.length)));
    else if (f.tagName === 'SELECT') value = Array.from(f.selectedOptions).map((o) => o.text.trim()).join(', ');
    else if (type === 'checkbox' || type === 'radio') value = f.value === 'on' ? 'checked' : f.value;
    else value = f.value;
    if (beforeValues?.has(f) && type !== 'password' && beforeValues.get(f) !== value) changes.push({ label: name.slice(0, 60), before: cut(beforeValues.get(f)!), after: cut(value) });
    fields.push({ label: type === 'hidden' ? `${f.name} (hidden)` : name.slice(0, 60), value: cut(value) });
  }
  const action = el.formAction && el.formAction !== location.href ? el.formAction : form.action;
  const method = ((el.formMethod || form.method || 'get') as string).toUpperCase();
  return {
    summary: `Submit the form${label ? ` with "${label}"` : ''}`,
    pageUrl: location.href,
    url: action,
    method,
    fields,
    changes,
    ...(files.length ? { files } : {}),
  };
}


/** A bounded first-viewport read, published while the complete page read follows. */
export function FIRST_VIEWPORT_FN() {
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  let node: Node | null, count = 0, text = '';
  while ((node = walker.nextNode()) && count++ < 2000 && text.length < 8000) {
    const el = node.parentElement;
    if (!el || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) continue;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight || getComputedStyle(el).visibility === 'hidden') continue;
    text += (node.textContent ?? '').trim() + '\n';
  }
  return { url: location.href, title: document.title, text: text.slice(0, 8000) };
}
