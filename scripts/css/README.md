How to run the the PURGE for CSS.

From the root folder:
npm i -D purgecss glob
This makes sure the packages are updated.
Then run:
npm run css:unused
This will give you all the files it found that it looked at, the file is at: reports/unused-css-<timestamp>.json
Then run:
npm run css:purge:dry
This will create a list of files just like the report.
Then run:
npm run css:purge:apply
This will create .purge.css files with all the orginal data. The original files are all update.
Review all the files:
Make changes if needed then run when you are read: 
npm run css:purge:dist
This will apply the changes