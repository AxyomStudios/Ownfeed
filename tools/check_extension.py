#!/usr/bin/env python3
"""Checks the things ESLint can't: manifest, packaging and release hygiene.

    python3 tools/check_extension.py                 # manifest and file checks
    python3 tools/check_extension.py --base origin/main   # plus version checks for a PR

Errors fail the run; warnings are printed (as GitHub annotations in Actions).
Stdlib only.
"""

import argparse
import json
import os
import re
import subprocess
import sys
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.join(ROOT, "extension")
IN_ACTIONS = os.environ.get("GITHUB_ACTIONS") == "true"

errors, warnings = [], []


def error(msg, file=None):
    errors.append(msg)
    print(f"::error{f' file={file}' if file else ''}::{msg}" if IN_ACTIONS else f"ERROR   {msg}")


def warn(msg, file=None):
    warnings.append(msg)
    print(f"::warning{f' file={file}' if file else ''}::{msg}" if IN_ACTIONS else f"WARNING {msg}")


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True)


def version_tuple(v):
    return tuple(int(n) for n in v.split("."))


class ScriptSrcs(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "script" and a.get("src"):
            self.paths.append(a["src"])
        if tag == "link" and a.get("href") and "stylesheet" in (a.get("rel") or ""):
            self.paths.append(a["href"])
        if tag == "img" and a.get("src"):
            self.paths.append(a["src"])


def check_manifest():
    path = "extension/manifest.json"
    try:
        with open(os.path.join(ROOT, path)) as f:
            m = json.load(f)
    except (OSError, ValueError) as e:
        error(f"manifest.json can't be read: {e}", path)
        return None

    if m.get("manifest_version") != 3:
        error("manifest_version must be 3", path)
    version = str(m.get("version", ""))
    if not re.fullmatch(r"\d+(\.\d+){0,3}", version) or any(
            int(p) > 65535 or (len(p) > 1 and p.startswith("0")) for p in version.split(".")):
        error(f'version "{version}" isn\'t a valid Chrome version (1-4 numbers, 0-65535, no leading zeros)', path)
    # Chrome Web Store limits
    if len(m.get("name", "")) > 75:
        error("name is longer than 75 characters", path)
    if len(m.get("short_name", "")) > 12:
        warn("short_name is longer than 12 characters (Chrome may truncate it)", path)
    if len(m.get("description", "")) > 132:
        error(f"description is {len(m['description'])} characters; the Chrome Web Store allows 132", path)

    # Every file the manifest points at must exist.
    files = list(m.get("icons", {}).values())
    action = m.get("action", {})
    files += list(action.get("default_icon", {}).values()) if isinstance(action.get("default_icon"), dict) else []
    if action.get("default_popup"):
        files.append(action["default_popup"])
    for cs in m.get("content_scripts", []):
        files += cs.get("js", []) + cs.get("css", [])
    for f in files:
        if not os.path.isfile(os.path.join(EXT, f)):
            error(f"manifest.json refers to {f}, which doesn't exist", path)

    # ...and every file the popup loads.
    if action.get("default_popup"):
        popup = os.path.join(EXT, action["default_popup"])
        if os.path.isfile(popup):
            parser = ScriptSrcs()
            with open(popup) as f:
                parser.feed(f.read())
            for src in parser.paths:
                if not re.match(r"^[a-z]+:", src) and not os.path.isfile(os.path.join(EXT, src)):
                    error(f"{action['default_popup']} loads {src}, which doesn't exist", f"extension/{action['default_popup']}")

    # Permissions are reviewed by the store; flag any new ones loudly.
    known = {"storage"}
    extra = set(m.get("permissions", [])) - known
    if extra or m.get("host_permissions"):
        warn(f"new permissions {sorted(extra)} / host_permissions {m.get('host_permissions', [])}: "
             "these show on the install prompt and slow down store review", path)
    return m


def check_changelog(version):
    try:
        with open(os.path.join(ROOT, "CHANGELOG.md")) as f:
            text = f.read()
    except OSError:
        error("CHANGELOG.md is missing")
        return
    if f"## [{version}]" not in text:
        error(f"CHANGELOG.md has no '## [{version}]' section for the manifest version", "CHANGELOG.md")


def check_against_base(base, version):
    shown = git("show", f"{base}:extension/manifest.json")
    if shown.returncode:
        warn(f"couldn't read manifest.json on {base}; skipping version checks")
        return
    base_version = json.loads(shown.stdout).get("version", "0")
    changed = git("diff", "--name-only", f"{base}...HEAD").stdout.split()
    ext_changed = any(p.startswith("extension/") for p in changed)

    if version == base_version:
        if ext_changed:
            warn(f"extension/ changed but the version is still {version}: merging won't release it. "
                 "Bump the version (and add a CHANGELOG section) when you want it shipped.")
        return
    try:
        if version_tuple(version) <= version_tuple(base_version):
            error(f"version {version} must be higher than {base_version} on {base}", "extension/manifest.json")
    except ValueError:
        pass
    if git("ls-remote", "--exit-code", "--tags", "origin", f"refs/tags/v{version}").returncode == 0:
        error(f"v{version} has already been released; pick a new version", "extension/manifest.json")
    print(f"Version {base_version} → {version}: merging this releases v{version}.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", help="git ref to compare the version with (e.g. origin/main)")
    args = ap.parse_args()

    m = check_manifest()
    if m:
        check_changelog(m.get("version", ""))
        if args.base:
            check_against_base(args.base, m.get("version", ""))

    print(f"{len(errors)} error(s), {len(warnings)} warning(s)")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
