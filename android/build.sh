#!/usr/bin/env bash
# Builds a signed, installable APK with the plain Android SDK tools.
# Requires JAVA_HOME (JDK 17) and ANDROID_HOME with platform 34 + build-tools 34.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
: "${JAVA_HOME:?JAVA_HOME gerekli (JDK 17)}"
: "${ANDROID_HOME:?ANDROID_HOME gerekli (Android SDK)}"

BT="$ANDROID_HOME/build-tools/34.0.0"
PLATFORM="$ANDROID_HOME/platforms/android-34/android.jar"
[ -x "$BT/aapt2" ] || { echo "build-tools 34.0.0 bulunamadı: $BT"; exit 1; }
[ -f "$PLATFORM" ] || { echo "android-34 platformu bulunamadı: $PLATFORM"; exit 1; }

OUT="$ROOT/build"
rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"

node "$ROOT/tools/make-icons.cjs"

"$BT/aapt2" compile --dir "$ROOT/app/src/main/res" -o "$OUT/res.zip"
"$BT/aapt2" link \
  -o "$OUT/app-unsigned.apk" \
  -I "$PLATFORM" \
  --manifest "$ROOT/app/src/main/AndroidManifest.xml" \
  -R "$OUT/res.zip" \
  --java "$OUT/gen" \
  --auto-add-overlay

"$JAVA_HOME/bin/javac" -encoding UTF-8 -source 17 -target 17 -classpath "$PLATFORM" \
  -d "$OUT/classes" \
  $(find "$ROOT/app/src/main/java" -name '*.java') \
  "$OUT/gen/com/murekkep/notes/R.java"

# shellcheck disable=SC2046
"$BT/d8" --lib "$PLATFORM" --min-api 24 --output "$OUT/dex" \
  $(find "$OUT/classes" -name '*.class')

(cd "$OUT/dex" && "$JAVA_HOME/bin/jar" uf "$OUT/app-unsigned.apk" classes.dex)

"$BT/zipalign" -f 4 "$OUT/app-unsigned.apk" "$OUT/app-aligned.apk"

KEYSTORE="$ROOT/murekkep.keystore"
if [ ! -f "$KEYSTORE" ]; then
  # Debug-style key: it only has to keep upgrades installable over each other.
  "$JAVA_HOME/bin/keytool" -genkeypair -keystore "$KEYSTORE" -alias murekkep \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "${MUREKKEP_STORE_PASS:?MUREKKEP_STORE_PASS gerekli}" -keypass "${MUREKKEP_KEY_PASS:?MUREKKEP_KEY_PASS gerekli}" \
    -dname "CN=Murekkep, O=Murekkep, C=TR" -noprompt
fi

"$BT/apksigner" sign \
  --ks "$KEYSTORE" --ks-pass "pass:${MUREKKEP_STORE_PASS:?MUREKKEP_STORE_PASS gerekli}" --key-pass "pass:${MUREKKEP_KEY_PASS:?MUREKKEP_KEY_PASS gerekli}" \
  --ks-key-alias murekkep \
  --out "$OUT/Murekkep.apk" "$OUT/app-aligned.apk"

"$BT/apksigner" verify --print-certs "$OUT/Murekkep.apk" | sed -n '1,3p'
"$BT/aapt2" dump badging "$OUT/Murekkep.apk" | sed -n '1,3p'
mkdir -p "$ROOT/../artifacts"
VERSION="$(sed -n 's/.*android:versionName="\([^"]*\)".*/\1/p' \
  "$ROOT/app/src/main/AndroidManifest.xml" | head -n 1 | tr -d '\r')"
cp "$OUT/Murekkep.apk" "$ROOT/../artifacts/Murekkep-$VERSION.apk"
echo "APK: $OUT/Murekkep.apk"
echo "Kopya: $(cd "$ROOT/.." && pwd)/artifacts/Murekkep-$VERSION.apk"
