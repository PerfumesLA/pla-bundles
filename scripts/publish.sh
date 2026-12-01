#!/bin/bash
# Publishes the public-safe part of this folder to github.com/PerfumesLA/pla-bundles (code + docs + Pages landing page).
# Allowlist only. Stops before pushing if it finds a secret or personal data. Run from apps/pla-bundles:
#   scripts/publish.sh "commit message"
# Not published: private notes, pilot results, Fast Bundle evidence, theme patches, and the test fixtures built from real orders.
set -euo pipefail
MSG="${1:?commit message}"
REPO="PerfumesLA/pla-bundles"
DEST="${PLA_BUNDLES_PUBLIC_DIR:-$HOME/.cache/pla-bundles-public}"
GH="${GH_PLA:-$HOME/.local/bin/gh-plaof}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"

if [ ! -d "$DEST/.git" ]; then
  mkdir -p "$(dirname "$DEST")"
  "$GH" repo clone "$REPO" "$DEST"
fi
# Commit identity is set once in $DEST (git config user.email ...), kept out of this public file.
git -C "$DEST" config user.email >/dev/null || { echo "set git user.email in $DEST first" >&2; exit 1; }
# Only gh-pla's login (the empty entry drops the global helpers, e.g. a personal GitHub account).
git -C "$DEST" config --unset-all credential.helper || true
git -C "$DEST" config --add credential.helper ""
git -C "$DEST" config --add credential.helper "!$GH auth git-credential"
git -C "$DEST" pull --ff-only -q || true

# Fresh copy each time (removed files disappear too); .git is kept.
find "$DEST" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
# Fixtures built from real orders stay private (no order data in the public repo).
rsync -a \
  --exclude '.git/' --exclude 'node_modules/' --exclude 'target/' --exclude 'dist/' --exclude 'generated/' --exclude '.shopify/' \
  --exclude 'make_fixtures.py' \
  $(printf -- "--exclude extensions/pla-bundle-discount/tests/fixtures/%s " replay-order-6599.json replay-order-6606.json paused-3x100.json labels-dates-picked.json order-class-only.json no-config.json) \
  --include 'README.md' --include '.gitignore' --include 'shopify.app.toml' --include 'package.json' --include 'package-lock.json' \
  --include 'config/' --include 'config/bundles.json' \
  --include 'docs/' --include 'docs/USING.md' --include 'docs/AGENT.md' --include 'docs/index.html' --include 'docs/_config.yml' \
  --include 'docs/screenshots/' --include 'docs/screenshots/*.jpg' --include 'docs/screenshots/*.png' \
  --include 'lib/***' --include 'tests/***' --include 'scripts/***' --include 'extensions/***' \
  --exclude '*' \
  "$SRC/" "$DEST/"

# Secrets and personal data: any hit stops the publish.
if grep -rInE 'AIza[0-9A-Za-z_-]{30}|shpat_|shpss_|shpca_|gh[pousr]_[A-Za-z0-9]{20}|-----BEGIN|api[_-]?secret *[=:] *["'\''][A-Za-z0-9]|gid://shopify/(Customer|Order)/[0-9]|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}' \
 \
  --exclude-dir .git --exclude package-lock.json --exclude publish.sh "$DEST" | grep -v 'noreply@\|example\.com'; then
  echo "STOP: possible secret or personal data above. Nothing was pushed." >&2
  exit 1
fi

cd "$DEST"
git add -A
if git diff --cached --quiet; then echo "nothing to publish"; exit 0; fi
git commit -q -m "$MSG"
git push -q origin HEAD
echo "published: https://github.com/$REPO/commit/$(git rev-parse --short HEAD)"
