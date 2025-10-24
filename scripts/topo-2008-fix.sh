# Merge all state shapefiles
npx -y mapshaper data/cds/cd_2008/s_*/*.shp combine-files \
  -merge-layers name=districts \
  -clean \
  -proj wgs84 \
  -each 'cd = CD110FP === "00" ? "AL" : CD110FP.padStart(2, "0"); GEOID = STATEFP + cd' \
  -o format=topojson precision=0.0001 id-field=GEOID electoral-college/src/assets/geo/us-cds-2008-topo.json
  #-each 'cd=String(CD110FP); cd=(cd==="00"?"AL":(cd|0).toString().padStart(2,"0"))' \
  #-each "var ab={'01':'AL','02':'AK','04':'AZ','05':'AR','06':'CA','08':'CO','09':'CT','10':'DE','11':'DC','12':'FL','13':'GA','15':'HI','16':'ID','17':'IL','18':'IN','19':'IA','20':'KS','21':'KY','22':'LA','23':'ME','24':'MD','25':'MA','26':'MI','27':'MN','28':'MS','29':'MO','30':'MT','31':'NE','32':'NV','33':'NH','34':'NJ','35':'NM','36':'NY','37':'NC','38':'ND','39':'OH','40':'OK','41':'OR','42':'PA','44':'RI','45':'SC','46':'SD','47':'TN','48':'TX','49':'UT','50':'VT','51':'VA','53':'WA','54':'WV','55':'WI','56':'WY','72':'PR'}; STUSPS=ab[STATEFP]; ID=STUSPS+'-'+cd" \

#-----------------------------
#Type:     polygon
#Records:  441
#Bounds:   -178.2246390991649,-14.373707104255017,179.77392200000006,71.29633799999999
#CRS:      +proj=longlat +datum=WGS84
#Source:   electoral-college/src/assets/geo/us-cds-2016-topo.json

#Attribute data
#----------+-----------------
# Field    | First value
#----------+-----------------
# AFFGEOID | '5001500US4004'
# ALAND    | 25323003720
# AWATER   |   407947612
# CD115FP  | '04' * this one appears to be used also
# CDSESSN  | '115'
# GEOID    | '4004' * this one is used
# LSAD     | 'C2'
# STATEFP  | '40' * this one is used