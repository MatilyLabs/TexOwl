#!/usr/bin/env python3
"""Tidy a TexOwl draft release after every build job has uploaded.

tauri-action names files after Rust targets (aarch64, x64, amd64) and adds
.sig files and update packages, which makes people download the wrong
file. This step leaves only the installers people should click, named as
the README links them, and keeps auto-update working:

- installers are renamed (TexOwl-Windows-Setup.exe, TexOwl-Mac-AppleSilicon.dmg,
  TexOwl-Mac-Intel.dmg, TexOwl-Linux.AppImage)
- macOS .app.tar.gz update packages move to the `updater-packages`
  pre-release (never shown as "latest")
- .sig files are deleted: their signatures are already inside latest.json
- Linux .deb packages are deleted (the release ships the AppImage only)
- latest.json is rewritten to point at the final file locations

Usage (CI):
  finalize_release.py vX.Y.Z RELEASE_ID [--dry-run]
  finalize_release.py --notes vX.Y.Z      (prints the release notes)
Needs `gh` authenticated via GH_TOKEN; GH_REPO selects the repository.
Works on draft releases (it addresses the release by id, not by tag).
"""
import json
import os
import subprocess
import sys
import tempfile

REPO = os.environ.get("GH_REPO", "MatilyLabs/TexOwl")
UPDATER_TAG = "updater-packages"
DL = f"https://github.com/{REPO}/releases/download/"

# suffix of tauri-action's file name -> public name
RENAME = [
    ("-setup.exe", "TexOwl-Windows-Setup.exe"),
    ("aarch64.dmg", "TexOwl-Mac-AppleSilicon.dmg"),
    ("x64.dmg", "TexOwl-Mac-Intel.dmg"),
    (".AppImage", "TexOwl-Linux.AppImage"),
]
MOVE_SUFFIXES = (".app.tar.gz",)


def notes(tag):
    d = f"{DL}{tag}/"
    return (
        "## Download\n\n"
        "| Your computer | Download |\n|---|---|\n"
        f"| **Windows** 10 / 11 | [TexOwl-Windows-Setup.exe]({d}TexOwl-Windows-Setup.exe) |\n"
        f"| **Mac** with Apple Silicon (M1, M2, M3, M4) | [TexOwl-Mac-AppleSilicon.dmg]({d}TexOwl-Mac-AppleSilicon.dmg) |\n"
        f"| **Mac** with Intel | [TexOwl-Mac-Intel.dmg]({d}TexOwl-Mac-Intel.dmg) |\n"
        f"| **Linux** x64 | [TexOwl-Linux.AppImage]({d}TexOwl-Linux.AppImage) |\n\n"
        "TexOwl needs a TeX distribution (MiKTeX, TeX Live or MacTeX). "
        "If none is installed, TexOwl shows you how to install it on first start.\n\n"
        "## What's new\n\n- \n"
    )


def gh(*args, stdin=None):
    return subprocess.run(["gh", *args], check=True, text=True,
                          capture_output=True, input=stdin).stdout


def api(path, method="GET", **fields):
    cmd = ["api", "-X", method, path]
    for k, v in fields.items():
        cmd += ["-f", f"{k}={v}"]
    out = gh(*cmd)
    return json.loads(out) if out.strip() else None


def download_asset(asset_id, dest):
    with open(dest, "wb") as f:
        subprocess.run(["gh", "api", "-H", "Accept: application/octet-stream",
                        f"repos/{REPO}/releases/assets/{asset_id}"], check=True, stdout=f)


def upload_asset(release, path):
    name = os.path.basename(path)
    for asset in release["assets"]:
        if asset["name"] == name:
            api(f"repos/{REPO}/releases/assets/{asset['id']}", "DELETE")
    gh("api", "-X", "POST", "-H", "Content-Type: application/octet-stream",
       f"https://uploads.github.com/repos/{REPO}/releases/{release['id']}/assets?name={name}",
       "--input", path)


def classify(name):
    if name == "latest.json":
        return "manifest", None
    if name.endswith((".sig", ".deb")):
        return "delete", None
    for suffix, public in RENAME:
        if name.endswith(suffix):
            return "rename", public
    if name.endswith(MOVE_SUFFIXES):
        return "move", None
    return "keep", None


