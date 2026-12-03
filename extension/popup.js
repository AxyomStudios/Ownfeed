const DEFAULTS = OWNFEED_DEFAULTS; // defaults.js

const boxes = document.querySelectorAll('input[data-key]');

chrome.storage.sync.get(DEFAULTS, (settings) => {
  for (const box of boxes) box.checked = !!settings[box.dataset.key];
});

for (const box of boxes) {
  box.addEventListener('change', () => {
    chrome.storage.sync.set({ [box.dataset.key]: box.checked });
  });
}

// version_name is set on test builds, e.g. "1.2.3 PR #4 (abc1234)".
const manifest = chrome.runtime.getManifest();
document.getElementById('version').textContent = 'v' + (manifest.version_name || manifest.version);
