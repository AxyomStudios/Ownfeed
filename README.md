<p align="center">
  <img src="extension/icons/icon.svg" width="96" height="96" alt="Ownfeed icon">
</p>

<h1 align="center">Ownfeed</h1>

<p align="center">
  <strong>Make YouTube your own.</strong><br>
  A browser extension for Chrome and Brave that puts your subscriptions and your Watch Later list back in your control.
</p>

<p align="center">
  <a href="https://github.com/AxyomStudios/Ownfeed/releases/latest">Download the latest release</a>
</p>

---

## Features

### A subscriptions page that's just your subscriptions
Toggle each of these on or off:
- **Hide Shorts**
- **Hide recommended shelves**, including "Most relevant" and other rows YouTube inserts
- **Hide live streams** that are live right now
- **Hide upcoming** scheduled streams and premieres
- **Hide past stream replays**

### One-click Watch Later
Hover any video thumbnail and a **Watch later** button appears in its top-left corner, just like YouTube used to have. Click it again to undo.

### A tidier Watch Later list, and your own playlists
- **Bulk remove:** tickboxes on every video, with *Select all*, *Select watched* and *Remove* in one go. Shift-click to select a range.
- **Bin button:** remove a video with one click, on the list page and in the side panel while you watch.
- **Lock the order:** stops accidental drags from reordering your list.

These work on Watch Later and on playlists you own. Other people's playlists, Mixes and Liked videos are left alone.

### A playlist panel that stays how you left it
YouTube collapses the playlist panel beside the video whenever you go fullscreen. Ownfeed remembers whether you last opened or closed it, and keeps it that way: after fullscreen, and on every next video.

Every feature can be switched on or off from the toolbar icon, and changes apply instantly.

## Install

1. Download `ownfeed-vX.Y.Z.zip` from the [latest release](https://github.com/AxyomStudios/Ownfeed/releases/latest) and unzip it somewhere you'll keep it.
2. Open `chrome://extensions` (or `brave://extensions`).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the unzipped `ownfeed` folder.
5. Pin Ownfeed from the puzzle-piece menu so the settings are one click away, then refresh any open YouTube tabs.

To update, replace the folder's contents with the new release and click the reload arrow on Ownfeed in the extensions page.

## Good to know

- Watch Later loads 100 videos at a time, so **Select all** only covers the ones that have loaded. Scroll down first to include more.
- Live, upcoming and replay detection reads YouTube's English labels, so keep YouTube set to English.
- YouTube changes its layout from time to time. If something stops working, please [open an issue](https://github.com/AxyomStudios/Ownfeed/issues).

## Privacy

Ownfeed doesn't collect, store or send any data anywhere. Your settings are saved in your browser, and the only requests it makes go to YouTube itself, to add or remove Watch Later videos for your signed-in account. See [PRIVACY.md](PRIVACY.md).

## Development

The extension lives in [`extension/`](extension) and has no build step: load that folder with **Load unpacked** to run it from source. `main` is protected, so every change goes through a pull request.

**Pull requests** run three checks ([pr-checks.yml](.github/workflows/pr-checks.yml)):
- **lint:** ESLint ([eslint.config.mjs](eslint.config.mjs)). Locally: `npm install`, then `npm run lint`.
- **checks:** [tools/check_extension.py](tools/check_extension.py) checks the manifest, every file it references, the Chrome Web Store limits, and that a version bump comes with a CHANGELOG section. Locally: `python3 tools/check_extension.py --base origin/main`.
- **build:** a test build named **Ownfeed DEV**, linked from a comment on the PR. Unzip it into a test folder, load it once with **Load unpacked** (with the store version turned off), and after that just replace the folder's contents and click reload. The popup footer shows which PR and commit it was built from.

**Testing against real YouTube:** `tools/preview.sh ["search query"]` loads the extension into Chromium (in Docker), opens a search page and a watch page, hovers thumbnails and inline previews, and writes screenshots plus `report.json` to `preview-out/`. Signed out, it covers placement and appearance. To test signed in, sign a separate test Google account in once with `tools/login.sh` (a browser you open from your LAN, through noVNC; `tools/login.sh stop` when done). The profile is kept outside the repo, and from then on `preview.sh` also checks the subscriptions feed, Watch Later, your own playlist, the playlist panel and the list tools in YouTube's new layout. `OWNFEED_SETTINGS=all` turns every option on.

**Releasing:** bump `version` in `extension/manifest.json` and add a matching section to [CHANGELOG.md](CHANGELOG.md) in the PR. Merging it publishes the GitHub release automatically.

**Chrome Web Store:** once the release exists, open **Actions → Publish to Chrome Web Store → Run workflow**. It uploads that version and submits it for review (leave the version empty for the latest release). It signs in to Google without a key (Workload Identity Federation) and needs four repository variables, which are described at the top of [the workflow](.github/workflows/chrome-web-store.yml).

## License

[MIT](LICENSE) © AxyomStudios

---

<sub>Ownfeed is an independent project. It is not affiliated with, endorsed by or sponsored by YouTube or Google. YouTube is a trademark of Google LLC.</sub>
