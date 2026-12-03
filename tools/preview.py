#!/usr/bin/env python3
"""Load the extension into Chromium, open real YouTube pages and record what
the Watch later button does: screenshots plus a JSON report.

Runs inside Microsoft's Playwright image; use tools/preview.sh, which mounts
the repo and an output folder:

    tools/preview.sh                 # search results + watch page sidebar
    tools/preview.sh "lofi hip hop"  # different search

Signed in when tools/preview.sh finds the test account's profile (made by
tools/login.sh): then it also captures the subscriptions feed and Watch later,
and records which row layout YouTube served (classic or the new lockups).
Signed out otherwise, or with OWNFEED_SIGNED_OUT=1.

Ownfeed's settings start from its defaults on every run (the signed-in profile
is kept between runs, so they're reset). Override them with OWNFEED_SETTINGS:

    OWNFEED_SETTINGS=all tools/preview.sh                     # every option on
    OWNFEED_SETTINGS='{"hideLive": true}' tools/preview.sh    # just these
"""

import hashlib
import json
import os
import re
import sys
import contextlib
import tempfile
from playwright.sync_api import sync_playwright

EXT = os.path.abspath(os.environ.get("OWNFEED_EXT", "/ext"))
OUT = os.path.abspath(os.environ.get("OWNFEED_OUT", "/out"))
QUERY = sys.argv[1] if len(sys.argv) > 1 else "space documentary"
THUMBS = 3
# The test account's saved profile, mounted by preview.sh when it exists.
PROFILE = os.environ.get("OWNFEED_PROFILE", "/profile")
SIGNED_IN = os.path.isdir(PROFILE) and bool(os.listdir(PROFILE))

# A public playlist YouTube serves in its new layout (yt-lockup-view-model rows).
NEW_LAYOUT_LIST = "PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI"
# Test only: makes that list look like one of yours, by adding a remove action
# to each row in this browser's copy of the page data, so the list tools can
# be checked in the new layout. The test never presses Remove (and YouTube
# would refuse it on someone else's list anyway).
FAKE_EDITABLE = """(() => {
  const LIST = %r;
  if (new URLSearchParams(location.search).get('list') !== LIST) return;
  const fake = (json) => {
    const stack = [json];
    while (stack.length) {
      const n = stack.pop();
      if (!n || typeof n !== 'object') continue;
      const vm = n.lockupViewModel;
      if (vm && vm.contentId) {
        vm.ownfeedPreviewFake = {playlistEditEndpoint: {playlistId: LIST,
          actions: [{action: 'ACTION_REMOVE_VIDEO', setVideoId: 'preview-' + vm.contentId}]}};
        continue;
      }
      for (const v of Object.values(n)) if (v && typeof v === 'object') stack.push(v);
    }
    return json;
  };
  let data;
  Object.defineProperty(window, 'ytInitialData', {configurable: true, get: () => data, set: (v) => { data = fake(v); }});
})()""" % NEW_LAYOUT_LIST

SETTINGS = os.environ.get("OWNFEED_SETTINGS", "").strip()

report = {"signed_in_profile": SIGNED_IN, "query": QUERY, "pages": [], "console": [], "errors": []}


def unpacked_extension_id(path):
    """Chromium's id for an unpacked extension: sha256 of its path, a-p encoded."""
    digest = hashlib.sha256(path.encode()).hexdigest()[:32]
    return digest.translate(str.maketrans("0123456789abcdef", "abcdefghijklmnop"))


def dismiss_consent(page):
    """UK/EU cookie consent: a separate page or a dialog that appears after
    load. Reject (only the cookies YouTube needs)."""
    # The button's accessible name is a long description; match its visible text.
    btn = page.locator("button:visible", has_text=re.compile(r"^\s*Reject all\s*$", re.I))
    try:
        btn.first.wait_for(state="visible", timeout=6000)
    except Exception:
        return False
    btn.first.click()
    page.wait_for_timeout(1500)
    return True


def open_page(page, url):
    page.goto(url, wait_until="domcontentloaded")
    if dismiss_consent(page) and page.url.split("?")[0] != url.split("?")[0]:
        page.goto(url, wait_until="domcontentloaded")
    page.wait_for_timeout(2500)


