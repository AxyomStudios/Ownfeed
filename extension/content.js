// Ownfeed: settings + subscriptions page filtering.
// Runs in the extension's isolated world so it can read chrome.storage.
// It publishes the settings as data-ownfeed-* attributes on <html>, which both
// the CSS and page.js (running in the page's own world) read.
(() => {
  'use strict';

  const DEFAULTS = {
    hideShorts: true,
    hideLive: false,
    hideUpcoming: false,
    hideReplays: false,
    hideRecommended: true,
    quickWatchLater: true,
    bulkRemove: true,
    lockOrder: true,
    binButton: true,
  };

  const root = document.documentElement;

  function applySettings(settings) {
    for (const [key, value] of Object.entries(settings)) {
      root.toggleAttribute('data-ownfeed-' + key.toLowerCase(), !!value);
    }
  }

  chrome.storage.sync.get(DEFAULTS, applySettings);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    const updated = {};
    for (const [key, { newValue }] of Object.entries(changes)) {
      if (key in DEFAULTS) updated[key] = newValue;
    }
    applySettings(updated);
  });

  // ---------- Classifying cards on the subscriptions page ----------

  // Individual video cards (grid view and list view).
  const CARD_SEL = 'ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer';
  // Shelves inserted into the feed (Shorts shelf, "Most relevant", recommendations).
  const SECTION_SEL = 'ytd-rich-section-renderer, ytd-reel-shelf-renderer';
  // Where badges and the "views · time ago" line live (old and new layouts).
  const META_SEL = [
    '#metadata-line',
    'ytd-video-meta-block',
    'yt-content-metadata-view-model',
    '[class*="content-metadata"]',
    'ytd-badge-supported-renderer',
    'ytd-thumbnail-overlay-time-status-renderer',
    'badge-shape',
    'yt-thumbnail-badge-view-model',
    '[class*="thumbnail-badge"]',
    '[class*="ThumbnailBadge"]',
    '[class*="thumbnailBadge"]',
  ].join(',');

  const SHORTS_SEL = 'a[href^="/shorts/"], ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, ytd-reel-item-renderer, [is-shorts]';
  const LIVE_SEL = '[overlay-style="LIVE"], .badge-style-type-live-now, .badge-style-type-live-now-alternate';
  const UPCOMING_SEL = '[overlay-style="UPCOMING"]';

  const RE_LIVE = /\b[\d.,]+\s*[KMB]?\s+watching\b/i;
  const RE_UPCOMING = /\bScheduled for\b|\bPremieres\b|\bUpcoming\b|\b[\d.,]+\s*[KMB]?\s+waiting\b/i;
  const RE_REPLAY = /\bStreamed\b/i;

  function metaText(card) {
    let text = '';
    for (const el of card.querySelectorAll(META_SEL)) text += ' ' + el.textContent;
    return text.replace(/\s+/g, ' ');
  }

  function hasLiveBadge(card) {
    if (card.querySelector(LIVE_SEL)) return true;
    for (const el of card.querySelectorAll('badge-shape, [class*="thumbnail-badge"], [class*="ThumbnailBadge"], ytd-thumbnail-overlay-time-status-renderer')) {
      if (el.textContent.trim().toUpperCase() === 'LIVE') return true;
    }
    return false;
  }

  function classifyCard(card) {
    if (card.querySelector(SHORTS_SEL)) return 'shorts';
    const text = metaText(card);
    if (card.querySelector(UPCOMING_SEL) || RE_UPCOMING.test(text)) return 'upcoming';
    if (hasLiveBadge(card) || RE_LIVE.test(text)) return 'live';
    if (RE_REPLAY.test(text)) return 'replay';
    return 'video';
  }

  function classifySection(section) {
    return section.querySelector(SHORTS_SEL) || section.matches('ytd-reel-shelf-renderer')
      ? 'shorts'
      : 'shelf';
  }

  function setKind(el, kind) {
    if (el.getAttribute('data-ownfeed-kind') !== kind) el.setAttribute('data-ownfeed-kind', kind);
  }

  function scan() {
    const pages = document.querySelectorAll('ytd-browse[page-subtype="subscriptions"]');
    for (const page of pages) {
      for (const card of page.querySelectorAll(CARD_SEL)) setKind(card, classifyCard(card));
      for (const section of page.querySelectorAll(SECTION_SEL)) setKind(section, classifySection(section));
    }
  }

  // YouTube reuses card elements and fills them in after insertion, so rescan
  // whenever the page changes (throttled to once per frame).
  let queued = false;
  function queueScan() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      scan();
    });
  }

  function start() {
    new MutationObserver(queueScan).observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    document.addEventListener('yt-navigate-finish', queueScan);
    // Safety net for changes the observer misses.
    setInterval(() => {
      if (location.pathname === '/feed/subscriptions') scan();
    }, 2000);
    queueScan();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
