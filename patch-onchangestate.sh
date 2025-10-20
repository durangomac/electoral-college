#!/bin/bash
set -e

FILE="electoral-college/src/app/app.component.ts"

if [ ! -f "$FILE" ]; then
  echo "❌ File not found: $FILE"
  exit 1
fi

echo "🔍 Patching $FILE ..."

# --- Replace contents of onChangeStateMode() ---
sed -i.bak -E '/onChangeStateMode\(.*\)\s*\{/,/^\s*\}/c\
  onChangeStateMode(evt: { state: string, mode: any }) {\n\
    console.log('\''[app] onChangeStateMode'\'', evt);\n\
    const usps = normalizeStateKey(evt.state) || String(evt.state).toUpperCase();\n\
    // Dispatch only; let overrides$ subscription perform recompute once\n\
    this.store.dispatch(setStateMode({ state: usps, mode: evt.mode } as any));\n\
  }' "$FILE"

# --- Replace body of overrides$ subscription ---
awk '
  /this\.overrides\$/ {inBlock=1}
  inBlock && /\.subscribe\(ov =>/ {print; getline; print "        // Skip if overrides haven'\''t actually changed (prevents redundant recompute)"; print "        const prevSig = this.latestOverrides ? JSON.stringify(this.latestOverrides) : \"\";"; print "        const nextSig = ov ? JSON.stringify(ov) : \"\";"; print "        if (prevSig === nextSig) return;"; print ""; print "        this.latestOverrides = ov;"; print "        console.log('\''[app] overrides$ update'\'', ov);"; print "        this.perDistrictWinnerDisplay = this.buildPerDistrictWinnerDisplay();"; print "        this.recompute();"; print "        this.stateSummary = this.buildStateSummary();"; print "        this.cdr.markForCheck();"; skip=1; next}
  inBlock && skip && /^\s*}\);/ {skip=0; inBlock=0; print; next}
  !skip {print}
' "$FILE" > "$FILE.tmp" && mv "$FILE.tmp" "$FILE"

echo "✅ Patch applied successfully."
echo "💾 Backup created at $FILE.bak"