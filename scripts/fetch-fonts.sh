#!/bin/sh
# ダイジェスト画像に使う Noto Sans JP / Noto Serif JP（SIL Open Font License）を取得する。
# 保存先は FONT_DIR（既定 ./fonts）。取得済みのファイルは取り直さない。
set -eu
dir="${FONT_DIR:-./fonts}"
base="https://github.com/notofonts/noto-cjk/raw/main"
mkdir -p "$dir"
for path in \
  Sans/SubsetOTF/JP/NotoSansJP-Regular.otf \
  Sans/SubsetOTF/JP/NotoSansJP-Bold.otf \
  Serif/SubsetOTF/JP/NotoSerifJP-Bold.otf \
  Serif/SubsetOTF/JP/NotoSerifJP-Black.otf
do
  file="$dir/$(basename "$path")"
  if [ -s "$file" ]; then
    echo "取得済み: $file"
    continue
  fi
  curl -fsSL -o "$file.tmp" "$base/$path"
  mv "$file.tmp" "$file"
  echo "取得: $file"
done
