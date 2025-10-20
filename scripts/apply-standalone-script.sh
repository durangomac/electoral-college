#!/usr/bin/env bash
set -euo pipefail

# --- config ---
ROOT_DIR="$(pwd)"
APP_DIR="$ROOT_DIR/src/app"


echo "==> Applying standalone wiring in: $ROOT_DIR"

prepend_text() {
  # Usage: prepend_text "<multi-line text>" <file>
  local text="$1"
  local file="$2"
  backup "$file"
  # Prepend text safely in a temp file (BSD/macOS friendly)
  { printf "%s\n" "$text"; cat "$file"; } > "$file.tmp" && mv "$file.tmp" "$file"
}

backup() {
  local f="$1"
  if [[ -f "$f" && ! -f "$f.bak" ]]; then
    cp "$f" "$f.bak"
    echo "     backup: $f -> $f.bak"
  fi
}

replace_file() {
  local path="$1"
  local content="$2"
  backup "$path"
  printf "%s" "$content" > "$path"
  echo "     wrote: $path"
}

# -------------------------------------------------------------------
# 1) StateControlsComponent: standalone + FormsModule/CommonModule
# -------------------------------------------------------------------
SC_TS="$APP_DIR/components/state-controls/state-controls.component.ts"
if [[ -f "$SC_TS" ]]; then
  echo "-> Patching StateControlsComponent"
  replace_file "$SC_TS" "$(cat <<'TS'
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AllocationMode } from '../../models';

@Component({
  selector: 'app-state-controls',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './state-controls.component.html',
  styleUrls: ['./state-controls.component.scss']
})
export class StateControlsComponent {
  @Input() states: string[] = [];
  @Input() overrides: Record<string, AllocationMode> = {};
  @Output() changeMode = new EventEmitter<{ state: string, mode: AllocationMode }>();

  defaultMode: AllocationMode = 'actual';
  modes: { key: AllocationMode, label: string }[] = [
    { key: 'actual', label: 'Actual (certified)' },
    { key: 'by_district', label: 'By District (+2 statewide)' },
    { key: 'state_proportional', label: 'Statewide Proportional' },
    { key: 'national_popular', label: 'National Popular Winner' },
  ];

  onModeChange(state: string, mode: AllocationMode) {
    this.changeMode.emit({ state, mode });
  }
}
TS
)"
  # Optional: quiet the ?? warning
  SC_HTML="$APP_DIR/components/state-controls/state-controls.component.html"
  if [[ -f "$SC_HTML" ]]; then
    backup "$SC_HTML"
    sed -E -i '' 's/\[ngModel\]="overrides\[s\]\s*\?\?\s*defaultMode"/[ngModel]="overrides[s] || defaultMode"/' "$SC_HTML" 2>/dev/null || \
    sed -E -i 's/\[ngModel\]="overrides\[s\]\s*\?\?\s*defaultMode"/[ngModel]="overrides[s] || defaultMode"/' "$SC_HTML" || true
  fi
fi

# -------------------------------------------------------------------
# 2) HeaderComponent: standalone + FormsModule/CommonModule, ngValue
# -------------------------------------------------------------------
HDR_TS="$APP_DIR/components/header/header.component.ts"
if [[ -f "$HDR_TS" ]]; then
  echo "-> Patching HeaderComponent"
  # Ensure standalone + imports
  backup "$HDR_TS"
  # Fully rewrite to be deterministic (keeps selector/template/style paths)
  # We preserve existing class name/inputs/outputs by reusing common structure.
  # If your file diverges heavily, adjust this block.
  replace_file "$HDR_TS" "$(cat <<'TS'
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'app-header',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './header.component.html',
  styleUrls: ['./header.component.scss']
})
export class HeaderComponent {
  @Input() year!: number;
  @Input() years: number[] = [];
  @Output() yearChange = new EventEmitter<number>();
}
TS
)"
  # Template: use ngValue so (ngModelChange) emits a number not a DOM Event
  HDR_HTML="$APP_DIR/components/header/header.component.html"
  if [[ -f "$HDR_HTML" ]]; then
    echo "   - Updating header template to use [ngValue]"
    backup "$HDR_HTML"
    # Replace <option [value]="y"> with [ngValue]
    sed -E -i '' 's/\[value\]="y"/[ngValue]="y"/g' "$HDR_HTML" 2>/dev/null || \
    sed -E -i 's/\[value\]="y"/[ngValue]="y"/g' "$HDR_HTML" || true
  fi
fi

