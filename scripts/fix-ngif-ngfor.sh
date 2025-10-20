#!/bin/bash
set -e

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
echo "==> Scanning Angular components under: $ROOT_DIR/electoral-college/src/app"

# Function: ensure CommonModule import and standalone declaration
fix_component_file() {
  local file="$1"
  echo "  -> Patching $file"

  # Backup
  cp "$file" "$file.bak"

  # Add CommonModule import if missing
  if ! grep -q "@angular/common" "$file"; then
    sed -i '' "1s|^|import { CommonModule } from '@angular/common';\n|" "$file"
  fi

  # If not already standalone, inject standalone + imports
  if ! grep -q "standalone:" "$file"; then
    sed -i '' "s/selector:\\s*'[^']*',/&\n  standalone: true,\n  imports: [CommonModule],/" "$file"
  else
    # If imports array exists but doesn't include CommonModule
    if grep -q "imports:" "$file" && ! grep -q "CommonModule" "$file"; then
      sed -i '' "s/imports:\\s*\\[/imports: [CommonModule, /" "$file"
    fi
  fi
}

# Fix all components that have *ngIf or *ngFor in their HTML templates
find "$ROOT_DIR/electoral-college/src/app" -type f -name "*.html" | while read -r html; do
  if grep -qE "\\*ngIf|\\*ngFor" "$html"; then
    tsfile="${html%.html}.ts"
    if [ -f "$tsfile" ]; then
      fix_component_file "$tsfile"
    fi
  fi
done

# Fix ?? to || in any component HTMLs
echo "==> Replacing nullish coalescing (??) with logical OR (||)"
find "$ROOT_DIR/electoral-college/src/app" -type f -name "*.html" -exec \
  sed -i '' "s/\\?\\?/||/g" {} +

echo "✅ Patch complete. You can now re-run 'npm start'."