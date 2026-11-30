"""Build and verify the source archive from an exact committed ATGV revision."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent


def git(*args):
    """Runs Git in the extension checkout without shell interpolation."""
    return subprocess.check_output(
        ["git", *args], cwd=ROOT, stderr=subprocess.PIPE
    ).decode("utf-8").strip()


def main():
    """Creates a versioned source ZIP and SHA-256 file after validating the committed source."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default="HEAD", help="Exact release tag or commit to archive")
    parser.add_argument("--if-clean", action="store_true", help="Skip standalone or dirty source packages")
    args = parser.parse_args()
    try:
        top = Path(git("rev-parse", "--show-toplevel")).resolve()
    except (OSError, subprocess.CalledProcessError):
        if args.if_clean:
            print("Source ZIP skipped: no Git checkout; not a complete release package.")
            return
        raise SystemExit("Source ZIP requires the original Git checkout.")
    if top != ROOT:
        if args.if_clean:
            print("Source ZIP skipped: standalone source package.")
            return
        raise SystemExit("Source ZIP requires the extension Git root.")
    if args.if_clean and git("status", "--porcelain", "--untracked-files=no"):
        print("Source ZIP skipped: tracked source has local changes; not a complete release package.")
        return
    if args.if_clean and args.ref != "HEAD":
        raise SystemExit("--if-clean must archive HEAD.")
    sha = git("rev-parse", "--verify", "--end-of-options", args.ref + "^{commit}")
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise SystemExit("Invalid source commit.")
    package = json.loads(git("show", sha + ":package.json"))
    version = package.get("version", "")
    if package.get("name") != "atgv-aiatech-assist" or not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise SystemExit("Invalid extension name or version at selected commit.")
    prefix = "ATGV-AIATECH-Assist-v" + version + "-Source"
    filename = prefix + ".zip"
    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="source-archive-", dir=dist) as staging:
        archive = Path(staging) / filename
        subprocess.run(
            ["git", "archive", "--format=zip", "--prefix=" + prefix + "/", "-o", str(archive), sha],
            cwd=ROOT, check=True,
        )
        with zipfile.ZipFile(archive) as reader:
            names = set(reader.namelist())
            if reader.testzip() is not None:
                raise SystemExit("Source ZIP CRC verification failed.")
            for name in names:
                parts = PurePosixPath(name).parts
                if not parts or parts[0] != prefix or any(part in (".memory", ".git", "..") for part in parts):
                    raise SystemExit("Unsafe or source-only path in source ZIP: " + name)
            if not {prefix + "/package.json", prefix + "/src/extension.js"}.issubset(names):
                raise SystemExit("Incomplete extension source ZIP.")
            if json.loads(reader.read(prefix + "/package.json")) != package:
                raise SystemExit("Archived package differs from selected commit.")
        digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        checksum = Path(staging) / "source.sha256"
        checksum.write_text(digest + "  " + filename + "\n", encoding="utf-8")
        archive.replace(dist / filename)
        checksum.replace(dist / "source.sha256")
    print("Source commit: " + sha)
    print("Verified source ZIP: " + str(dist / filename))
    print("SHA-256: " + digest)


if __name__ == "__main__":
    main()
