#!/usr/bin/env bash
# --- Fetch & build congressional district TopoJSONs for selected years ---
# Requirements: curl, unzip, and Node+npx (for mapshaper)

# Resolve paths relative to this script so it works from any CWD
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

mkdir -p "${REPO_ROOT}/data/cds"
cd "${REPO_ROOT}/data/cds"

# Map of target election year -> download URL for national Congressional Districts
# Notes:
#  - 2020 uses 116th Congress boundaries (cb_2020_us_cd116_5m.zip)
#  - 2016 uses 115th Congress boundaries (cb_2016_us_cd115_5m.zip)
#  - 2012 uses 113th Congress boundaries. Only a 1:500k national file is posted under the rd13 directory
#    as cb_rd13_us_cd113_500k.zip.
#  - 2008 elections used the 110th Congress boundaries (2007–2009). Older national files live under PREVGENZ.
#    The directory is PREVGENZ/cd/cd110shp/. If this exact file name ever changes, update the URL below.


get_url() {
  case "$1" in
    2020) echo "https://www2.census.gov/geo/tiger/GENZ2020/shp/cb_2020_us_cd116_5m.zip" ;;
    2016) echo "https://www2.census.gov/geo/tiger/GENZ2016/shp/cb_2016_us_cd115_5m.zip" ;;
    2012) echo "https://www2.census.gov/geo/tiger/GENZ2012/cd/cb_rd13_us_cd113_500k.zip" ;;
    2008) echo "https://www2.census.gov/geo/tiger/PREVGENZ/cd/cd110shp/cb_us_cd110_500k.zip" ;;
    *) return 1 ;;
  esac
}

build_2008_from_states() {
  local WORKDIR="$1"   # e.g., cd_2008
  local OUTFILE="$2"   # e.g., us-cds-2008-topo.json
  local BASE="https://www2.census.gov/geo/tiger/TIGER2008/CD"

  # 50 states + DC + PR (state FIPS codes). Bash 3.2-friendly plain string list.
  local FIPS_LIST="01 02 04 05 06 08 09 10 11 12 13 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 44 45 46 47 48 49 50 51 53 54 55 56 72"

  echo "Downloading TIGER/Line 2008 state Congressional Districts (110th) …"
  local SHP_ARGS=""
  for FIPS in $FIPS_LIST; do
    local Z="tl_2008_${FIPS}_cd110.zip"
    local URL="${BASE}/${Z}"
    local SDIR="${WORKDIR}/s_${FIPS}"
    mkdir -p "$SDIR"
    echo "  - $Z"
    curl -fL "$URL" -o "${WORKDIR}/${Z}" || { echo "WARN: $Z not found; skipping" >&2; continue; }
    unzip -o -d "$SDIR" "${WORKDIR}/${Z}" >/dev/null || { echo "WARN: unzip failed for $Z; skipping" >&2; continue; }
    # Pick the first .shp in that state dir
    local S=$(find "$SDIR" -maxdepth 1 -name "*.shp" | head -n1)
    if [ -n "$S" ]; then
      SHP_ARGS+=" \"$S\""
    fi
  done

  if [ -z "$SHP_ARGS" ]; then
    echo "ERROR: No state shapefiles were downloaded for 2008." >&2
    return 1
  fi

  echo "Merging per-state shapefiles -> $OUTFILE"
  # shellcheck disable=SC2086
  eval npx -y mapshaper $SHP_ARGS \
    -merge-layers \
    -simplify 10% \
    -proj wgs84 \
    -o format=topojson precision=0.0001 "$OUTFILE"
}

# Note: 2008 (110th Congress) has no national CB file in a stable location; we assemble it from
# per-state TIGER/Line files (tl_2008_##_cd110.zip) under TIGER2008/CD.

for YEAR in 2020 2016 2012 2008; do
  # One-time dependency check
  if [ "${YEAR}" = "2020" ]; then
    for cmd in curl unzip npx; do
      command -v "$cmd" >/dev/null 2>&1 || { echo "ERROR: '$cmd' is required but not installed." >&2; exit 1; }
    done
  fi

  ZIP_URL="$(get_url "$YEAR")" || true
  WORKDIR="cd_$YEAR"
  OUTFILE="us-cds-${YEAR}-topo.json"
  rm -rf "$WORKDIR" && mkdir -p "$WORKDIR"

  if [ "$YEAR" = "2008" ]; then
    printf "\n==> Processing %s via per‑state TIGER files (tl_2008_##_cd110.zip)\n" "$YEAR"
    build_2008_from_states "$WORKDIR" "$OUTFILE" || { echo "ERROR: Building 2008 from states failed" >&2; exit 1; }
  else
    printf "\n==> Processing %s from %s\n" "$YEAR" "$ZIP_URL"
    ZIP_FILE="$(basename "$ZIP_URL")"
    if [ ! -f "$ZIP_FILE" ]; then
      echo "Downloading $ZIP_FILE ..."
      curl -fL "$ZIP_URL" -o "$ZIP_FILE"
    else
      echo "Using cached $ZIP_FILE"
    fi
    unzip -o -d "$WORKDIR" "$ZIP_FILE" >/dev/null
    SHP_FILE=$(find "$WORKDIR" -maxdepth 1 -name "*.shp" | head -n1)
    if [ -z "$SHP_FILE" ]; then
      echo "ERROR: No .shp found in $ZIP_FILE for year $YEAR" >&2
      exit 1
    fi
    echo "Converting $SHP_FILE -> $OUTFILE"
    npx -y mapshaper "$SHP_FILE" \
      -simplify 10% \
      -proj wgs84 \
      -o format=topojson precision=0.0001 "$OUTFILE"
  fi

  echo "✔ Wrote $(pwd)/$OUTFILE"

done

# Return to original working directory
cd "${REPO_ROOT}" >/dev/null 2>&1 || true
# --- end fetch & build block ---