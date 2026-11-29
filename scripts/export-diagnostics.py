#!/usr/bin/env python3
"""Export ATGV diagnostic metadata without copying workspace databases or source.

Usage: python scripts/export-diagnostics.py WORKSPACE OUTPUT.zip [--project PROJECT]
This is a diagnostic export, NOT a restorable backup.
"""
import argparse
import json
import os
from pathlib import Path
import re
import stat
import zipfile

PROJECT = re.compile(r"[a-z][a-z0-9-]{0,48}\Z")
IDENTIFIER = re.compile(r"[A-Za-z0-9_:-]{1,90}\Z")
TIMESTAMP = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z\Z")
ROLES = (
    "business-analyst", "project-manager", "solution-architect", "ux-designer",
    "software-developer", "qa-engineer", "uat-tester", "product-owner",
    "security-engineer", "data-engineer", "technical-writer", "release-manager",
    "operations-support", "technical-lead", "scrum-master", "business-owner",
    "ai-ml-engineer", "compliance-officer", "shared",
)
LOGS = ("workflow-jobs.json",) + tuple(role + ".json" for role in ROLES)
MAX_LOG = 1024 * 1024
MAX_EXPORT = 8 * 1024 * 1024
MAX_PROJECTS = 100

def safe_child(root, *parts):
    """Refuse symlinks, junctions and other aliases at each path component."""
    current = root
    for part in parts:
        current = current / part
        if current.is_symlink() or (hasattr(current, "is_junction") and current.is_junction()):
            raise ValueError("Linked diagnostic path is not permitted")
        if current.resolve(strict=False) != current:
            raise ValueError("Diagnostic path escapes its canonical location")
    return current

def read_log(path):
    if not path.exists():
        return None
    before = path.lstat()
    if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or before.st_size > MAX_LOG:
        raise ValueError("Diagnostic log is not a bounded regular file")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(path, flags), "rb") as stream:
        current = os.fstat(stream.fileno())
        if (current.st_dev, current.st_ino) != (before.st_dev, before.st_ino):
            raise ValueError("Diagnostic log changed while opening")
        data = stream.read(MAX_LOG + 1)
    if len(data) > MAX_LOG:
        raise ValueError("Diagnostic log exceeds the size limit")
    return json.loads(data.decode("utf-8"))

def classification(value):
    """Return fixed categories only; arbitrary error text is never exported."""
    message = str(value or "")[:4000]
    if not message.strip():
        return ""
    count = re.search(r"\bfiles count: (\d{1,3})\b", message, re.I)
    if count:
        return "manifest-files-count-" + count.group(1)
    rules = (
        ("manifest-invalid-json", r"invalid JSON|valid JSON file manifest"),
        ("manifest-missing-files", r"missing files array|manifest must include files"),
        ("manifest-file-limit", r"manifest must contain"),
        ("legacy-outcome-unverified", r"legacy.*completion.*unverified|^Unknown error$"),
        ("approval-changed", r"revision.*changed|fingerprint.*changed|handoff.*changed"),
        ("authentication", r"authentication|unauthorized|HTTP 401"),
        ("permission", r"forbidden|permission|HTTP 403"),
        ("rate-limit", r"rate limit|quota|HTTP 429"),
        ("timeout", r"timed out|timeout"),
        ("output-limit", r"output token limit|allowed size|incomplete response"),
        ("cancelled", r"cancelled|canceled|aborted"),
        ("network", r"network|connection|DNS|ECONNRESET"),
    )
    for label, pattern in rules:
        if re.search(pattern, message, re.I):
            return label
    return "other-diagnostic"

def sanitized_log(value, project, filename):
    if not isinstance(value, dict) or value.get("schema") != 1 or value.get("projectId") != project:
        raise ValueError("Unexpected diagnostic log identity or schema")
    records = value.get("records")
    if not isinstance(records, list):
        raise ValueError("Unexpected diagnostic record format")
    result = []
    for row in records[-200:]:
        if not isinstance(row, dict):
            continue
        item = {}
        for key in ("role", "command", "stage", "action", "status", "phase", "brId", "ticketKey", "key"):
            field = row.get(key)
            if isinstance(field, str) and IDENTIFIER.fullmatch(field):
                item[key] = field
        for key in ("at", "updatedAt"):
            field = row.get(key)
            if isinstance(field, str) and TIMESTAMP.fullmatch(field):
                item[key] = field
        for key in ("progress", "attempts"):
            field = row.get(key)
            if type(field) is int and 0 <= field <= 10000:
                item[key] = field
        category = classification(row.get("error") or row.get("details"))
        if category:
            item["diagnosticCategory"] = category
        result.append(item)
    return {"schema": 1, "projectId": project, "log": filename, "records": result}

def export(workspace, destination, project=None):
    root = Path(workspace).resolve(strict=True)
    marker = read_log(safe_child(root, ".atgv", "atgv.workspace.json"))
    if not isinstance(marker, dict) or marker.get("managedBy") != "aia-my.atgv-aiatech-assist":
        raise ValueError("Select a valid ATGV workspace")
    projects_root = safe_child(root, "projects")
    if project is not None and not PROJECT.fullmatch(project):
        raise ValueError("Invalid project ID")
    projects = [project] if project else sorted(
        p.name for p in projects_root.iterdir()
        if PROJECT.fullmatch(p.name) and p.is_dir() and not p.is_symlink()
    )
    if len(projects) > MAX_PROJECTS:
        raise ValueError("Select one project for this diagnostic export")
    output = Path(destination).resolve(strict=False)
    if output.suffix.lower() != ".zip" or output == root or root in output.parents:
        raise ValueError("Save the diagnostic ZIP outside the workspace")
    entries = {}
    total = 0
    for name in projects:
        for filename in LOGS:
            path = safe_child(projects_root, name, "artifacts", "logs", filename)
            value = read_log(path)
            if value is None:
                continue
            data = json.dumps(sanitized_log(value, name, filename), indent=2).encode("utf-8")
            total += len(data)
            if total > MAX_EXPORT:
                raise ValueError("Diagnostic export exceeds limit; select a single project")
            entries[f"projects/{name}/diagnostics/{filename}"] = data
    if not entries:
        raise ValueError("No structured ATGV diagnostic logs found")
    manifest = {
        "format": "atgv-sanitized-diagnostics", "schema": 1,
        "files": sorted(entries), "rawErrorTextIncluded": False,
        "databasesIncluded": False, "applicationSourceIncluded": False,
        "restoreSupported": False,
    }
    # Exclusive creation preserves any existing output. No source file is
    # copied wholesale, and only the explicit diagnostic log allowlist is read.
    with zipfile.ZipFile(output, "x", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("manifest.json", json.dumps(manifest, indent=2))
        for name, data in entries.items():
            archive.writestr(name, data)
    return len(entries)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace")
    parser.add_argument("output")
    parser.add_argument("--project")
    args = parser.parse_args()
    try:
        count = export(args.workspace, args.output, args.project)
    except (OSError, ValueError, zipfile.BadZipFile) as exc:
        parser.exit(1, f"Diagnostic export failed: {type(exc).__name__}. Check workspace, log integrity and destination.\n")
    print(f"Exported {count} sanitized diagnostic logs. No databases or source files included.")

if __name__ == "__main__":
    main()
