/* ============================================================
   Chronos navigation and view loading. Styles live in transition.css.

   Page changes are plain navigations; the browser crossfades them
   (see @view-transition in transition.css). ChronosNav.go() stays the
   single place script navigations go through, so callers don't care.

   createViewTransition() keeps a view mounted while its replacement is
   prepared, showing an hourglass if that takes a moment.
   ============================================================ */
(function () {
  function go(href, replace) {
    replace ? location.replace(href) : (location.href = href);
  }

  function isInternalPage(a) {
    if (!a || a.target === "_blank" || a.hasAttribute("download")) return false;
    var href = a.getAttribute("href") || "";
    if (!href || href.charAt(0) === "#") return false;
    if (/^(mailto:|tel:|javascript:)/i.test(href)) return false;
    if (a.host && a.host !== location.host) return false;
    return /^\/(?:login|student|teacher(?:-stats)?)(?:\?|#|$)/i.test(href)
      || /\.html(\?|#|$)/i.test(href);
  }

  // Warm up internal destinations while the pointer is heading for them.
  function prefetch(e) {
    var a = e.target.closest ? e.target.closest("a[href]") : null;
    if (!isInternalPage(a) || a.dataset.chronosPrefetched) return;
    a.dataset.chronosPrefetched = "1";
    var link = document.createElement("link");
    link.rel = "prefetch";
    link.href = a.href;
    document.head.appendChild(link);
  }
  document.addEventListener("pointerover", prefetch, { passive: true });
  document.addEventListener("touchstart", prefetch, { passive: true });

  function loader(className) {
    var el = document.createElement("div");
    el.className = className;
    el.setAttribute("role", "status");
    el.innerHTML = '<div class="docent-loader">' +
      '<svg viewBox="0 0 80 80" fill="none" aria-hidden="true">' +
      '<g class="sand-orbit"><circle cx="40" cy="40" r="35" stroke="currentColor" stroke-opacity=".35" stroke-dasharray="1 4"/>' +
      '<path fill="var(--gold)" d="M40 0l1.5 3.5L45 5l-3.5 1.5L40 10l-1.5-3.5L35 5l3.5-1.5Z"/></g>' +
      '<g class="sand-clock"><g fill="var(--gold)">' +
      '<path class="sand-top" d="M31 28h18q0 4-9 10-9-6-9-10"/>' +
      '<path class="sand-base" d="M31 52h18q0-4-9-10-9 6-9 10"/>' +
      '<path class="sand-stream" d="M39.25 38h1.5v14h-1.5z"/></g>' +
      '<path stroke="currentColor" stroke-width="2.3" stroke-linecap="round" d="M26 22h28M26 58h28M28 22c0 14 8 14 8 18s-8 4-8 18M52 22c0 14-8 14-8 18s8 4 8 18"/></g></svg>' +
      '<span>Loading Docent</span></div>';
    return el;
  }

  var boot = loader("docent-boot");
  document.body.appendChild(boot);
  var fallback = setTimeout(finishLoading, 12000);
  function finishLoading() {
    if (!boot) return;
    clearTimeout(fallback);
    var overlay = boot;
    boot = null;
    overlay.classList.add("depart");
    setTimeout(function () { overlay.remove(); }, 200);
  }

  // Keep one moving background per group. Measuring the actual controls also
  // handles compact rails, font changes and unequal tab widths.
  function track(group) {
    var pending, navigation;
    function place(item) {
      if (!item || !item.offsetWidth) return;
      group.style.setProperty("--track-x", item.offsetLeft + "px");
      group.style.setProperty("--track-y", item.offsetTop + "px");
      group.style.setProperty("--track-w", item.offsetWidth + "px");
      group.style.setProperty("--track-h", item.offsetHeight + "px");
      group.classList.add("motion-track");
    }
    function sync() {
      place(pending || group.querySelector('.on,[aria-selected="true"],[aria-pressed="true"]'));
    }
    group.classList.add("motion-group");
    sync();
    var changes = new MutationObserver(sync);
    var sizes = window.ResizeObserver && new ResizeObserver(sync);
    Array.from(group.children).forEach(function (item) {
      changes.observe(item, { attributes: true, attributeFilter: ["aria-selected", "aria-pressed", "class"] });
      if (sizes) sizes.observe(item);
    });
    if (sizes) sizes.observe(group);
    else window.addEventListener("resize", sync);

    group.addEventListener("click", function (event) {
      var link = event.target.closest("a[href]");
      if (!isInternalPage(link) || link.target || event.defaultPrevented || event.button !== 0 ||
          event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
          document.documentElement.dataset.motion === "reduce" ||
          matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      clearTimeout(navigation);
      if (link.classList.contains("on")) return;
      event.preventDefault();
      pending = link;
      place(link);
      navigation = setTimeout(function () { go(link.href); }, 190);
    });
    window.addEventListener("pageshow", function () {
      clearTimeout(navigation);
      pending = null;
      sync();
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    requestAnimationFrame(function () {
      document.querySelectorAll(".side-nav,.ink-tabbar,.teacher-tabs,#ranges").forEach(track);
    });
  });

  // Keep the current view mounted while its replacement is prepared. A later
  // request supersedes an earlier one, including a request that finishes late.
  // options.instant runs `commit` in the same frame with no loading state, for
  // views whose data is already in memory.
  function createViewTransition(container) {
    var sequence = 0;
    var timer = null;
    var revealTimer = null;
    var indicator = loader("chronos-view-loading");
    indicator.hidden = true;
    container.classList.add("chronos-view-host");
    container.prepend(indicator);

    function clear() {
      clearTimeout(timer);
      indicator.hidden = true;
      container.removeAttribute("aria-busy");
    }

    function cancel() { sequence++; clear(); container.classList.remove("chronos-view-reveal"); }

    async function show(prepare, commit, options) {
      var current = ++sequence;
      clear();
      clearTimeout(revealTimer);
      container.classList.remove("chronos-view-reveal");
      options = options || {};
      if (options.instant) {
        commit(prepare());
        return true;
      }
      indicator.querySelector("span").textContent = options.label || "Loading";
      container.setAttribute("aria-busy", "true");
      timer = setTimeout(function () {
        if (current === sequence) indicator.hidden = false;
      }, 150);
      try {
        var data = await prepare();
        if (current !== sequence) return false;
        clear();
        commit(data);
        container.classList.add("chronos-view-reveal");
        revealTimer = setTimeout(function () { container.classList.remove("chronos-view-reveal"); }, 320);
        return true;
      } catch (error) {
        if (current === sequence) {
          clear();
          if (options.onError) options.onError(error);
        }
        return false;
      }
    }

    return { show: show, cancel: cancel };
  }

  window.ChronosNav = { finishLoading: finishLoading, go: go, createViewTransition: createViewTransition };
  window.ChronosWipe = window.ChronosNav; // older call sites
})();
