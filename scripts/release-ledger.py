#!/usr/bin/env python3
"""Rebuild release.json and RELEASE_NOTES.md from Git ancestry and GitHub releases."""
import argparse
import json
import os
import re
import subprocess
from pathlib import Path

def run(*args):
    return subprocess.check_output(args, text=True, encoding="utf-8").rstrip("\n")

def git(*args):
    return run("git", *args)

def category(subject):
    s = subject.lower()
    if re.match(r"^(fix|bugfix)(\(|:)", s) or re.search(r"\b(fix|repair|resolve|recover)\b", s):
        return "Fixes"
    if re.match(r"^feat(\(|:)", s) or re.match(r"^(add|introduce|implement|enable)\b", s):
        return "Features"
    if re.match(r"^(test|ci|build|release|chore)(\(|:)", s):
        return "Build, testing and maintenance"
    if re.match(r"^docs(\(|:)", s):
        return "Documentation"
    return "Updates"

def bucket(shas, records):
    commits = [records[s] for s in shas if s in records]
    changes = list(dict.fromkeys(c["subject"] for c in commits))
    grouped = {}
    for change in changes:
        grouped.setdefault(category(change), []).append(change)
    return {"commit_count": len(commits), "commits": commits, "changes": changes,
            "changes_by_category": grouped}

