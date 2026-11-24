#!/bin/sh
# 브랜드 이미지 다시 만들기: design/brand/*.html → web/app 의 아이콘·OG 이미지
# 사용: sh design/brand/render.sh   (macOS + Google Chrome 필요)
set -e
cd "$(dirname "$0")"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
APP=../../web/app
shot() { # 파일 폭 높이 주소
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --default-background-color=00000000 --virtual-time-budget=3000 \
    --window-size="$2,$3" --screenshot="$1" "file://$PWD/$4" >/dev/null 2>&1
}
shot "$APP/opengraph-image.png" 1200 630 og.html
shot "$APP/icon.png" 512 512 "icon.html?s=512"
shot "$APP/apple-icon.png" 180 180 "icon.html?s=180&full"
shot /tmp/record-favicon-32.png 32 32 "icon.html?s=32"
# favicon.ico = PNG 한 장을 담은 ICO (최신 브라우저 전부 지원)
python3 - "$APP/favicon.ico" /tmp/record-favicon-32.png <<'PY'
import struct, sys
out, src = sys.argv[1], sys.argv[2]
png = open(src, "rb").read()
open(out, "wb").write(struct.pack("<HHH", 0, 1, 1) + struct.pack("<BBBBHHII", 32, 32, 0, 0, 1, 32, len(png), 22) + png)
PY
rm -f /tmp/record-favicon-32.png
