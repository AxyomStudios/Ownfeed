# Changelog

All notable changes to Ownfeed are listed here. Each version's section becomes the notes for its GitHub release.

## [1.4.0] - 2026-12-03

### Added
- The playlist panel beside the video now stays how you left it. YouTube collapses it whenever you go fullscreen and leaves it collapsed when you come back; Ownfeed remembers whether you last opened or closed it and puts it back, after fullscreen and on every next video. New popup setting, "Keep the playlist panel open or closed" (on by default).

## [1.3.1] - 2026-12-03

### Added
- Ready for YouTube's new list layout. YouTube already shows other people's playlists with a new kind of row, and Watch Later and your own playlists are expected to follow. When they do, the tickboxes, Select watched, bin buttons and order lock keep working instead of quietly disappearing.

### Fixed
- In YouTube's light theme, the bin buttons were almost invisible, and ticked boxes and selected rows barely showed. YouTube had renamed its theme colours; Ownfeed now uses the new names, so these follow the light and dark themes again.

## [1.3.0] - 2026-12-03

### Added
- Bulk removal, bin buttons and the order lock now also work on your own playlists, both on the playlist page and in the side panel while watching from one. Ownfeed only shows them on playlists YouTube lets you edit, so other people's playlists and Mixes are left alone, and Liked videos is excluded because removing a video there would unlike it.
- New popup setting, "Also on your own playlists" (on by default), to keep these tools to Watch Later only.

## [1.2.4] - 2026-12-03

### Changed
- The tickboxes on the Watch Later page now look like YouTube's own: a rounded outline that fills in when ticked, a round highlight on hover, and colours that follow YouTube's light and dark themes (no more bright white boxes in dark mode). Selected rows get YouTube's subtle grey highlight instead of a blue tint.

## [1.2.3] - 2026-12-03

### Fixed
- The Watch later button no longer sits on top of YouTube's "New" badge (top-left on some thumbnails): the badge fades out while you hover, and comes back afterwards.

### Under the hood
- Test builds from pull requests show their build label (version, PR number and commit) in the popup footer.

## [1.2.2] - 2026-12-03

### Changed
- The Watch later button now sits in a fixed spot in the thumbnail's top-left corner, clear of YouTube's own hover icons and the preview's mute and captions buttons, so it no longer gets pushed aside. It's a compact round button that slides open to show its label on hover, and turns blue once the video is saved.

### Under the hood
- Default settings live in one shared file (`defaults.js`) instead of being repeated in the content script and the popup.
- The "Saved" and "Removed" pop-up messages are announced to screen readers.

## [1.2.1] - 2026-12-02

### Fixed
- Shortened the extension description to fit the Chrome Web Store's 132-character limit.

## [1.2.0] - 2026-12-02

First public release.

### Subscriptions page
- Toggles to hide Shorts, recommended shelves (including "Most relevant"), live streams, upcoming streams and premieres, and past stream replays.

### Watch Later
- Watch later button on video thumbnails: hover, click to save, click again to undo.
- Bulk removal on the Watch Later page: tickboxes, Select all, Select watched (90%+ watched), shift-click range selection, and Remove with confirmation.
- Bin button for one-click removal, on the Watch Later page and in the side panel while watching from Watch Later.
- Lock the order: prevents accidental drag-reordering of Watch Later.

### General
- Settings popup; every change applies instantly without refreshing.
- Falls back to YouTube's own menus if a direct request is ever rejected.
