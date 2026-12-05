#!/usr/bin/env bash
# Release APK launch/background/foreground smoke test. A passing result does not
# replace profiling or functional testing on physical devices.
set -euo pipefail
mkdir -p emulator-results
trap 'adb logcat -d > emulator-results/logcat.txt || true' EXIT
adb wait-for-device
adb shell settings put global stay_on_while_plugged_in 3
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard || true
adb logcat -c

check_screen() {
  local package="$1" label="$2"
  # Wait for the Flutter frame to be rendered after an activity transition.
  sleep 8
  adb shell dumpsys activity activities > "emulator-results/${label}-activities.txt"
  grep -E 'mResumedActivity|topResumedActivity' "emulator-results/${label}-activities.txt" | grep -F "$package/" >/dev/null || {
    echo "Expected $package to be the resumed activity" >&2
    return 1
  }
  adb exec-out screencap -p > "emulator-results/${label}.png"
  python3 - "emulator-results/${label}.png" <<'PY'
from PIL import Image
import sys
im = Image.open(sys.argv[1]).convert('RGB')
w, h = im.size
# Ignore system bars; fail only for almost completely black or uniform screens.
pixels = list(im.crop((0, h // 10, w, h * 9 // 10)).resize((100, 100)).getdata())
black = sum(max(p) < 8 for p in pixels) / len(pixels)
from collections import Counter
uniform = Counter(pixels).most_common(1)[0][1] / len(pixels)
print(f'{sys.argv[1]} black={black:.1%}, uniform={uniform:.1%}')
if black > 0.98 or uniform > 0.995:
    raise SystemExit('Screen is almost entirely black or blank')
PY
}

for entry in 'com.zqrmenu.app:subscriber' 'com.zqrmenu.admin:admin'; do
  package="${entry%%:*}"
  name="${entry##*:}"
  for theme in light dark; do
    if [[ "$theme" == dark ]]; then adb shell cmd uimode night yes; else adb shell cmd uimode night no; fi
    adb shell am force-stop "$package"
    adb shell am start -W -n "$package/com.zqrmenu.app.MainActivity"
    check_screen "$package" "${name}-${theme}-launch"
    for iteration in 1 2 3; do
      adb shell input keyevent KEYCODE_HOME
      sleep 2
      adb shell am start -W -n "$package/com.zqrmenu.app.MainActivity"
      check_screen "$package" "${name}-${theme}-resume-${iteration}"
    done
  done
done
