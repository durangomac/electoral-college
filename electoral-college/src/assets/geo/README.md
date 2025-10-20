# Geo assets
Place TopoJSON here and keep names consistent with components:
- `us-states-topo.json` — US states with `STUSPS` (e.g., "WA")
- `us-cds-topo.json` — US congressional districts with `GEOID` (e.g., "5301" for WA-01)

Convert from Census cartographic boundary files using mapshaper:

```bash
# States (5m)
# Download cb_2023_us_state_5m.zip from Census, unzip to cb_2023_us_state_5m.*
npx -y mapshaper cb_2023_us_state_5m.shp -simplify 10% -proj wgs84 -o format=topojson us-states-topo.json

# Congressional Districts (118th, 5m)
# Download cb_2023_us_cd118_5m.zip, unzip to cb_2023_us_cd118_5m.*
npx -y mapshaper cb_2023_us_cd118_5m.shp -simplify 10% -proj wgs84 -o format=topojson us-cds-topo.json