# -------------------------------------------------------------------
# 3) ElectoralBar, MapDistricts, MapSenate -> standalone + CommonModule
# -------------------------------------------------------------------
make_standalone_common() {
  local cmp_path="$1"
  if [[ -f "$cmp_path" ]]; then
    echo "-> Patching $(basename "$cmp_path") (standalone + CommonModule)"
    backup "$cmp_path"

    # Ensure CommonModule import
    grep -q "@angular/common" "$cmp_path" || \
      (printf "\nimport { CommonModule } from '@angular/common';\n" >> "$cmp_path")

    # Add/replace decorator keys: standalone + imports: [CommonModule]
    # Insert standalone and imports after selector in @Component block
    # This is a best-effort sed that works with typical formatting.
    sed -E -i '' \
      -e "s/@Component\(\{([^}]*)selector:\s*'([^']+)'/\@Component({\1selector: '\2',\n  standalone: true,\n  imports: [CommonModule]/" \
      "$cmp_path" 2>/dev/null || \
    sed -E -i \
      -e "s/@Component\(\{([^}]*)selector:\s*'([^']+)'/\@Component({\1selector: '\2',\n  standalone: true,\n  imports: [CommonModule]/" \
      "$cmp_path" || true

    # If an imports array already exists, try to merge in CommonModule (idempotent)
    sed -E -i '' \
      -e "s/imports:\s*\[([^\]]*)\]/imports: [\1, CommonModule]/" \
      "$cmp_path" 2>/dev/null || \
    sed -E -i \
      -e "s/imports:\s*\[([^\]]*)\]/imports: [\1, CommonModule]/" \
      "$cmp_path" || true
  fi
}

make_standalone_common "$APP_DIR/components/electoral-bar/electoral-bar.component.ts"
make_standalone_common "$APP_DIR/components/map-districts/map-districts.component.ts"
make_standalone_common "$APP_DIR/components/map-senate/map-senate.component.ts"

# -------------------------------------------------------------------
# 4) App root: either app.component.ts (classic) or app.ts (new)
#     - standalone + imports + AsyncPipe
#     - safely move store-select fields into constructor
#     - add getColors(meta) helper
#     - import child components
# -------------------------------------------------------------------
import_children_block=$(
cat <<'IMPS'
import { CommonModule, AsyncPipe } from '@angular/common';
import { HeaderComponent } from './components/header/header.component';
import { ElectoralBarComponent } from './components/electoral-bar/electoral-bar.component';
import { MapDistrictsComponent } from './components/map-districts/map-districts.component';
import { MapSenateComponent } from './components/map-senate/map-senate.component';
import { StateControlsComponent } from './components/state-controls/state-controls.component';
IMPS
)

wire_component_decorator() {
  local f="$1"
  # Add standalone + imports (idempotent attempts)
  sed -E -i '' \
    -e "s/@Component\(\{([^}]*)selector:\s*'([^']+)'/\@Component({\1selector: '\2',\n  standalone: true,\n  imports: [CommonModule, AsyncPipe, HeaderComponent, ElectoralBarComponent, MapDistrictsComponent, MapSenateComponent, StateControlsComponent]/" \
    "$f" 2>/dev/null || \
  sed -E -i \
    -e "s/@Component\(\{([^}]*)selector:\s*'([^']+)'/\@Component({\1selector: '\2',\n  standalone: true,\n  imports: [CommonModule, AsyncPipe, HeaderComponent, ElectoralBarComponent, MapDistrictsComponent, MapSenateComponent, StateControlsComponent]/" \
    "$f" || true

  # Merge AsyncPipe and children to existing imports if present
  sed -E -i '' \
    -e "s/imports:\s*\[([^\]]*)\]/imports: [\1, CommonModule, AsyncPipe, HeaderComponent, ElectoralBarComponent, MapDistrictsComponent, MapSenateComponent, StateControlsComponent]/" \
    "$f" 2>/dev/null || \
  sed -E -i \
    -e "s/imports:\s*\[([^\]]*)\]/imports: [\1, CommonModule, AsyncPipe, HeaderComponent, ElectoralBarComponent, MapDistrictsComponent, MapSenateComponent, StateControlsComponent]/" \
    "$f" || true
}

