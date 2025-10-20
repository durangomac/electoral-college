npx -y @angular/cli@20 new electoral-college --routing --style=scss --strict --skip-install --skip-git
cd electoral-college
npm i


npx -y mapshaper cb_2024_us_state_5m.shp -simplify 10% -proj wgs84  -o format=topojson us-states-topo.json
npx -y mapshaper cb_2023_us_cd118_5m.shp -simplify 10% -proj wgs84 -o format=topojson us-cds-topo.json