#!/usr/bin/env bash
# Costruisce dist/MexiA.apk su Ubuntu o Debian, senza Android Studio.
# Servono: default-jdk-headless aapt apksigner zipalign dalvik-exchange curl unzip, python3 con Pillow. La libreria di Android la scarica da Google.
# La chiave di firma sta fuori dal progetto (CHIAVE). Va conservata: senza, un aggiornamento chiede di togliere prima l'app.
set -euo pipefail
cd "$(dirname "$0")"
unset JAVA_TOOL_OPTIONS
CHIAVE=${CHIAVE:-$HOME/mexia-chiave-app.jks} PASSWORD=${CHIAVE_PASSWORD:-mexia-app}
SDK=$PWD/../dist/scaricati/android-34.jar
if [ ! -f "$SDK" ]; then
  T=$(mktemp -d); curl -fsSL -o "$T/p.zip" https://dl.google.com/android/repository/platform-34-ext7_r03.zip
  echo "16fdb74c55e59ae3ef52def135aec713508467bd56d7dabcd8c9be31fa8b20f3  $T/p.zip" | sha256sum -c - >/dev/null
  mkdir -p "$(dirname "$SDK")"; unzip -p "$T/p.zip" android-34/android.jar > "$T/android.jar"; mv "$T/android.jar" "$SDK"; rm -rf "$T"
fi
VERSIONE=$(node -p "require('../package.json').version") NUMERO=${NUMERO:-$(date +%y%m%d%H)}
L=../dist/android; rm -rf "$L"; mkdir -p "$L/res" "$L/classi" "$L/gen"
cp -r res/. "$L/res/"
python3 -I - ../web/public/icona-512.png "$L/res" <<'PY'
import sys, os
from PIL import Image
da, res = sys.argv[1:]
i = Image.open(da).convert('RGBA')
fondo = Image.new('RGBA', i.size, (0x12, 0x70, 0x9f, 255))
for nome, k in dict(mdpi=1, hdpi=1.5, xhdpi=2, xxhdpi=3, xxxhdpi=4).items():
    d = f'{res}/mipmap-{nome}'; os.makedirs(d, exist_ok=True)
    i.resize((int(48*k),)*2, Image.LANCZOS).save(f'{d}/icona.png')
    # Icona adattiva: Android ritaglia i bordi, il disegno sta nei 72 punti centrali su 108.
    t = Image.new('RGBA', (int(108*k),)*2, (0x12, 0x70, 0x9f, 255)); m = int(76*k)
    piccola = Image.alpha_composite(fondo, i).resize((m, m), Image.LANCZOS)
    t.paste(piccola, ((t.width-m)//2,)*2); t.save(f'{d}/icona_davanti.png')
PY
rmdir "$L/res/drawable" 2>/dev/null || true
aapt package -f -m -J "$L/gen" -M AndroidManifest.xml -S "$L/res" -I "$SDK" -F "$L/base.apk" -0 arsc \
  --min-sdk-version 24 --target-sdk-version 34 --version-code "$NUMERO" --version-name "$VERSIONE"
javac -nowarn -Xlint:-options --release 8 -classpath "$SDK" -d "$L/classi" $(find src "$L/gen" -name '*.java') 2>&1 | grep -v 'bootstrap\|^Note' || true
dalvik-exchange --dex --min-sdk-version=24 --output="$L/classes.dex" "$L/classi"
(cd "$L" && aapt add base.apk classes.dex >/dev/null)
zipalign -f -p 4 "$L/base.apk" "$L/allineato.apk"
[ -f "$CHIAVE" ] || keytool -genkeypair -keystore "$CHIAVE" -storepass "$PASSWORD" -alias mexia -keyalg RSA -keysize 3072 -validity 12000 -dname 'CN=MexiA, O=S.I.A.B. Sagl, C=CH' 2>/dev/null
chmod 600 "$CHIAVE"
apksigner sign --ks "$CHIAVE" --ks-pass "pass:$PASSWORD" --out ../dist/MexiA.apk "$L/allineato.apk"
rm -f ../dist/MexiA.apk.idsig
apksigner verify --min-sdk-version 24 --verbose ../dist/MexiA.apk | head -5
ls -la ../dist/MexiA.apk
