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
  local BASE="https://www2.census.gov/geo/tiger/TIGER2008"

  fips_dir() {
    case "$1" in
      01) echo "01_ALABAMA" ;;
      02) echo "02_ALASKA" ;;
      04) echo "04_ARIZONA" ;;
      05) echo "05_ARKANSAS" ;;
      06) echo "06_CALIFORNIA" ;;
      08) echo "08_COLORADO" ;;
      09) echo "09_CONNECTICUT" ;;
      10) echo "10_DELAWARE" ;;
      11) echo "11_DISTRICT_OF_COLUMBIA" ;;
      12) echo "12_FLORIDA" ;;
      13) echo "13_GEORGIA" ;;
      15) echo "15_HAWAII" ;;
      16) echo "16_IDAHO" ;;
      17) echo "17_ILLINOIS" ;;
      18) echo "18_INDIANA" ;;
      19) echo "19_IOWA" ;;
      20) echo "20_KANSAS" ;;
      21) echo "21_KENTUCKY" ;;
      22) echo "22_LOUISIANA" ;;
      23) echo "23_MAINE" ;;
      24) echo "24_MARYLAND" ;;
      25) echo "25_MASSACHUSETTS" ;;
      26) echo "26_MICHIGAN" ;;
      27) echo "27_MINNESOTA" ;;
      28) echo "28_MISSISSIPPI" ;;
      29) echo "29_MISSOURI" ;;
      30) echo "30_MONTANA" ;;
      31) echo "31_NEBRASKA" ;;
      32) echo "32_NEVADA" ;;
      33) echo "33_NEW_HAMPSHIRE" ;;
      34) echo "34_NEW_JERSEY" ;;
      35) echo "35_NEW_MEXICO" ;;
      36) echo "36_NEW_YORK" ;;
      37) echo "37_NORTH_CAROLINA" ;;
      38) echo "38_NORTH_DAKOTA" ;;
      39) echo "39_OHIO" ;;
      40) echo "40_OKLAHOMA" ;;
      41) echo "41_OREGON" ;;
      42) echo "42_PENNSYLVANIA" ;;
      44) echo "44_RHODE_ISLAND" ;;
      45) echo "45_SOUTH_CAROLINA" ;;
      46) echo "46_SOUTH_DAKOTA" ;;
      47) echo "47_TENNESSEE" ;;
      48) echo "48_TEXAS" ;;
      49) echo "49_UTAH" ;;
      50) echo "50_VERMONT" ;;
      51) echo "51_VIRGINIA" ;;
      53) echo "53_WASHINGTON" ;;
      54) echo "54_WEST_VIRGINIA" ;;
      55) echo "55_WISCONSIN" ;;
      56) echo "56_WYOMING" ;;
      72) echo "72_PUERTO_RICO" ;;
      *) return 1 ;;
    esac
  }

  echo "Downloading TIGER/Line 2008 state Congressional Districts (110th) …"
  local SHP_ARGS=""
  # 50 states + DC + PR
  local FIPS_LIST="01 02 04 05 06 08 09 10 11 12 13 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 44 45 46 47 48 49 50 51 53 54 55 56 72"
  for FIPS in $FIPS_LIST; do
    local Z="tl_2008_${FIPS}_cd110.zip"
    local DIR
    DIR="$(fips_dir "$FIPS")" || { echo "WARN: No directory mapping for FIPS $FIPS; skipping" >&2; continue; }
    local URL="${BASE}/${DIR}/${Z}"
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

  # If fewer than 10 states downloaded, assume directory map or network issue
  local COUNT
  COUNT=$(printf %s "$SHP_ARGS" | grep -o "\.shp\"" | wc -l | tr -d ' ')
  if [ "$COUNT" -lt 10 ]; then
    echo "ERROR: Only $COUNT state shapefiles downloaded for 2008; aborting." >&2
    return 1
  fi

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