// Ownfeed: quick Watch Later button; bulk removal, bin buttons and an order
// lock on Watch Later and on your own playlists; and a playlist panel that
// stays open or closed as you left it.
// Runs in YouTube's own page world so it can use YouTube's signed-in API
// (the same requests YouTube's own "Save to Watch later" menu makes).
(() => {
  'use strict';

  const root = document.documentElement;
  const setting = (name) => root.hasAttribute('data-ownfeed-' + name);

  // ---------- YouTube API ----------

  function cfg(key) {
    const yc = window.ytcfg;
    if (!yc) return undefined;
    return typeof yc.get === 'function' ? yc.get(key) : yc.data_ && yc.data_[key];
  }

  function readCookie(name) {
    for (const part of document.cookie.split('; ')) {
      const i = part.indexOf('=');
      if (part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
    }
    return null;
  }

  async function sha1Hex(text) {
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // Google's signature: SAPISIDHASH <ts>_<sha1>. Newer versions mix the
  // user's session id into the hash and add a "_u" suffix.
  function sessionIds() {
    const datasync = String(cfg('DATASYNC_ID') || '');
    const [first = '', second = ''] = datasync.split('||');
    return {
      user: cfg('USER_SESSION_ID') || second || first || '',
      delegated: cfg('DELEGATED_SESSION_ID') || (second ? first : ''),
    };
  }

  async function computeAuth(withSession) {
    const ts = Math.floor(Date.now() / 1000);
    const origin = 'https://www.youtube.com';
    const user = withSession ? sessionIds().user : '';
    const parts = [];
    const pairs = [
      ['SAPISID', 'SAPISIDHASH'],
      ['__Secure-1PAPISID', 'SAPISID1PHASH'],
      ['__Secure-3PAPISID', 'SAPISID3PHASH'],
    ];
    for (const [cookieName, label] of pairs) {
      const value = readCookie(cookieName);
      if (!value) continue;
      if (user) {
        parts.push(`${label} ${ts}_${await sha1Hex(`${user} ${ts} ${value} ${origin}`)}_u`);
      } else {
        parts.push(`${label} ${ts}_${await sha1Hex(`${ts} ${value} ${origin}`)}`);
      }
    }
    return parts.join(' ');
  }

  // Ways of signing the request, best first. Whichever works is remembered.
  const AUTH_METHODS = {
    captured: () => {
      const c = window.__ownfeedCaptured;
      return c && c.headers.authorization ? { ...c.headers } : null;
    },
    computedNew: async () => {
      const auth = await computeAuth(true);
      return auth ? { authorization: auth } : null;
    },
    computedOld: async () => {
      const auth = await computeAuth(false);
      return auth ? { authorization: auth } : null;
    },
  };
  let workingAuth = null;

  async function sendOnce(endpoint, body, signed) {
    const context = cfg('INNERTUBE_CONTEXT');
    if (!context) throw new Error('YouTube page not ready');
    const { delegated } = sessionIds();
    const headers = {
      'Content-Type': 'application/json',
      'X-Origin': location.origin,
      'X-Goog-AuthUser': String(cfg('SESSION_INDEX') ?? 0),
      'X-Youtube-Client-Name': String(cfg('INNERTUBE_CONTEXT_CLIENT_NAME') ?? 1),
      'X-Youtube-Client-Version': String(cfg('INNERTUBE_CONTEXT_CLIENT_VERSION') ?? ''),
    };
    if (cfg('VISITOR_DATA')) headers['X-Goog-Visitor-Id'] = cfg('VISITOR_DATA');
    if (cfg('LOGGED_IN')) headers['X-Youtube-Bootstrap-Logged-In'] = 'true';
    if (delegated) headers['X-Goog-PageId'] = delegated;
    // Signed headers (captured or computed) override the defaults above.
    for (const [name, value] of Object.entries(signed)) {
      const existing = Object.keys(headers).find((k) => k.toLowerCase() === name);
      if (existing) delete headers[existing];
      headers[name] = value;
    }

    const key = cfg('INNERTUBE_API_KEY');
    const url = `/youtubei/v1/${endpoint}?prettyPrint=false${key ? '&key=' + encodeURIComponent(key) : ''}`;
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ context, ...body }),
      __ownfeed: true, // tells hook.js not to capture our own request
    });
    if (!res.ok) {
      console.warn('[Ownfeed] HTTP error body:', (await res.text()).slice(0, 3000));
      throw new Error('YouTube returned HTTP ' + res.status);
    }
    return res.json();
  }

  const isLoggedOut = (json) =>
    !!(json && json.responseContext && json.responseContext.mainAppWebResponseContext &&
       json.responseContext.mainAppWebResponseContext.loggedOut);

  async function innertube(endpoint, body) {
    const order = workingAuth
      ? [workingAuth, ...Object.keys(AUTH_METHODS).filter((m) => m !== workingAuth)]
      : Object.keys(AUTH_METHODS);
    let last = null;
    for (const method of order) {
      const signed = await AUTH_METHODS[method]();
      if (!signed) continue;
      const json = await sendOnce(endpoint, body, signed);
      last = json;
      if (isLoggedOut(json)) {
        console.info(`[Ownfeed] Sign-in method "${method}" not accepted, trying the next one.`);
        continue;
      }
      if (workingAuth !== method) console.info(`[Ownfeed] Using sign-in method "${method}".`);
      workingAuth = method;
      if (json.status && json.status !== 'STATUS_SUCCEEDED') {
        console.warn('[Ownfeed] Sent:', JSON.stringify(body));
        console.warn('[Ownfeed] YouTube replied:', JSON.stringify(json).slice(0, 3000));
        throw new Error('YouTube said ' + json.status);
      }
      return json;
    }
    console.warn('[Ownfeed] No sign-in method was accepted. Last reply:', JSON.stringify(last).slice(0, 1500));
    throw new Error('YouTube treated the request as signed out');
  }

  const editPlaylist = (playlistId, actions) =>
    innertube('browse/edit_playlist', { playlistId, actions });
  const editWatchLater = (actions) => editPlaylist('WL', actions);

  // ---------- Fallback: use YouTube's own ⋮ menu ----------
  // If the direct request is rejected, open the video's menu invisibly and
  // click YouTube's own "Save to / Remove from Watch later" option, so
  // YouTube's code makes the request exactly as it expects.

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const CARD_SEL = [
    'ytd-rich-item-renderer',
    'ytd-video-renderer',
    'ytd-grid-video-renderer',
    'ytd-compact-video-renderer',
    'ytd-playlist-video-renderer',
    'ytd-playlist-panel-video-renderer',
    'yt-lockup-view-model',
  ].join(',');
  const MENU_BTN_SELS = [
    'ytd-menu-renderer yt-icon-button#button button',
    'ytd-menu-renderer button#button',
    'ytd-menu-renderer yt-icon-button#button',
    'ytd-menu-renderer #button',
    '[class*="menu-button"] button',
    'button[aria-label="Action menu"]',
    'button[aria-label="More actions"]',
  ];
  const MENU_ITEM_SEL = 'ytd-menu-service-item-renderer, ytd-menu-navigation-item-renderer, yt-list-item-view-model, tp-yt-paper-item, [role="menuitem"]';
  const POPUP_SEL = 'ytd-popup-container, tp-yt-iron-dropdown, yt-sheet-view-model, [role="menu"], [role="listbox"]';
  const RE_SAVE = /save to watch later/i;
  const RE_REMOVE = /remove from watch later/i;
  // A list item's own "Remove from <playlist>" option (Watch Later or yours).
  const RE_REMOVE_ITEM = /^\s*remove from\b/i;

  function visibleMenuItems() {
    return Array.from(document.querySelectorAll(MENU_ITEM_SEL)).filter((el) => {
      if (!el.closest(POPUP_SEL)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
  }

  function closeMenus() {
    for (const dd of document.querySelectorAll('tp-yt-iron-dropdown')) {
      try { if (typeof dd.close === 'function') dd.close(); } catch {}
    }
    const esc = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, composed: true };
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', esc));
  }

  async function viaMenu(card, pattern) {
    if (!card || !card.isConnected) throw new Error('Video card not found');
    card.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    card.dispatchEvent(new MouseEvent('mouseenter'));
    let button = null;
    for (const sel of MENU_BTN_SELS) if ((button = card.querySelector(sel))) break;
    if (!button) throw new Error('Video menu button not found');

    root.setAttribute('data-ownfeed-silent', '');
    try {
      closeMenus();
      await sleep(50);
      button.click();
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        await sleep(60);
        const item = visibleMenuItems().find((el) => pattern.test(el.textContent.replace(/\s+/g, ' ')));
        if (item) {
          const target = item.querySelector('tp-yt-paper-item, [role="menuitem"], button') || item;
          target.click();
          await sleep(150);
          return;
        }
      }
      throw new Error('Menu option not found');
    } finally {
      closeMenus();
      setTimeout(() => root.removeAttribute('data-ownfeed-silent'), 250);
    }
  }

  let apiWorks = true;

  async function addToWatchLater(id, card) {
    if (apiWorks) {
      try {
        await editWatchLater([{ action: 'ACTION_ADD_VIDEO', addedVideoId: id }]);
        return;
      } catch (err) {
        console.warn('[Ownfeed] Direct request failed, switching to YouTube\'s menu.', err);
        apiWorks = false;
      }
    }
    await viaMenu(card, RE_SAVE);
  }

  async function removeFromWatchLater(id, card) {
    if (apiWorks) {
      try {
        await editWatchLater([{ action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID', removedVideoId: id }]);
        return;
      } catch (err) {
        console.warn('[Ownfeed] Direct request failed, switching to YouTube\'s menu.', err);
        apiWorks = false;
      }
    }
    await viaMenu(card, RE_REMOVE);
  }

  // ---------- Small UI helpers ----------

  const ICONS = {
    clock: 'M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10 10-4.5 10-10S17.5 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z',
    check: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
    spin: 'M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46A7.93 7.93 0 0 0 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74A7.93 7.93 0 0 0 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z',
    error: 'M11 15h2v2h-2zm0-8h2v6h-2zm1-5C6.47 2 2 6.5 2 12s4.47 10 10 10 10-4.5 10-10S17.52 2 12 2zm0 18c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8z',
    bin: 'M16 9v10H8V9h8m-1.5-6h-5l-1 1H5v2h14V4h-3.5l-1-1zM18 7H6v12c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7z',
  };

  // YouTube enforces Trusted Types, which blocks innerHTML in the page world,
  // so every element here is built with DOM methods.
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function svgIcon(d) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
    return svg;
  }

  function makeEl(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key in node) node[key] = value;
      else node.setAttribute(key, value);
    }
    node.append(...children);
    return node;
  }

  let toastEl, toastTimer;
  function toast(message) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'ownfeed-toast';
      toastEl.setAttribute('role', 'status');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = message;
    toastEl.classList.add('ownfeed-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('ownfeed-show'), 2500);
  }

  function videoIdFromHref(href) {
    if (!href) return null;
    try {
      const url = new URL(href, location.origin);
      if (url.pathname !== '/watch') return null;
      return url.searchParams.get('v');
    } catch {
      return null;
    }
  }

  const listParam = () => new URLSearchParams(location.search).get('list');
  const isWatchLaterPage = () => location.pathname === '/playlist' && listParam() === 'WL';
  // Rows on a playlist page: classic, and YouTube's new layout (lockups).
  const PAGE_ROW_SEL = 'ytd-playlist-video-renderer, yt-lockup-view-model';
  const LOCKUP_ROW_SEL = 'ytd-browse[page-subtype="playlist"] yt-lockup-view-model';
  const LIST_ITEM_SEL = `ytd-playlist-video-renderer, ytd-playlist-panel-video-renderer, ${LOCKUP_ROW_SEL}`;
  // Never edited: Liked videos / Liked music (removing a video there unlikes it).
  const SKIP_LISTS = new Set(['LL', 'LM']);

  // Rows in YouTube's new layout (yt-lockup-view-model) don't expose their
  // data on the element, so it's looked up in the JSON YouTube loaded: the
  // page's initial data and the responses hook.js kept. Keyed by playlist and
  // video, so the same video in another list can't be mistaken for this one.
  const lockups = new Map(); // "listId|videoId" -> lockupViewModel
  const indexedSources = new WeakSet();

  function lockupListId(vm) {
    try {
      const own = vm.rendererContext.commandContext.onTap.innertubeCommand.watchEndpoint.playlistId;
      if (own) return own;
    } catch {}
    const stack = [vm];
    for (let n = 0; stack.length && n < 2000; n++) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      if (node.watchEndpoint && node.watchEndpoint.playlistId) return node.watchEndpoint.playlistId;
      for (const value of Object.values(node)) if (value && typeof value === 'object') stack.push(value);
    }
    return '';
  }

  function indexLockups(json) {
    const stack = [json];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      const vm = node.lockupViewModel;
      if (vm && typeof vm === 'object' && vm.contentId) {
        lockups.set(`${lockupListId(vm)}|${vm.contentId}`, vm);
        continue;
      }
      for (const value of Object.values(node)) if (value && typeof value === 'object') stack.push(value);
    }
  }

  function lockupData(row) {
    const key = `${listParam() || ''}|${rowVideoId(row)}`;
    if (!lockups.has(key)) {
      const captured = window.__ownfeedCaptured;
      for (const src of [window.ytInitialData, ...((captured && captured.responses) || [])]) {
        if (src && typeof src === 'object' && !indexedSources.has(src)) {
          indexedSources.add(src);
          indexLockups(src);
        }
      }
    }
    return lockups.get(key) || null;
  }

  function rowData(row) {
    if (row.matches('yt-lockup-view-model')) return lockupData(row);
    return row.data || (row.__data && row.__data.data) || (row.polymerController && row.polymerController.data) || null;
  }

  // On a playlist you can edit, YouTube puts its own "Remove from <playlist>"
  // action (a playlistEditEndpoint) in every row's data. Finding it is how
  // Ownfeed tells your playlists from other people's, which stay untouched.
  // Only an action for `listId` counts: rows in the new layout also carry
  // YouTube's "Save to Watch later" toggle, whose undo is a remove action
  // for Watch Later, on every list.
  function findRemoveAction(data, listId, depth = 0) {
    if (!data || typeof data !== 'object' || depth > 30) return null;
    const ep = data.playlistEditEndpoint;
    const action = ep && Array.isArray(ep.actions) && ep.actions.find((a) => /^ACTION_REMOVE_VIDEO/.test(a.action));
    if (action && (!ep.playlistId || ep.playlistId === listId)) {
      return { playlistId: ep.playlistId || null, setVideoId: action.setVideoId || null };
    }
    for (const value of Array.isArray(data) ? data : Object.values(data)) {
      const hit = findRemoveAction(value, listId, depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  const removeInfoCache = new WeakMap(); // row data -> { listId, info } (rows get reused)
  function itemRemoveInfo(item) {
    const data = rowData(item);
    if (!data) return null;
    const list = listParam();
    let hit = removeInfoCache.get(data);
    if (!hit || hit.listId !== list) {
      hit = { listId: list, info: findRemoveAction(data, list) };
      removeInfoCache.set(data, hit);
    }
    return hit.info;
  }

  // The playlist this list item belongs to, if Ownfeed may edit it: Watch
  // Later (its page, or the side panel while watching from it), or one of your
  // own playlists when that setting is on. Otherwise null.
  function editableListId(item) {
    if (!item) return null;
    const inPanel = item.matches('ytd-playlist-panel-video-renderer');
    if (location.pathname !== (inPanel ? '/watch' : '/playlist')) return null;
    const list = listParam();
    if (!list || SKIP_LISTS.has(list)) return null;
    if (list === 'WL') return 'WL';
    if (!setting('ownplaylists')) return null;
    return itemRemoveInfo(item) ? list : null;
  }

  const listName = (listId) => (listId === 'WL' ? 'Watch later' : 'this playlist');

  // ---------- Quick Watch Later button ----------
  // A button is placed in the top-left corner of each thumbnail the first
  // time you hover it (and of the inline preview that replaces it). YouTube
  // keeps its own hover buttons top-right and its badges along the bottom, so
  // nothing ever pushes it around. It only shows while hovered, and it reads
  // the video from its own thumbnail when clicked, so it can never act on a
  // different video.

  const THUMB_HOST_SEL = 'ytd-thumbnail, yt-thumbnail-view-model';
  // YouTube badges that can sit in the top-left corner (e.g. "New").
  const BADGE_SEL = 'yt-thumbnail-overlay-badge-view-model, yt-thumbnail-badge-view-model, badge-shape, ytd-badge-supported-renderer, ytd-thumbnail-overlay-time-status-renderer';

  const savedState = new Map(); // videoId -> 'added'
  const busy = new Set(); // videoIds with a request in flight
  let lastThumbId = null; // the inline preview always belongs to the last hovered thumbnail
  let lastCard = null;

  function makeWlWrap() {
    const b = makeEl('button', { type: 'button', className: 'ownfeed-wl-btn' });
    b.setAttribute('aria-label', 'Watch later');
    b.append(svgIcon(ICONS.clock), makeEl('span', { className: 'ownfeed-wl-label', textContent: 'Watch later' }));
    return makeEl('div', { className: 'ownfeed-wl-wrap' }, [b]);
  }

  // Put a button wrap in the top-left corner of `box` (once) and return the button.
  function ensureCornerButton(box) {
    let wrap = box.querySelector(':scope > .ownfeed-wl-wrap');
    if (!wrap) {
      if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
      wrap = makeWlWrap();
      box.appendChild(wrap);
    }
    return wrap.firstChild;
  }

  function setButtonState(b, state) {
    b.dataset.state = state;
    const icon = { busy: ICONS.spin, added: ICONS.check, error: ICONS.error }[state] || ICONS.clock;
    b.querySelector('svg').replaceWith(svgIcon(icon));
    const label = { busy: 'Saving…', added: 'Added · click to undo', error: 'Failed · click to retry' }[state] || 'Watch later';
    b.querySelector('.ownfeed-wl-label').textContent = label;
    b.setAttribute('aria-label', label);
  }

  function renderButton(b, id) {
    if (b.dataset.id !== id || b.dataset.state === 'error' && !busy.has(id)) {
      b.dataset.id = id;
      setButtonState(b, busy.has(id) ? 'busy' : savedState.get(id) || 'idle');
    }
    b.hidden = false;
  }

  function refreshButtonsFor(id, state) {
    for (const b of document.querySelectorAll(`.ownfeed-wl-btn[data-id="${CSS.escape(id)}"]`)) setButtonState(b, state);
  }

  // Mark badges under the button; CSS fades them out while the thumbnail is
  // hovered, so the button never sits on top of text.
  function coverBadges(host, b) {
    const r = b.getBoundingClientRect();
    for (const el of host.querySelectorAll(BADGE_SEL)) {
      if (el.closest('.ownfeed-wl-wrap')) continue;
      const q = el.getBoundingClientRect();
      const hit = q.width > 0 && q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top;
      if (el.hasAttribute('data-ownfeed-covered') !== hit) el.toggleAttribute('data-ownfeed-covered', hit);
    }
  }

  function hostVideoId(host) {
    const link = host.closest('a[href]') || host.querySelector('a[href]');
    return videoIdFromHref(link && link.getAttribute('href'));
  }

  function onMouseOver(e) {
    if (!setting('quickwatchlater') || isWatchLaterPage()) return;
    const t = e.target;
    if (!(t instanceof Element) || t.closest('.ownfeed-wl-btn')) return;

    const preview = t.closest('ytd-video-preview');
    if (preview) {
      if (lastThumbId) renderButton(ensureCornerButton(preview.querySelector('#media-container') || preview), lastThumbId);
      return;
    }

    const host = t.closest(THUMB_HOST_SEL);
    if (!host) return;
    const id = hostVideoId(host);
    if (!id) {
      // Thumbnail was reused for a Short / playlist: hide any old button.
      const old = host.querySelector('.ownfeed-wl-btn');
      if (old) old.hidden = true;
      for (const el of host.querySelectorAll('[data-ownfeed-covered]')) el.removeAttribute('data-ownfeed-covered');
      return;
    }
    lastThumbId = id;
    lastCard = host.closest(CARD_SEL);
    host.classList.add('ownfeed-host');
    const b = ensureCornerButton(host);
    renderButton(b, id);
    coverBadges(host, b);
  }

  function swallow(e) {
    if (e.target instanceof Element && e.target.closest('.ownfeed-wl-btn, .ownfeed-bin')) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }

  async function onButtonClick(e) {
    const b = e.target instanceof Element && e.target.closest('.ownfeed-wl-btn');
    if (!b) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const id = b.dataset.id;
    if (!id || busy.has(id)) return;
    const card = b.closest('ytd-video-preview') ? lastCard : b.closest(CARD_SEL) || lastCard;
    const removing = savedState.get(id) === 'added';
    busy.add(id);
    refreshButtonsFor(id, 'busy');
    try {
      if (removing) {
        await removeFromWatchLater(id, card);
        savedState.delete(id);
        toast('Removed from Watch later');
      } else {
        await addToWatchLater(id, card);
        savedState.set(id, 'added');
        toast('Saved to Watch later');
      }
      busy.delete(id);
      refreshButtonsFor(id, savedState.get(id) || 'idle');
    } catch (err) {
      console.warn('[Ownfeed]', err);
      busy.delete(id);
      refreshButtonsFor(id, 'error');
      toast(removing
        ? "Couldn't undo here. Remove it from your Watch later page instead."
        : "Couldn't save to Watch later. Details are in the console (F12).");
    }
  }

  // ---------- Bulk removal (Watch Later and your playlists) ----------

  const selected = new Set(); // videoIds
  const setVideoIds = new Map(); // videoId -> setVideoId (YouTube's per-entry id)
  let lastClickedIndex = -1;
  let bar, countEl, removeBtn, confirmTimer = null, removing = false;

  function listRows() {
    const page = document.querySelector('ytd-browse[page-subtype="playlist"]:not([hidden])');
    if (!page) return [];
    return Array.from(page.querySelectorAll(PAGE_ROW_SEL)).filter((row) => !row.hasAttribute('data-ownfeed-removed'));
  }

  function rowVideoId(row) {
    const link = row.querySelector('a#thumbnail[href], a#video-title[href], a[href*="/watch?v="]');
    const id = videoIdFromHref(link && link.getAttribute('href'));
    if (id) return id;
    // New layout: the video id is also in the row's class (content-id-…).
    const host = row.querySelector('[class*="content-id-"]');
    const m = host && /\bcontent-id-([\w-]{6,})/.exec(host.className);
    return m ? m[1] : null;
  }

  function rowProgress(row) {
    let best = 0;
    const els = row.querySelectorAll('#progress, [class*="ProgressBarSegment"], [class*="progress-bar"] [style*="width"], [class*="ProgressBar"] [style*="width"]');
    for (const el of els) {
      const m = /([\d.]+)%/.exec(el.style.width || '');
      if (m) best = Math.max(best, parseFloat(m[1]));
    }
    return best;
  }

  function buildBar() {
    const button = (act, text, extra = {}) =>
      makeEl('button', { type: 'button', dataset: { act }, textContent: text, ...extra });
    countEl = makeEl('span', { className: 'ownfeed-count', textContent: '0 selected' });
    removeBtn = button('remove', 'Remove', { className: 'ownfeed-danger' });
    bar = makeEl('div', { className: 'ownfeed-bar' }, [
      countEl,
      button('all', 'Select all'),
      button('watched', 'Select watched', { title: "Videos you've watched at least 90% of" }),
      button('none', 'Clear'),
      removeBtn,
    ]);
    bar.addEventListener('click', onBarClick);
    document.body.appendChild(bar);
  }

  function updateBar(rows) {
    const show = setting('bulkremove') && rows.length > 0 && !!editableListId(rows[0]);
    bar.classList.toggle('ownfeed-show', show);
    if (!show) return;
    countEl.textContent = `${selected.size} selected`;
    if (!removeBtn.classList.contains('ownfeed-confirm') && !removing) {
      removeBtn.textContent = selected.size ? `Remove ${selected.size}` : 'Remove';
    }
    removeBtn.disabled = selected.size === 0 || removing;
  }

  function syncRows() {
    if (!bar) return;
    const rows = listRows();
    if (!rows.length || !editableListId(rows[0])) {
      bar.classList.remove('ownfeed-show');
      for (const check of document.querySelectorAll('.ownfeed-check')) check.remove();
      return;
    }
    const present = new Set();
    for (const row of rows) {
      const id = rowVideoId(row);
      if (!id) continue;
      present.add(id);
      row.dataset.ownfeedId = id;
      const setVideoId = itemSetVideoId(row);
      if (setVideoId) setVideoIds.set(id, setVideoId);

      let check = row.querySelector(':scope > .ownfeed-check');
      if (!check) {
        check = document.createElement('div');
        check.className = 'ownfeed-check';
        check.title = 'Select (shift-click to select a range)';
        check.appendChild(makeEl('input', { type: 'checkbox' }));
        check.addEventListener('click', onCheckClick, true);
        row.prepend(check);
      }
      const isSelected = selected.has(id);
      check.firstChild.checked = isSelected;
      row.toggleAttribute('data-ownfeed-selected', isSelected);
    }
    // Drop selections for rows that are no longer on the page.
    for (const id of selected) if (!present.has(id)) selected.delete(id);
    updateBar(rows);
  }

  function onCheckClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const row = e.currentTarget.closest('[data-ownfeed-id]');
    const rows = listRows();
    const index = rows.indexOf(row);
    const id = row && row.dataset.ownfeedId;
    if (!id) return;
    const select = !selected.has(id);

    if (e.shiftKey && lastClickedIndex >= 0 && lastClickedIndex < rows.length) {
      const [a, b] = [Math.min(index, lastClickedIndex), Math.max(index, lastClickedIndex)];
      for (let i = a; i <= b; i++) {
        const rid = rows[i].dataset.ownfeedId;
        if (rid) select ? selected.add(rid) : selected.delete(rid);
      }
    } else {
      select ? selected.add(id) : selected.delete(id);
    }
    lastClickedIndex = index;
    resetConfirm();
    syncRows();
  }

  function resetConfirm() {
    clearTimeout(confirmTimer);
    if (removeBtn) removeBtn.classList.remove('ownfeed-confirm');
  }

  async function onBarClick(e) {
    const act = e.target.closest('button') && e.target.closest('button').dataset.act;
    if (!act || removing) return;
    const rows = listRows();

    if (act === 'all') {
      rows.forEach((r) => r.dataset.ownfeedId && selected.add(r.dataset.ownfeedId));
    } else if (act === 'watched') {
      rows.forEach((r) => r.dataset.ownfeedId && rowProgress(r) >= 90 && selected.add(r.dataset.ownfeedId));
    } else if (act === 'none') {
      selected.clear();
    } else if (act === 'remove') {
      if (!selected.size) return;
      if (!removeBtn.classList.contains('ownfeed-confirm')) {
        removeBtn.classList.add('ownfeed-confirm');
        removeBtn.textContent = `Confirm: remove ${selected.size}?`;
        confirmTimer = setTimeout(() => {
          resetConfirm();
          syncRows();
        }, 4000);
        return;
      }
      resetConfirm();
      await removeSelected();
      return;
    }
    if (act !== 'remove') resetConfirm();
    syncRows();
  }

  function markRemoved(id) {
    selected.delete(id);
    for (const row of document.querySelectorAll(`[data-ownfeed-id="${CSS.escape(id)}"]`)) {
      row.setAttribute('data-ownfeed-removed', '');
    }
  }

  async function removeSelected() {
    const rows = listRows();
    const listId = rows.length ? editableListId(rows[0]) : null;
    if (!listId) return;
    removing = true;
    const ids = Array.from(selected);
    let done = 0;
    removeBtn.disabled = true;
    const progress = () => (removeBtn.textContent = `Removing ${done}/${ids.length}…`);
    try {
      let i = 0;
      // Fast path: YouTube's API, 50 at a time.
      while ((apiWorks || listId !== 'WL') && i < ids.length) {
        const chunk = ids.slice(i, i + 50);
        progress();
        try {
          await editPlaylist(listId, chunk.map((id) =>
            setVideoIds.has(id)
              ? { action: 'ACTION_REMOVE_VIDEO', setVideoId: setVideoIds.get(id) }
              : { action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID', removedVideoId: id }
          ));
        } catch (err) {
          console.warn('[Ownfeed] Direct request failed, switching to YouTube\'s menu.', err);
          if (listId === 'WL') apiWorks = false;
          break;
        }
        chunk.forEach(markRemoved);
        done += chunk.length;
        i += chunk.length;
      }
      // Fallback: each video's own "Remove from …" menu option, one by one.
      for (; i < ids.length; i++) {
        const id = ids[i];
        progress();
        const row = document.querySelector(`[data-ownfeed-id="${CSS.escape(id)}"]:not([data-ownfeed-removed])`);
        await viaMenu(row, RE_REMOVE_ITEM);
        markRemoved(id);
        done++;
        await sleep(200);
      }
      toast(`Removed ${done} video${done === 1 ? '' : 's'} from ${listName(listId)}`);
    } catch (err) {
      console.warn('[Ownfeed]', err);
      toast(`Removed ${done} of ${ids.length}, then hit an error. Details are in the console (F12).`);
    } finally {
      removing = false;
      syncRows();
    }
  }

  // ---------- Bin button on list items (Watch Later and your playlists) ----------

  function itemSetVideoId(item) {
    const data = rowData(item);
    const info = itemRemoveInfo(item);
    return (data && (data.setVideoId || data.playlistSetVideoId)) || (info && info.setVideoId) || null;
  }

  function syncBins() {
    if (!setting('binbutton')) return; // CSS hides any existing bins
    for (const item of document.querySelectorAll(LIST_ITEM_SEL)) {
      const listId = editableListId(item);
      if (!listId || item.hasAttribute('data-ownfeed-removed')) {
        const stale = item.querySelector('.ownfeed-bin'); // e.g. a reused row, now on someone else's playlist
        if (stale) stale.remove();
        continue;
      }
      // Classic rows: YouTube's ⋮ menu. New layout: its menu button's wrapper.
      const menu = item.querySelector('ytd-menu-renderer#menu, #menu, .ytLockupMetadataViewModelMenuButton');
      const already = menu ? menu.previousElementSibling : item.querySelector(':scope > .ownfeed-bin');
      if (already && already.classList.contains('ownfeed-bin')) continue;
      const label = `Remove from ${listName(listId)}`;
      const bin = makeEl('button', { type: 'button', className: 'ownfeed-bin', title: label });
      bin.setAttribute('aria-label', label);
      bin.appendChild(svgIcon(ICONS.bin));
      if (menu) menu.before(bin);
      else item.appendChild(bin);
    }
  }

  async function onBinClick(e) {
    const bin = e.target instanceof Element && e.target.closest('.ownfeed-bin');
    if (!bin) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (bin.dataset.state === 'busy') return;
    const item = bin.closest(LIST_ITEM_SEL);
    const link = item && item.querySelector('a[href*="/watch?v="]');
    const id = videoIdFromHref(link && link.getAttribute('href'));
    const listId = editableListId(item);
    if (!item || !id || !listId) return;

    bin.dataset.state = 'busy';
    bin.querySelector('svg').replaceWith(svgIcon(ICONS.spin));
    try {
      try {
        // Preferred: YouTube's own "Remove from …" option, so the list, the
        // count and "up next" in the side panel all update properly.
        await viaMenu(item, RE_REMOVE_ITEM);
      } catch (menuErr) {
        console.info('[Ownfeed] Menu removal failed, using a direct request.', menuErr);
        const setVideoId = itemSetVideoId(item);
        await editPlaylist(listId, [
          setVideoId
            ? { action: 'ACTION_REMOVE_VIDEO', setVideoId }
            : { action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID', removedVideoId: id },
        ]);
        item.setAttribute('data-ownfeed-removed', '');
      }
      toast(`Removed from ${listName(listId)}`);
    } catch (err) {
      console.warn('[Ownfeed]', err);
      toast("Couldn't remove it. Details are in the console (F12).");
    } finally {
      if (bin.isConnected) {
        delete bin.dataset.state;
        bin.querySelector('svg').replaceWith(svgIcon(ICONS.bin));
      }
    }
  }

  // ---------- Lock the order (Watch Later and your playlists) ----------
  // YouTube starts a drag as soon as the mouse moves while pressed on a list
  // item. While locked, movement during a press on an editable list item is
  // hidden from YouTube, so clicks still work but nothing can be dragged.

  let pressOnList = false;

  function onPressStart(e) {
    const item = e.target instanceof Element ? e.target.closest(LIST_ITEM_SEL) : null;
    pressOnList = setting('lockorder') && !!editableListId(item);
  }

  function onPressMove(e) {
    if (pressOnList && (e.type === 'touchmove' || e.buttons)) e.stopImmediatePropagation();
  }

  function onDragStart(e) {
    const item = e.target instanceof Element ? e.target.closest(LIST_ITEM_SEL) : null;
    if (setting('lockorder') && editableListId(item)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }

  function updateContext() {
    // On an editable list (Watch Later or yours): CSS hides the drag handles.
    const first = location.pathname === '/watch'
      ? document.querySelector('ytd-playlist-panel-video-renderer')
      : listRows()[0];
    const editable = !!editableListId(first);
    if (root.hasAttribute('data-ownfeed-listcontext') !== editable) root.toggleAttribute('data-ownfeed-listcontext', editable);
  }

  // ---------- Keep the playlist panel open or closed ----------
  // YouTube collapses the playlist panel beside the video when you go
  // fullscreen, and leaves it collapsed when you come back. Ownfeed remembers
  // whether you last opened or closed it yourself (a click or key press on
  // the panel's header just before it changed), and puts it back whenever
  // YouTube changes it on its own, and on every new video.

  const PANEL_SEL = 'ytd-watch-flexy ytd-playlist-panel-renderer[collapsible]';
  const PANEL_KEY = 'ownfeed:playlistPanelCollapsed';
  const USER_WINDOW_MS = 1500; // a change this soon after your click is yours
  let lastPanelInput = 0;
  let panelRestores = []; // recent restore times, to never fight YouTube in a loop
  const watchedPanels = new WeakSet();

  function wantCollapsed() {
    try {
      return localStorage.getItem(PANEL_KEY) === '1';
    } catch {
      return false;
    }
  }

  function rememberCollapsed(collapsed) {
    try {
      localStorage.setItem(PANEL_KEY, collapsed ? '1' : '0');
    } catch {}
  }

  function onPanelInput(e) {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('ytd-playlist-panel-renderer #header-contents, ytd-playlist-panel-renderer .header')) {
      lastPanelInput = Date.now();
    }
  }

  function restorePanel(panel) {
    if (!setting('keeppanel') || document.fullscreenElement || !panel.isConnected) return;
    const want = wantCollapsed();
    if (panel.hasAttribute('collapsed') === want) return;
    const now = Date.now();
    panelRestores = panelRestores.filter((t) => now - t < 10000);
    if (panelRestores.length >= 5) return; // YouTube keeps changing it: let it be
    panelRestores.push(now);
    panel.collapsed = want; // YouTube's own property; its toggle button does the same
  }

  function onPanelChange(records) {
    for (const { target: panel } of records) {
      if (Date.now() - lastPanelInput < USER_WINDOW_MS) {
        rememberCollapsed(panel.hasAttribute('collapsed'));
      } else {
        restorePanel(panel);
      }
    }
  }
  const panelObserver = new MutationObserver(onPanelChange);

  function syncPanels() {
    if (location.pathname !== '/watch') return;
    for (const panel of document.querySelectorAll(PANEL_SEL)) {
      if (watchedPanels.has(panel)) continue;
      watchedPanels.add(panel);
      panelObserver.observe(panel, { attributes: true, attributeFilter: ['collapsed'] });
      restorePanel(panel);
    }
  }

  function restoreAllPanels() {
    panelRestores = [];
    for (const panel of document.querySelectorAll(PANEL_SEL)) restorePanel(panel);
  }

  // ---------- Startup ----------

  function start() {
    try {
      document.addEventListener('mouseover', onMouseOver, true);
      document.addEventListener('click', onButtonClick, true);
      for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'dblclick']) {
        document.addEventListener(type, swallow, true);
      }
    } catch (err) {
      console.error('[Ownfeed] Watch later button failed to start', err);
    }
    try {
      buildBar();
    } catch (err) {
      console.error('[Ownfeed] Bulk remove failed to start', err);
    }
    document.addEventListener('click', onBinClick, true);
    for (const type of ['mousedown', 'pointerdown', 'touchstart']) window.addEventListener(type, onPressStart, true);
    for (const type of ['mouseup', 'pointerup', 'touchend', 'touchcancel']) {
      window.addEventListener(type, () => (pressOnList = false), true);
    }
    for (const type of ['mousemove', 'pointermove', 'touchmove']) window.addEventListener(type, onPressMove, true);
    window.addEventListener('dragstart', onDragStart, true);
    window.addEventListener('click', onPanelInput, true);
    window.addEventListener('keydown', onPanelInput, true);
    // Leaving fullscreen: put the panel back once YouTube has finished its own changes.
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement) setTimeout(restoreAllPanels, 300);
    });

    let queued = false;
    const queueSync = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        updateContext();
        syncRows();
        syncBins();
        syncPanels();
      });
    };
    new MutationObserver(queueSync).observe(document.body, { childList: true, subtree: true });
    // Pick up settings changes made in the popup.
    new MutationObserver(queueSync).observe(root, { attributes: true });
    document.addEventListener('yt-navigate-finish', () => {
      panelRestores = [];
      setTimeout(restoreAllPanels, 300); // a new video in the same playlist reuses the panel
      selected.clear();
      lastClickedIndex = -1;
      queueSync();
    });
    queueSync();
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