def rect(el):
    return el.bounding_box() if el and el.count() else None


def probe_thumbnail(page, host, label, idx):
    """Hover one thumbnail and record where our button is and what it overlaps."""
    # Centre it, so YouTube's sticky header and filter chips aren't on top.
    host.evaluate("h => h.scrollIntoView({block: 'center'})")
    page.wait_for_timeout(300)
    # force: YouTube may already be playing a preview on top of this thumbnail.
    host.hover(force=True)
    page.wait_for_timeout(600)
    btn = host.locator(".ownfeed-wl-btn")
    # One in-page snapshot, so a layout shift can't land between two measurements.
    snap = host.evaluate(
        """(h) => {
            const hr = h.getBoundingClientRect();
            const b = h.querySelector('.ownfeed-wl-btn');
            const out = { thumb_box: { x: hr.x, y: hr.y, width: hr.width, height: hr.height }, button: null, overlaps: [] };
            if (!b || b.hidden || !b.getBoundingClientRect().width) return out;
            const r = b.getBoundingClientRect();
            const cs = getComputedStyle(b);
            out.button = { offset_left: Math.round(r.left - hr.left), offset_top: Math.round(r.top - hr.top),
                           width: Math.round(r.width), height: Math.round(r.height), opacity: cs.opacity,
                           host_position: getComputedStyle(h).position, host_display: getComputedStyle(h).display };
            out.overlaps = Array.from(h.querySelectorAll('button, [role="button"], badge-shape, yt-icon'))
              .filter(el => !el.closest('.ownfeed-wl-wrap'))
              .map(el => [el, el.getBoundingClientRect()])
              .filter(([el, q]) => q.width && q.height && getComputedStyle(el).visibility !== 'hidden'
                && getComputedStyle(el.closest('[data-ownfeed-covered]') || el).opacity !== '0'
                && q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top)
              .map(([el]) => {
                const name = el.getAttribute('aria-label') || el.textContent.trim().slice(0, 30) || el.tagName.toLowerCase();
                const where = [];
                for (let n = el; n && n !== h; n = n.parentElement) where.push(n.tagName.toLowerCase() + (n.className && typeof n.className === 'string' ? '.' + n.className.trim().split(/\\s+/)[0] : ''));
                return { name, path: where.reverse().join(' > '), z: getComputedStyle(el.closest('[class]') || el).zIndex };
              });
            out.button.z = getComputedStyle(b.parentElement).zIndex;
            return out;
        }"""
    )
    hb = snap["thumb_box"]
    result = {"thumb": idx, **snap}
    pad = 12
    clip = {"x": max(hb["x"] - pad, 0), "y": max(hb["y"] - pad, 0),
            "width": hb["width"] + 2 * pad, "height": hb["height"] + 2 * pad}
    shot = f"{label}-thumb{idx}-hover.png"
    page.screenshot(path=os.path.join(OUT, shot), clip=clip)
    result["screenshots"] = [shot]

    if result["button"]:
        btn.first.hover(force=True)
        page.wait_for_timeout(400)
        shot = f"{label}-thumb{idx}-button-hover.png"
        page.screenshot(path=os.path.join(OUT, shot), clip=clip)
        result["screenshots"].append(shot)
        result["label_on_hover"] = btn.first.inner_text().strip()

    # Inline preview (if YouTube starts one): our button should be in it too.
    host.hover(force=True)
    page.wait_for_timeout(3500)
    preview = page.locator("ytd-video-preview:visible")
    if preview.count():
        pbtn = preview.locator(".ownfeed-wl-btn")
        pb = rect(preview.first)
        result["preview"] = {"button_visible": bool(pbtn.count() and pbtn.first.is_visible())}
        if result["preview"]["button_visible"]:
            bb = pbtn.first.bounding_box()
            result["preview"]["offset_left"] = round(bb["x"] - pb["x"])
            result["preview"]["offset_top"] = round(bb["y"] - pb["y"])
        shot = f"{label}-thumb{idx}-preview.png"
        page.screenshot(path=os.path.join(OUT, shot), clip=pb)
        result["screenshots"].append(shot)
    page.mouse.move(0, 0)
    page.wait_for_timeout(300)
    return result