def notes(group):
    lines = []
    for kind, changes in group["changes_by_category"].items():
        lines += ["", "### " + kind, ""]
        lines.extend("- " + s.replace("\n", " ") for s in changes)
    if not group["commit_count"]:
        lines += ["", "No additional source commits."]
    return lines

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY"))
    parser.add_argument("--branch", default="main")
    parser.add_argument("--sync-release", default="", help="Append generated notes to this published GitHub release; use latest for latest published.")
    args = parser.parse_args()
    if not args.repo:
        parser.error("--repo owner/name is required")
    if git("rev-parse", "--is-shallow-repository") == "true":
        raise SystemExit("Full git history is required (fetch-depth: 0).")
    repo = args.repo
    root = Path(git("rev-parse", "--show-toplevel"))
    os.chdir(root)
    pages = json.loads(run("gh", "api", "--paginate", "--slurp", f"repos/{repo}/releases?per_page=100"))
    github_releases = [r for page in pages for r in page]
    by_tag = {r["tag_name"]: r for r in github_releases}
    raw = git("log", "--all", "-z", "--format=%H%x00%cI%x00%s").split("\0")
    if raw and raw[-1] == "":
        raw.pop()
    if len(raw) % 3:
        raise SystemExit("Unexpected Git log record format.")
    records = {}
    for i in range(0, len(raw), 3):
        sha, date, subject = raw[i:i+3]
        # Exclude only self-generated bookkeeping commits to avoid endless self-reference.
        if not subject.startswith("chore(release-ledger):"):
            records[sha] = {"sha": sha, "date": date, "subject": subject}
    rank = {sha: i for i, sha in enumerate(git("rev-list", "--all", "--topo-order", "--reverse").splitlines())}
    tags = {}
    noncommit_tags = []
    for line in git("for-each-ref", "--format=%(refname)%09%(objecttype)%09%(objectname)", "refs/tags").splitlines():
        ref, typ, sha = line.split("\t")
        name = ref.removeprefix("refs/tags/")
        if typ != "commit":
            try:
                sha = git("rev-parse", "--verify", ref + "^{commit}")
            except subprocess.CalledProcessError:
                noncommit_tags.append(name)
                continue
        tags.setdefault(sha, []).append(name)
    groups, covered, tips = [], set(), []
    for sha in sorted(tags, key=lambda s: (rank.get(s, -1), s)):
        names = sorted(tags[sha])
        revisions = [sha] + (["--not", *tips] if tips else [])
        new = git("rev-list", "--topo-order", "--reverse", *revisions).splitlines()
        if covered.intersection(new):
            raise SystemExit("Duplicate release commits detected.")
        covered.update(new)
        tips.append(sha)
        matching = [by_tag[t] for t in names if t in by_tag]
        status = ("published" if any(r.get("published_at") and not r["draft"] for r in matching)
                  else "draft" if any(r["draft"] for r in matching) else "tagged")
        platforms = sorted({t.split("/")[1] for t in names if re.match(r"^schoolday-published/[^/]+/", t)})
        group = {"source_sha": sha, "tags": names, "status": status,
                 "platform_publications": platforms,
                 "github_releases": [{"tag": r["tag_name"], "draft": r["draft"],
                                      "prerelease": r["prerelease"], "published_at": r["published_at"],
                                      "url": r["html_url"]} for r in matching]}
        group.update(bucket(new, records))
        groups.append(group)
    pending = git("rev-list", "--topo-order", "--reverse", args.branch, *(["--not", *tips] if tips else [])).splitlines()
    expected = set(git("rev-list", args.branch, *tips).splitlines()) & records.keys()
    actual = set(pending) & records.keys()
    for group in groups:
        actual.update(c["sha"] for c in group["commits"])
    if actual != expected or len(actual) != sum(g["commit_count"] for g in groups) + len(set(pending) & records.keys()):
        raise SystemExit("Release ledger coverage validation failed.")
    drafts = [{"tag": r["tag_name"], "target": r["target_commitish"]} for r in github_releases if r["draft"]]
    unresolved = [{"tag": r["tag_name"], "target": r["target_commitish"], "published_at": r["published_at"]}
                  for r in github_releases if not r["draft"] and r["tag_name"] not in {t for ts in tags.values() for t in ts}]
    data = {"schema_version": 1, "repository": repo, "branch": args.branch,
            "history_complete": not unresolved and not noncommit_tags,
            "scope": "All commits reachable from main or commit tags; self-generated ledger commits excluded; unmerged untagged branches excluded.",
            "total_commit_count": len(actual), "releases": groups, "unreleased": bucket(pending, records),
            "draft_releases": sorted(drafts, key=lambda r: r["tag"]), "unresolved_releases": unresolved,
            "noncommit_tags": sorted(noncommit_tags)}
    lines = ["# Release notes", "", f"Repository: `{repo}`", "",
             "Generated from Git ancestry. Published means a GitHub release exists; tagged or draft is not proof of deployment.",
             "Schoolday platform markers are listed separately and do not imply store approval.", "",
             f"Tracked source commits: **{len(actual)}**. Release groups: **{len(groups)}**.", "",
             "## Unreleased"]
    lines += notes(data["unreleased"])
    for group in reversed(groups):
        lines += ["", "## " + " / ".join(group["tags"]), "",
                  f"Status: **{group['status']}** · {group['commit_count']} commits · [Source](https://github.com/{repo}/commit/{group['source_sha']})"]
        if group["platform_publications"]:
            lines += ["", "Platform publishing markers: " + ", ".join(group["platform_publications"])]
        lines += notes(group)
    if unresolved or noncommit_tags:
        lines += ["", "Some release references could not be resolved; see release.json."]
    Path("release.json").write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    Path("RELEASE_NOTES.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    if args.sync_release:
        published = [r for r in github_releases if not r["draft"] and r.get("published_at")]
        target = max(published, key=lambda r: r["published_at"], default=None) if args.sync_release == "latest" else next((r for r in published if r["tag_name"] == args.sync_release), None)
        if target:
            group = next((g for g in groups if target["tag_name"] in g["tags"]), None)
            if group:
                start, end = "<!-- release-ledger:start -->", "<!-- release-ledger:end -->"
                body = target.get("body") or ""
                generated = "\n".join([start, "## Release changes", *notes(group), "",
                    f"Full commit history: [release.json](https://github.com/{repo}/blob/{args.branch}/release.json).", end])
                revised = re.sub(re.escape(start) + r".*?" + re.escape(end), lambda _: generated, body, flags=re.S) if start in body and end in body else body.rstrip() + "\n\n" + generated
                if revised != body:
                    if len(revised.encode("utf-8")) > 120000:
                        raise SystemExit("Release body exceeds safe size; full notes remain in repository.")
                    subprocess.run(["gh", "api", "--method", "PATCH", f"repos/{repo}/releases/{target['id']}", "-f", "body=" + revised], check=True, stdout=subprocess.DEVNULL)

if __name__ == "__main__":
    main()
