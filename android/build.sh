#!/bin/sh
# Builds bodyshot.apk without Gradle. Needs a JDK 17 and Android SDK 34.
set -e
cd "$(dirname "$0")"
B=${ANDROID_BUILD:-$HOME/android-build}
export JAVA_HOME=${JAVA_HOME:-$B/jdk}
PATH=$JAVA_HOME/bin:$PATH
T=$B/sdk/build-tools/34.0.0
JAR=$B/sdk/platforms/android-34/android.jar

# The signing key stays outside the repo. Back it up: updates must be signed with the same one.
KEY=$HOME/.config/bodyshot
if [ ! -f "$KEY/release.keystore" ]; then
  mkdir -p "$KEY" && chmod 700 "$KEY"
  (umask 077; head -c 24 /dev/urandom | base64 > "$KEY/password")
  keytool -genkeypair -keystore "$KEY/release.keystore" -alias bodyshot -keyalg RSA -keysize 2048 \
    -validity 10000 -dname CN=BODYSHOT -storepass:file "$KEY/password" -keypass:file "$KEY/password"
fi

rm -rf out && mkdir -p out/classes
"$T/aapt2" compile --dir res -o out/res.zip
"$T/aapt2" link -I "$JAR" --manifest AndroidManifest.xml -o out/unsigned.apk out/res.zip
javac -nowarn --release 11 -classpath "$JAR" -d out/classes $(find java -name '*.java')
"$T/d8" --release --min-api 26 --lib "$JAR" --output out $(find out/classes -name '*.class')
(cd out && jar -uf unsigned.apk classes.dex)
"$T/zipalign" -f 4 out/unsigned.apk out/aligned.apk
"$T/apksigner" sign --ks "$KEY/release.keystore" --ks-pass "file:$KEY/password" --out out/bodyshot.apk out/aligned.apk
"$T/apksigner" verify out/bodyshot.apk
echo "Built $(pwd)/out/bodyshot.apk"