add_helper_and_move_store() {
  local f="$1"

  # Ensure imports for rxjs/store/data service/selectors exist (best effort)
  grep -q "from 'rxjs'" "$f" || sed -E -i '' "1i\\
import { Observable } from 'rxjs';
" "$f" 2>/dev/null || sed -E -i "1i import { Observable } from 'rxjs';" "$f" || true

  grep -q "@ngrx/store" "$f" || sed -E -i '' "1i\\
import { Store } from '@ngrx/store';
" "$f" 2>/dev/null || sed -E -i "1i import { Store } from '@ngrx/store';" "$f" || true

  grep -q "./data.service" "$f" || sed -E -i '' "1i\\
import { DataService } from './data.service';
" "$f" 2>/dev/null || sed -E -i "1i import { DataService } from './data.service';" "$f" || true

  grep -q "./store/selectors" "$f" || sed -E -i '' "1i\\
import { selectYear, selectDataset, selectComputed, selectOverrides } from './store/selectors';
" "$f" 2>/dev/null || sed -E -i "1i import { selectYear, selectDataset, selectComputed, selectOverrides } from './store/selectors';" "$f" || true

  # Replace field initializers that reference this.store with safe-typed declarations (no non-null assertions)
  backup "$f"
  sed -E -i '' \
    -e "s/([a-zA-Z0-9_]+)\\$\s*=\s*this\.store\.select\(selectYear\);/year\$: Observable<number> = undefined as any;/g" \
    -e "s/([a-zA-Z0-9_]+)\\$\s*=\s*this\.store\.select\(selectDataset\);/dataset\$: Observable<any> = undefined as any;/g" \
    -e "s/([a-zA-Z0-9_]+)\\$\s*=\s*this\.store\.select\(selectComputed\);/computed\$: Observable<any> = undefined as any;/g" \
    -e "s/([a-zA-Z0-9_]+)\\$\s*=\s*this\.store\.select\(selectOverrides\);/overrides\$: Observable<any> = undefined as any;/g" \
    "$f" 2>/dev/null || true

  # Ensure constructor assignments (best effort: append if missing)
  if ! grep -q "this\.year\$\s*=\s*this\.store\.select\(selectYear\);" "$f"; then
    sed -E -i '' \
      -e "s/constructor\s*\(([^)]*)\)\s*\{/constructor(\1) {\n    this.year$ = this.store.select(selectYear);\n    this.dataset$ = this.store.select(selectDataset);\n    this.computed$ = this.store.select(selectComputed);\n    this.overrides$ = this.store.select(selectOverrides);\n/g" \
      "$f" 2>/dev/null || \
    sed -E -i \
      -e "s/constructor\s*\(([^)]*)\)\s*\{/constructor(\1) {\n    this.year$ = this.store.select(selectYear);\n    this.dataset$ = this.store.select(selectDataset);\n    this.computed$ = this.store.select(selectComputed);\n    this.overrides$ = this.store.select(selectOverrides);\n/g" \
      "$f" || true
  fi

  # Add getColors helper if missing
  if ! grep -q "getColors\s*\(" "$f"; then
    cat >> "$f" <<'TS'

  getColors(meta: { candidates: { id: string; color: string }[] }): Record<string, string> {
    const out: Record<string, string> = {};
    for (const c of meta.candidates) out[c.id] = c.color;
    return out;
  }
TS
  fi
}

APP_COMPONENT_TS="$APP_DIR/app.component.ts"
APP_TS="$APP_DIR/app.ts"
APP_HTML_CLASSIC="$APP_DIR/app.component.html"
APP_HTML_NEW="$APP_DIR/app.html"

if [[ -f "$APP_COMPONENT_TS" ]]; then
  echo "-> Wiring classic root: app.component.ts"
  # Bring in Common/Async/children imports
  if ! grep -q "HeaderComponent" "$APP_COMPONENT_TS"; then
    prepend_text "$import_children_block" "$APP_COMPONENT_TS"
  fi
  wire_component_decorator "$APP_COMPONENT_TS"
  add_helper_and_move_store "$APP_COMPONENT_TS"
elif [[ -f "$APP_TS" ]]; then
  echo "-> Wiring new-style root: app.ts"
  # Add child imports at top
  if ! grep -q "HeaderComponent" "$APP_TS"; then
    prepend_text "$import_children_block" "$APP_TS"
  fi
  wire_component_decorator "$APP_TS"
  add_helper_and_move_store "$APP_TS"
else
  echo "!! Could not find app root (expected src/app/app.component.ts or src/app/app.ts). Skipping root wiring."
fi

# -------------------------------------------------------------------
# 5) Replace Object.fromEntries(...) with getColors(...) in app template
# -------------------------------------------------------------------
for TPL in "$APP_HTML_CLASSIC" "$APP_HTML_NEW"; do
  if [[ -f "$TPL" ]]; then
    echo "-> Updating template colors binding in: $TPL"
    backup "$TPL"
    sed -E -i '' 's/\[colors\]="Object\.fromEntries\(dataset\.meta\.candidates\.map\(.+\)\)"/[colors]="getColors(dataset.meta)"/g' "$TPL" 2>/dev/null || \
    sed -E -i 's/\[colors\]="Object\.fromEntries\(dataset\.meta\.candidates\.map\(.+\)\)"/[colors]="getColors(dataset.meta)"/g' "$TPL" || true
  fi
done

# -------------------------------------------------------------------
# 6) Dev type packages for d3/topojson
# -------------------------------------------------------------------
echo "-> Installing type packages for d3/topojson-client"
npm i --save-dev @types/d3 @types/topojson-client

echo "==> Done. Suggested next steps:"
echo "    - npm start"
echo "    - If Angular still complains about unknown elements, ensure each child component path matches the ones in this script."