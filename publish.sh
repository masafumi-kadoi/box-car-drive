#!/bin/sh
# dist/index.html、dist/car.bin(車)、 docs/google-setup.md を公開ページ(gh-pages ブランチ)に反映する。壁の写真 tex/ も更新する時は、そのフォルダを引数に渡す
set -e
cd "$(dirname "$0")"
git fetch -q origin gh-pages
export GIT_INDEX_FILE="$(mktemp -u)"
git read-tree FETCH_HEAD
git update-index --add --cacheinfo "100644,$(git hash-object -w dist/index.html),index.html"
git update-index --add --cacheinfo "100644,$(git hash-object -w dist/car.bin),car.bin"
git update-index --add --cacheinfo "100644,$(git hash-object -w docs/google-setup.md),google-setup.md"
if [ -n "$1" ]; then for f in "$1"/*.webp; do git update-index --add --cacheinfo "100644,$(git hash-object -w "$f"),tex/$(basename "$f")"; done; fi
c=$(git commit-tree "$(git write-tree)" -p FETCH_HEAD -m "公開ページを更新

Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>")
rm -f "$GIT_INDEX_FILE"
git push origin "$c:refs/heads/gh-pages"