def probe_page(page, label, url, host_sel):
    open_page(page, url)
    page.screenshot(path=os.path.join(OUT, f"{label}-page.png"))
    # Only thumbnails of regular videos (Shorts, playlists and channels get no button).
    page.evaluate(
        """(sel) => document.querySelectorAll(sel).forEach((h) => {
            const a = h.closest('a[href]') || h.querySelector('a[href]');
            h.toggleAttribute('data-probe', !!a && a.getAttribute('href').startsWith('/watch'));
        })""",
        host_sel.replace(":visible", ""),
    )
    hosts = page.locator(host_sel).and_(page.locator("[data-probe]"))
    entry = {"label": label, "url": page.url, "thumbnails_found": hosts.count(), "results": []}
    for i in range(min(THUMBS, hosts.count())):
        try:
            entry["results"].append(probe_thumbnail(page, hosts.nth(i), label, i + 1))
        except Exception as e:  # keep going; one odd thumbnail shouldn't end the run
            entry["results"].append({"thumb": i + 1, "error": str(e)[:2000]})
    report["pages"].append(entry)
    return entry


def apply_settings(ctx):
    """Reset Ownfeed's stored settings to its defaults, then apply SETTINGS."""
    page = ctx.new_page()
    page.goto(f"chrome-extension://{unpacked_extension_id(EXT)}/popup.html")
    report["settings"] = page.evaluate("""async (wanted) => {
        await chrome.storage.sync.clear();
        const set = wanted === 'all'
            ? Object.fromEntries(Object.keys(OWNFEED_DEFAULTS).map(k => [k, true]))
            : JSON.parse(wanted || '{}');
        await chrome.storage.sync.set(set);
        return chrome.storage.sync.get(OWNFEED_DEFAULTS);
    }""", SETTINGS)
    page.close()


def capture_signed_in(page, name, url):
    """Screenshot a signed-in page and count each row layout on it."""
    open_page(page, url)
    page.wait_for_timeout(2000)
    counts = page.evaluate("""() => Object.fromEntries(Object.entries({
        classic_playlist_rows: 'ytd-playlist-video-renderer',
        lockup_rows: 'yt-lockup-view-model',
        rich_items: 'ytd-rich-item-renderer',
        ownfeed_marked: '[data-ownfeed-covered], [class*="ownfeed"]',
        checks: '.ownfeed-check',
        bins: '.ownfeed-bin',
        bar_shown: '.ownfeed-bar.ownfeed-show',
    }).map(([k, sel]) => [k, document.querySelectorAll(sel).length]))""")
    # Subscriptions feed: what Ownfeed classified each card as, and how many
    # of each are still showing.
    counts["kinds"] = page.evaluate("""() => {
        const out = {};
        for (const el of document.querySelectorAll('[data-ownfeed-kind]')) {
            const k = el.dataset.ownfeedKind;
            out[k] ??= {total: 0, shown: 0};
            out[k].total++;
            if (el.checkVisibility()) out[k].shown++;
        }
        return out;
    }""")
    page.screenshot(path=os.path.join(OUT, f"{name}.png"))
    entry = {"page": name, "url": page.url, "counts": counts}
    report["pages"].append(entry)
    return entry


def own_playlists(page):
    """The test account's own playlists, from its Playlists page."""
    open_page(page, "https://www.youtube.com/feed/playlists")
    ids = page.evaluate("""() => [...new Set([...document.querySelectorAll('a[href*="list="]')]
        .map(a => (a.getAttribute('href').match(/list=([\\w-]+)/) || [])[1]).filter(Boolean))]""")
    return [i for i in ids if i not in ("WL", "LL", "LM")]


PANEL_STATE = """() => {
    const p = document.querySelector('ytd-watch-flexy ytd-playlist-panel-renderer[collapsible]');
    return p ? (p.hasAttribute('collapsed') ? 'collapsed' : 'open') : 'no panel';
}"""


def toggle_fullscreen(page):
    page.locator("#movie_player").hover()
    page.keyboard.press("f")
    page.wait_for_timeout(1500)


