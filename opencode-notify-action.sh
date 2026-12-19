#!/data/data/com.termux/files/usr/bin/sh
export PATH="/data/data/com.termux/files/usr/bin:/system/bin"
LOG="/data/data/com.termux/files/home/.termux/opencode-notify.log"
TARGET_DIR="/data/data/com.termux/files/home/.termux"
TARGET_FILE="$TARGET_DIR/opencode-notify-target"
SESSION_ID="${1:-}"

echo "=== Notification action triggered at $(date) session=${SESSION_ID:-none} ===" >> "$LOG"

if [ -n "$SESSION_ID" ]; then
  mkdir -p "$TARGET_DIR"
  TMP_FILE="$TARGET_FILE.tmp.$$"
  if printf '%s\n' "$SESSION_ID" > "$TMP_FILE"; then
    mv "$TMP_FILE" "$TARGET_FILE"
  else
    rm -f "$TMP_FILE"
  fi
fi

START_OUTPUT=$(/data/data/com.termux/files/usr/bin/am start -n com.termux/com.termux.app.TermuxActivity --user current 2>&1)
echo "am start output: $START_OUTPUT" >> "$LOG"
echo "=== Done ===" >> "$LOG"