def updater_release():
    try:
        return api(f"repos/{REPO}/releases/tags/{UPDATER_TAG}")
    except subprocess.CalledProcessError:
        gh("release", "create", UPDATER_TAG, "--repo", REPO, "--prerelease",
           "--target", "main",
           "--title", "Auto-update packages (not for download)",
           "--notes", "These files are used by TexOwl's built-in updater. "
           f"To install TexOwl, go to https://github.com/{REPO}/releases/latest")
        return api(f"repos/{REPO}/releases/tags/{UPDATER_TAG}")


def plan_moves(tag, version, assets):
    """Decide every action and every final URL without touching anything.

    `final` maps an asset's current file name to its final URL (None when
    the file is deleted). latest.json is matched by file name because
    tauri-action writes .../releases/latest/download/<file> for drafts and
    .../releases/download/<tag>/<file> otherwise."""
    plan, final = [], {}
    taken = set()
    for name, asset in sorted(assets.items()):
        kind, public = classify(name)
        if kind == "rename":
            if public in taken:
                sys.exit(f"two assets would both be named {public}; refusing to guess")
            taken.add(public)
            final[name] = f"{DL}{tag}/{public}"
        elif kind == "move":
            public = name if version in name else name.replace("TexOwl_", f"TexOwl_{version}_", 1)
            final[name] = f"{DL}{UPDATER_TAG}/{public}"
        elif kind == "delete":
            final[name] = None
        plan.append((kind, name, asset, public))
    return plan, final


def main(tag, release_id, dry_run=False):
    version = tag.lstrip("v")
    rel = api(f"repos/{REPO}/releases/{release_id}")
    if rel["tag_name"] != tag:
        sys.exit(f"release {release_id} is for {rel['tag_name']}, not {tag}")
    assets = {a["name"]: a for a in rel["assets"]}
    tmp = tempfile.mkdtemp()
    plan, final = plan_moves(tag, version, assets)

    manifest_path = None
    if "latest.json" in assets:
        manifest_path = os.path.join(tmp, "latest.json")
        download_asset(assets["latest.json"]["id"], manifest_path)
        with open(manifest_path) as f:
            manifest = json.load(f)
        plats = manifest["platforms"]
        # Validate before changing anything: every updater entry must resolve
        unresolved = [k for k, p in plats.items() if p["url"].rsplit("/", 1)[-1] not in final]
        if unresolved:
            sys.exit("latest.json entries this script does not know how to map, "
                     f"nothing was changed: {unresolved}")
        for key in list(plats):
            url = final[plats[key]["url"].rsplit("/", 1)[-1]]
            if url is None:
                del plats[key]  # e.g. the .deb entry: that file is not shipped
            else:
                plats[key]["url"] = url
        if "windows-x86_64-nsis" in plats and "windows-x86_64" not in plats:
            plats["windows-x86_64"] = dict(plats["windows-x86_64-nsis"])
    else:
        print("no latest.json (no updater key): only renaming installers")

    for kind, name, _, public in plan:
        print(f"{kind:8} {name}" + (f" -> {public}" if public else ""))
    if dry_run:
        print("dry run: nothing changed")
        return

    updater = None
    for kind, name, asset, public in plan:
        if kind == "rename" and public != name:
            api(f"repos/{REPO}/releases/assets/{asset['id']}", "PATCH", name=public)
        elif kind == "move":
            updater = updater or updater_release()
            local = os.path.join(tmp, public)
            download_asset(asset["id"], local)
            upload_asset(updater, local)
            api(f"repos/{REPO}/releases/assets/{asset['id']}", "DELETE")
        elif kind == "delete":
            api(f"repos/{REPO}/releases/assets/{asset['id']}", "DELETE")

    if manifest_path:
        with open(manifest_path, "w") as f:
            json.dump(manifest, f, indent=2)
        upload_asset(api(f"repos/{REPO}/releases/{release_id}"), manifest_path)
    print("done: check the draft release on GitHub, then publish it")


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--dry-run"]
    if len(args) == 2 and args[0] == "--notes":
        sys.stdout.write(notes(args[1]))
    elif len(args) == 2 and args[0].startswith("v"):
        main(args[0], args[1], dry_run="--dry-run" in sys.argv)
    else:
        sys.exit("usage: finalize_release.py vX.Y.Z RELEASE_ID [--dry-run] | --notes vX.Y.Z")