def check_playlist_panel(ctx, list_id):
    """Keep the playlist panel open or closed: YouTube collapses it when you
    go fullscreen; Ownfeed should put back whatever you last chose."""
    page = ctx.new_page()
    open_page(page, f"https://www.youtube.com/playlist?list={list_id}")
    href = page.locator("ytd-playlist-video-renderer a#thumbnail[href]").first.get_attribute("href")
    page.goto("https://www.youtube.com" + href, wait_until="domcontentloaded")
    page.wait_for_timeout(4000)
    page.evaluate("() => localStorage.removeItem('ownfeed:playlistPanelCollapsed')")
    steps = {"start": page.evaluate(PANEL_STATE)}
    toggle_fullscreen(page)
    toggle_fullscreen(page)
    steps["after_fullscreen"] = page.evaluate(PANEL_STATE)  # want: open
    page.locator("ytd-playlist-panel-renderer #header-contents #trailing-button button").first.click()
    page.wait_for_timeout(800)
    steps["after_you_collapse"] = page.evaluate(PANEL_STATE)  # want: collapsed
    page.keyboard.press("Shift+N")  # next video in the playlist
    page.wait_for_timeout(4000)
    steps["next_video"] = page.evaluate(PANEL_STATE)  # want: collapsed
    toggle_fullscreen(page)
    toggle_fullscreen(page)
    steps["fullscreen_again"] = page.evaluate(PANEL_STATE)  # want: collapsed
    page.locator("ytd-playlist-panel-renderer #header-contents #trailing-button button").first.click()
    page.wait_for_timeout(800)
    steps["after_you_open"] = page.evaluate(PANEL_STATE)  # want: open
    # Setting off: YouTube's own behaviour (collapsed after fullscreen).
    page.evaluate("() => document.documentElement.removeAttribute('data-ownfeed-keeppanel')")
    toggle_fullscreen(page)
    toggle_fullscreen(page)
    steps["setting_off"] = page.evaluate(PANEL_STATE)  # want: collapsed
    want = {"after_fullscreen": "open", "after_you_collapse": "collapsed", "next_video": "collapsed",
            "fullscreen_again": "collapsed", "after_you_open": "open", "setting_off": "collapsed"}
    entry = {"page": "playlist_panel", "steps": steps,
             "ok": all(steps[k] == v for k, v in want.items())}
    report["pages"].append(entry)
    page.close()


def check_new_layout(ctx):
    """The list tools in YouTube's new layout, on a public list made to look
    editable (FAKE_EDITABLE). Selects rows; never removes anything."""
    page = ctx.new_page()
    page.add_init_script(FAKE_EDITABLE)
    url = f"https://www.youtube.com/playlist?list={NEW_LAYOUT_LIST}"
    entry = capture_signed_in(page, "new_layout_tools", url)
    bar = page.locator(".ownfeed-bar")
    checks = page.locator(".ownfeed-check")
    if entry["counts"]["checks"] >= 4:
        bar.locator("[data-act=all]").click()
        entry["after_select_all"] = page.locator(".ownfeed-count").inner_text()
        bar.locator("[data-act=none]").click()
        checks.nth(0).click()
        checks.nth(3).click(modifiers=["Shift"])
        entry["after_shift_range"] = page.locator(".ownfeed-count").inner_text()
        bin2 = page.locator(".ownfeed-bin").nth(1)
        bin2.scroll_into_view_if_needed()
        # What a real click on the bin would hit (not YouTube's ⋮ button).
        entry["bin_click_target"] = bin2.evaluate("""b => { const r = b.getBoundingClientRect();
            const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            return hit && hit.closest('.ownfeed-bin') === b ? 'bin' : (hit ? hit.className || hit.tagName : null); }""")
        bin2.hover()
        page.wait_for_timeout(300)
        page.screenshot(path=os.path.join(OUT, "new_layout_selected.png"))
        bar.locator("[data-act=none]").click()
    page.close()


