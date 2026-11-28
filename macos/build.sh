#!/bin/zsh
# Builds "Orbital Crew.app" (optional native window for macOS) into macos/build/.
# Needs the Xcode command line tools (clang, iconutil) and python3 at run time.
# Usage: macos/build.sh [--install]   (--install copies the app to ~/Applications)
set -e
cd "$(dirname "$0")"
BUNDLE_ID="${BUNDLE_ID:-io.github.aymeric-octf.orbital-crew}"
OUT=build
APP="$OUT/Orbital Crew.app"
rm -rf "$APP" "$OUT/OrbitalCrew.iconset"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/python"
clang -fobjc-arc -O2 -mmacosx-version-min=12.0 -framework AppKit -framework WebKit OrbitalCrew.m -o "$APP/Contents/MacOS/OrbitalCrew"

# the Python package travels inside the app: no path to the source checkout
rsync -a --exclude __pycache__ ../src/orbital_crew "$APP/Contents/Resources/python/"

# icon: the plugin icon (1024 px PNG) at every size
mkdir -p "$OUT/OrbitalCrew.iconset"
for s in 16 32 128 256 512; do
  sips -z $s $s ../.claude-plugin/icon.png --out "$OUT/OrbitalCrew.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) ../.claude-plugin/icon.png --out "$OUT/OrbitalCrew.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$OUT/OrbitalCrew.iconset" -o "$APP/Contents/Resources/OrbitalCrew.icns"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Orbital Crew</string>
  <key>CFBundleDisplayName</key><string>Orbital Crew</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleExecutable</key><string>OrbitalCrew</string>
  <key>CFBundleIconFile</key><string>OrbitalCrew</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>CFBundleURLTypes</key><array><dict>
    <key>CFBundleURLName</key><string>$BUNDLE_ID</string>
    <key>CFBundleURLSchemes</key><array><string>orbital-crew</string></array>
  </dict></array>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict>
</plist>
PLIST

codesign --force --sign - "$APP" 2>/dev/null || true      # ad hoc signature, enough to run locally
if [[ "$1" == "--install" ]]; then
  mkdir -p "$HOME/Applications"
  rm -rf "$HOME/Applications/Orbital Crew.app" && cp -R "$APP" "$HOME/Applications/"
  echo "Installed: $HOME/Applications/Orbital Crew.app"
else
  echo "Built: $(pwd)/$APP"
fi
