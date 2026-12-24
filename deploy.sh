#!/bin/sh
# بيحدّث رقم النسخة وكاش الـ Service Worker، وبيرفع
set -e
B=$(date -u +%Y%m%d%H%M%S)
sed -i "s/^const BUILD='[^']*';/const BUILD='$B';/" index.html
sed -i "s/^const CACHE='[^']*';/const CACHE='kashaf-$B';/" sw.js
git add -A && git commit -qm "${1:-Deploy} ($B)" && git -c push.negotiate=true push -q origin main
echo "deployed $B"
