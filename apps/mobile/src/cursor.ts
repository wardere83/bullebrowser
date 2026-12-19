// Appended after the shared page helpers inside the unprivileged website view.
// Coordinates stay in the website's CSS viewport, never in the app shell.
export const MOBILE_CURSOR = String.raw`
(function () {
  var bounds = function () {
    var view = window.visualViewport;
    var left = view ? view.offsetLeft : 0;
    var top = view ? view.offsetTop : 0;
    return { left: left, top: top, right: left + (view ? view.width : innerWidth), bottom: top + (view ? view.height : innerHeight), unit: 1 / Math.max(.1, view ? view.scale : 1) };
  };
  var clamp = function (value, low, high) { return Math.max(low, Math.min(value, Math.max(low, high))); };
  var point = function (x, y) {
    var b = bounds();
    return { x: clamp(x, b.left + 4 * b.unit, b.right - 4 * b.unit), y: clamp(y, b.top + 4 * b.unit, b.bottom - 4 * b.unit) };
  };

  // Keep every animation frame inside even a short phone viewport. The
  // desktop arc can otherwise overshoot its edges during a long journey.
  window.__bbGlide = function (ptr, x, y) {
    cancelAnimationFrame(window.__bbGlideFrame);
    var to = point(x, y);
    var previous = window.__bbPtrPos || to;
    var from = point(previous.x, previous.y);
    var place = function (px, py) {
      var at = point(px, py), b = bounds();
      var flipX = at.x > b.right - 30 * b.unit, flipY = at.y > b.bottom - 30 * b.unit;
      ptr.style.width = 28 * b.unit + 'px';
      ptr.style.height = 28 * b.unit + 'px';
      ptr.style.marginLeft = (flipX ? -26 : -2) * b.unit + 'px';
      ptr.style.marginTop = (flipY ? -26 : -2) * b.unit + 'px';
      ptr.querySelector('path').setAttribute('transform', 'translate(' + (flipX ? 24 : 0) + ',' + (flipY ? 24 : 0) + ') scale(' + (flipX ? -1 : 1) + ',' + (flipY ? -1 : 1) + ')');
      ptr.style.transform = 'translate(' + at.x + 'px,' + at.y + 'px)';
      window.__bbPtrPos = at;
    };
    var distance = Math.hypot(to.x - from.x, to.y - from.y);
    if (window.__bbReduced() || document.hidden || distance < 2) {
      place(to.x, to.y);
      window.__bbGlideEnd = Date.now();
      return 0;
    }
    var duration = Math.round(Math.min(900, Math.max(300, 240 + distance / bounds().unit * 0.8)) * window.__bbPaceFactor());
    var started = performance.now();
    window.__bbGlideEnd = Date.now() + duration;
    place(from.x, from.y);
    var frame = function (now) {
      var progress = Math.min(1, (now - started) / duration);
      var eased = progress * progress * (3 - 2 * progress);
      place(from.x + (to.x - from.x) * eased, from.y + (to.y - from.y) * eased);
      if (progress < 1) window.__bbGlideFrame = requestAnimationFrame(frame);
    };
    window.__bbGlideFrame = requestAnimationFrame(frame);
    return duration;
  };

  window.__bbBringIntoView = async function (element) {
    try {
      if (!element || !element.isConnected) return;
      var b = bounds(), r = element.getBoundingClientRect();
      var margin = Math.min(24, (b.bottom - b.top) / 8);
      var vertical = (r.top >= b.top + margin && r.bottom <= b.bottom - margin)
        || (r.top <= b.top + margin && r.bottom >= b.bottom - margin);
      var horizontal = (r.left >= b.left && r.right <= b.right)
        || (r.left <= b.left && r.right >= b.right);
      if (vertical && horizontal) return;
      element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: window.__bbReduced() || document.hidden ? 'instant' : 'smooth' });
      var start = Date.now(), previous = null, still = 0;
      while (element.isConnected) {
        await new Promise(function (resolve) { setTimeout(resolve, 40); });
        r = element.getBoundingClientRect();
        still = previous && Math.abs(previous.top - r.top) < .5 && Math.abs(previous.left - r.left) < .5 ? still + 1 : 0;
        previous = r;
        if (still >= 3) break;
        if (Date.now() - start > 1400) {
          element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
          break;
        }
      }
      // scrollIntoView centers in the layout viewport. A keyboard or pinch zoom
      // can leave only a smaller visual viewport visible to the phone user.
      b = bounds();
      r = element.getBoundingClientRect();
      var dx = r.width <= b.right - b.left - 2 * margin && (r.left < b.left + margin || r.right > b.right - margin)
        ? r.left + r.width / 2 - (b.left + b.right) / 2 : 0;
      var dy = r.height <= b.bottom - b.top - 2 * margin && (r.top < b.top + margin || r.bottom > b.bottom - margin)
        ? r.top + r.height / 2 - (b.top + b.bottom) / 2 : 0;
      if (dx || dy) {
        window.scrollBy({ left: dx, top: dy, behavior: 'instant' });
        await new Promise(function (resolve) { setTimeout(resolve, 40); });
      }
    } catch (error) {
      // An unsupported page scroll API must not block a permitted action.
      try { element.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (_) {}
    }
  };

  var shared = window.__bbCursor;
  window.__bbCursor = function (element, options) {
    try {
      var opts = Object.assign({}, options || {}), b = bounds();
      var r = element && element.getBoundingClientRect();
      if (!opts.stay) {
        var at = opts.at || (r ? {
          x: (Math.max(r.left, b.left) + Math.min(r.right, b.right)) / 2,
          y: (Math.max(r.top, b.top) + Math.min(r.bottom, b.bottom)) / 2
        } : { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 });
        opts.at = point(at.x, at.y);
      }
      shared(null, opts);
      var host = document.getElementById('__bb_agent_cursor__');
      if (!host || !host.shadowRoot) return;
      // A transformed body makes fixed descendants scroll and clip with it.
      // Keep the app overlay outside that body without changing website styles.
      if (host.parentElement !== document.documentElement) document.documentElement.appendChild(host);
      var root = host.shadowRoot;
      if (!host.hasAttribute('data-mobile-cursor')) {
        host.setAttribute('data-mobile-cursor', '');
        var sheet = new CSSStyleSheet();
        sheet.replaceSync('.ptr{width:28px;height:28px;filter:drop-shadow(0 1px 2px #000) drop-shadow(0 0 2px #fff)}.label{max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:600 13px system-ui}.mobile-destination{position:fixed;width:18px;height:18px;margin:-9px;border:3px solid #20bad1;border-radius:50%;box-shadow:0 0 0 2px #fff,0 1px 5px #0009;pointer-events:none}');
        root.adoptedStyleSheets = root.adoptedStyleSheets.concat(sheet);
        var destination = document.createElement('div');
        destination.className = 'mobile-destination';
        destination.hidden = true;
        root.appendChild(destination);
      }
      if (opts.stay) return;
      var label = root.querySelector('.label');
      var labelWidth = Math.min(160 * b.unit, b.right - b.left - 16 * b.unit);
      label.style.boxSizing = 'border-box';
      label.style.fontSize = 13 * b.unit + 'px';
      label.style.maxWidth = Math.max(0, labelWidth) + 'px';
      label.style.padding = 3 * b.unit + 'px ' + 6 * b.unit + 'px';
      label.style.left = clamp(opts.at.x + 18 * b.unit, b.left + 8 * b.unit, b.right - labelWidth - 8 * b.unit) + 'px';
      label.style.top = clamp(opts.at.y + 18 * b.unit, b.top + 8 * b.unit, b.bottom - 36 * b.unit) + 'px';
      var halo = root.querySelector('.halo');
      if (r && opts.halo !== false && r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom) {
        halo.style.left = Math.max(r.left, b.left + 2) + 'px';
        halo.style.top = Math.max(r.top, b.top + 2) + 'px';
        halo.style.width = Math.max(0, Math.min(r.right, b.right - 2) - Math.max(r.left, b.left + 2)) + 'px';
        halo.style.height = Math.max(0, Math.min(r.bottom, b.bottom - 2) - Math.max(r.top, b.top + 2)) + 'px';
        halo.classList.add('go');
      }
      var marker = root.querySelector('.mobile-destination');
      marker.style.boxSizing = 'border-box';
      marker.style.width = 18 * b.unit + 'px';
      marker.style.height = 18 * b.unit + 'px';
      marker.style.margin = -9 * b.unit + 'px';
      marker.style.borderWidth = 3 * b.unit + 'px';
      marker.style.left = clamp(opts.at.x, b.left + 14 * b.unit, b.right - 14 * b.unit) + 'px';
      marker.style.top = clamp(opts.at.y, b.top + 14 * b.unit, b.bottom - 14 * b.unit) + 'px';
      marker.hidden = false;
      clearTimeout(window.__bbMobileDestinationTimer);
      window.__bbMobileDestinationTimer = setTimeout(function () { marker.hidden = true; }, window.__bbDwell());
    } catch (error) {
      // Match the shared helper: the visual overlay never changes authority
      // or prevents a valid website interaction if a page interferes with it.
    }
  };
  if (!window.__bbMobileCursorResize) {
    window.__bbMobileCursorResize = function () {
      if (window.__bbMobileCursorResizeFrame) return;
      window.__bbMobileCursorResizeFrame = requestAnimationFrame(function () {
        window.__bbMobileCursorResizeFrame = 0;
        var position = window.__bbPtrPos;
        if (position && document.getElementById('__bb_agent_cursor__')) {
          window.__bbCursor(null, { at: position, halo: false });
        }
      });
    };
    window.addEventListener('resize', window.__bbMobileCursorResize);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', window.__bbMobileCursorResize);
      window.visualViewport.addEventListener('scroll', window.__bbMobileCursorResize);
    }
  }
})();
`;
