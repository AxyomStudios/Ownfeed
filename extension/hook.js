// Ownfeed: runs in the page before YouTube's own code. It watches the
// requests YouTube itself makes to its API and keeps a copy of the sign-in
// headers, so page.js can send its Watch Later requests exactly the way
// YouTube does (no guessing at Google's current signature format).
// It also keeps the last few page-data responses (the browse endpoint): rows
// in YouTube's new list layout don't expose their data on the element, so
// page.js looks it up there.
(() => {
  'use strict';
  const WANTED = ['authorization', 'x-goog-authuser', 'x-goog-pageid', 'x-goog-visitor-id', 'x-youtube-bootstrap-logged-in'];
  const store = (window.__ownfeedCaptured = window.__ownfeedCaptured || { headers: {}, at: 0, responses: [] });
  const KEEP_RESPONSES = 10;

  function isBrowse(url) {
    try {
      return new URL(String(url), location.origin).pathname === '/youtubei/v1/browse';
    } catch {
      return false;
    }
  }

  function keepResponse(json) {
    if (!json || typeof json !== 'object') return;
    store.responses.push(json);
    if (store.responses.length > KEEP_RESPONSES) store.responses.shift();
  }

  function isApi(url) {
    try {
      return new URL(String(url), location.origin).pathname.startsWith('/youtubei/');
    } catch {
      return false;
    }
  }

  function remember(name, value) {
    const key = String(name).toLowerCase();
    if (!WANTED.includes(key) || value == null) return;
    store.headers[key] = String(value);
    if (key === 'authorization') store.at = Date.now();
  }

  function rememberAll(headers) {
    if (!headers) return;
    if (typeof headers.forEach === 'function' && !Array.isArray(headers)) {
      headers.forEach((value, name) => remember(name, value)); // Headers object
    } else if (Array.isArray(headers)) {
      for (const [name, value] of headers) remember(name, value);
    } else if (typeof headers === 'object') {
      for (const name of Object.keys(headers)) remember(name, headers[name]);
    }
  }

  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      const url = input && typeof input === 'object' && 'url' in input ? input.url : input;
      if (isApi(url) && !(init && init.__ownfeed)) {
        if (input instanceof Request) rememberAll(input.headers);
        if (init && init.headers) rememberAll(init.headers);
      }
    } catch {}
    const result = origFetch.apply(this, arguments);
    try {
      const url = input && typeof input === 'object' && 'url' in input ? input.url : input;
      if (isBrowse(url) && !(init && init.__ownfeed)) {
        // Registered before YouTube's own handler, so the clone is taken
        // before YouTube reads the body.
        result.then((r) => r.clone().json()).then(keepResponse, () => {});
      }
    } catch {}
    return result;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSet = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__ownfeedApi = isApi(url);
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    try {
      if (this.__ownfeedApi) remember(name, value);
    } catch {}
    return origSet.apply(this, arguments);
  };
})();
