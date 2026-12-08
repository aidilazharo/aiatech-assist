# ATGV revision-aware build display

The VS Code manifest and official release version remain numeric (for example, 0.1.67).
Clean full-history Git checkouts derive a display-only suffix from the count of
first-parent commits that changed paths outside the generated release directory
since the latest version boundary. Zero is the base; 1 is A, 26 is Z, 27 is AA.
The packaged manifest records the suffix in atgvBuild.revision. The dashboard,
developer diagnostic report and Ubuntu build log display it. Rebuilding the same
commit does not increase it. Dirty, shallow and standalone checkouts omit the
suffix rather than guessing. The next weekday version boundary resets the count.

The existing SHA-256 build identity still verifies same-version updates. GitHub tags and canonical numeric assets remain compatible with older clients. Same-base revisions also publish alphabetic VSIX and source ZIP aliases, and verified updater downloads use the manifest suffix. Library versions are unchanged.

## Server-only publication

The two GitHub build/release workflows are retired. Run the repository's
`scripts/build-atgv-release.sh` from the dedicated server using the existing
external launcher. The shell script advances the numeric base once per actual server weekday before regression, even if tests fail. Weekends retain the numeric base. The dated commit marker prevents duplicate increments. It owns both
build gates, local artifacts and immutable GitHub release publication.
Canonical base tags remain numeric; additional revisions use compatible
`-build.N` tags and show the alphabetical revision in the release title and
packaged manifest. Library tags retain `-source-build.N`. No published asset is
clobbered. An interrupted draft with mismatched bytes requires manual review.