def main():
    os.makedirs(OUT, exist_ok=True)
    profile_dir = contextlib.nullcontext(PROFILE) if SIGNED_IN else tempfile.TemporaryDirectory()
    with sync_playwright() as p, profile_dir as profile:
        ctx = p.chromium.launch_persistent_context(
            profile,
            channel="chromium",  # full Chromium (new headless), which can load extensions
            headless=True,
            locale="en-GB",
            viewport={"width": 1440, "height": 900},
            args=[f"--disable-extensions-except={EXT}", f"--load-extension={EXT}", "--mute-audio"],
        )
        ctx.set_default_timeout(10000)
        apply_settings(ctx)
        # YouTube's own record of a "Reject all" consent choice, so the
        # cookie dialog doesn't cover the page (dismiss_consent is the fallback).
        ctx.add_cookies([{"name": "SOCS", "value": "CAI", "domain": ".youtube.com", "path": "/",
                          "secure": True, "sameSite": "Lax"}])
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.on("console", lambda m: "[Ownfeed]" in m.text and report["console"].append(f"{m.type}: {m.text}"))
        page.on("pageerror", lambda e: report["errors"].append(str(e)[:500]))

        if SIGNED_IN:
            open_page(page, "https://www.youtube.com/")
            report["signed_in"] = page.locator("#avatar-btn").count() > 0
            if report["signed_in"]:
                capture_signed_in(page, "subscriptions", "https://www.youtube.com/feed/subscriptions")
                capture_signed_in(page, "watch_later", "https://www.youtube.com/playlist?list=WL")
                mine = own_playlists(page)
                if mine:
                    capture_signed_in(page, "own_playlist", f"https://www.youtube.com/playlist?list={mine[0]}")
                    check_playlist_panel(ctx, mine[0])
                # Someone else's list in the new layout: the tools must stay away.
                capture_signed_in(page, "new_layout_public", f"https://www.youtube.com/playlist?list={NEW_LAYOUT_LIST}")
                check_new_layout(ctx)

        thumb_sel = "ytd-thumbnail:visible, yt-thumbnail-view-model:visible"
        probe_page(page, "search",
                   "https://www.youtube.com/results?search_query=" + QUERY.replace(" ", "+"), thumb_sel)

        # A watch page: thumbnails in the sidebar.
        first = page.locator("a#thumbnail[href^='/watch'], a[href^='/watch?v=']").first
        href = first.get_attribute("href") if first.count() else None
        if href:
            probe_page(page, "watch", "https://www.youtube.com" + href,
                       "#secondary ytd-thumbnail:visible, #secondary yt-thumbnail-view-model:visible")

        # The popup.
        popup = ctx.new_page()
        popup.set_viewport_size({"width": 320, "height": 640})
        popup.goto(f"chrome-extension://{unpacked_extension_id(EXT)}/popup.html")
        popup.wait_for_timeout(500)
        popup.screenshot(path=os.path.join(OUT, "popup.png"), full_page=True)
        report["popup_version"] = popup.locator("#version").inner_text()
        ctx.close()

    with open(os.path.join(OUT, "report.json"), "w") as f:
        json.dump(report, f, indent=2)

    # Short summary for the terminal.
    for pg in report["pages"]:
        if "steps" in pg:
            print(f"{pg['page']}: {'OK' if pg['ok'] else 'FAILED'} {pg['steps']}")
            continue
        if "counts" in pg:  # signed-in pages
            extra = {k: v for k, v in pg.items() if k.startswith(("after_", "bin_"))}
            print(f"{pg['page']}: {pg['counts']} {extra or ''}")
            continue
        print(f"{pg['label']}: {pg['thumbnails_found']} thumbnails")
        for r in pg["results"]:
            if "error" in r:
                print(f"  thumb {r['thumb']}: ERROR {r['error']}")
                continue
            b = r["button"]
            where = f"at +{b['offset_left']},+{b['offset_top']} {b['width']}x{b['height']}" if b else "NOT SHOWN"
            extra = f", overlaps {[o['name'] for o in r['overlaps']]}" if r.get("overlaps") else ""
            prev = r.get("preview")
            pv = f", preview button {'at +%s,+%s' % (prev.get('offset_left'), prev.get('offset_top')) if prev['button_visible'] else 'MISSING'}" if prev else ""
            print(f"  thumb {r['thumb']}: button {where}{extra}{pv}")
    print(f"popup: {report.get('popup_version')}")
    print(f"Ownfeed console lines: {len(report['console'])}, page errors: {len(report['errors'])}")
    print(f"Screenshots and report.json in {OUT}")


if __name__ == "__main__":
    main()
