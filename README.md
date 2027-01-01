# Cascade Board

A live mountain weather dashboard for a skier in the Pacific Northwest. It maps Northwest Avalanche Center stations and USDA NRCS SNOTEL stations in Washington and Oregon, and plots the observations those networks actually report.

## Run

```bash
npm install
npm test
npm run build
npm start
```

Open http://127.0.0.1:8787

For frontend hot reload, run `npm run dev` and open http://127.0.0.1:5173. The API still listens on port 8787.

## What you can do

- **Map.** Pan and zoom a slippy map. The default basemap is OpenTopoMap. USGS topo, OpenStreetMap streets, and Esri satellite imagery are in the basemap menu. Pins sit on the station coordinates and are colored by 7-day new snow, 24-hour new snow, or current snow depth. Click a pin to add or remove it from the plots. Filter by All, NWAC, SNOTEL, or Ski resorts. Ski resorts shows only stations at a mapped ski area. Each resort shows one logo, large enough to read, including when Washington or Oregon fits on a phone. The logo badge carries the primary station's snowfall, and the other stations keep plain snowfall labels when zoomed in. The table under the map sorts by any column.
- **Plots.** Each expanded station opens with its own radar map, sized to 2 hours of storm travel from the 700 hPa steering wind. The radar header collapses that map on its own, and the collapsed choice is remembered. A mapped ski-area station then shows a collapsible lifts-and-gates section from that area's public report. Every station at that ski area, including the secondary stations, shows a Trail map link in the station header. On a phone the map pans with one finger and zooms with a pinch. Reset view restores the default extent. The map shows NOAA MRMS reflectivity and precip type, plus current HRRR model precip type over the Pacific where radar coverage ends. Play 12 hours animates the past 12 hours of archived intensity; the archive has no precip-type frames, and the map says so. Stop returns to the live view. The HRRR valid time is shown in Pacific time, and stale model fill is left off. One panel per selected station (up to eight). Metrics: new snow per hour, snow depth, precipitation running total, temperature, wind speed and gust, wind direction, and SWE. Ranges: 24 hours, 3 days, 7 days, 10 days, 14 days. The range buttons sit in the forecast model bar. Each range sets the x-axis to that long before now and that long after now, and the forecast is cut off at the right edge. Units are inches, °F, and mph.
- **Memory.** The view, source filter, range, metrics, station selection, map stat, and basemap are stored in the URL and in `localStorage`. Collapsed radar maps and collapsed lift sections are stored in `localStorage`.

## Data

Both upstreams allow browser CORS. The server still proxies them so it can retry, cache, and derive new snow once.

- **NWAC** comes from `api.snowobs.com`. The public widget token is read at runtime from the JSON embedded in [nwac.us](https://nwac.us/). It is cached for 12 hours and refreshed if the API rejects it. Five-minute duplicate sensors are hidden. Mt. St. Helens and retired sites stay on the map and are marked archived.
- **SNOTEL** comes from the NRCS AWDB REST API for active `*:WA:SNTL` and `*:OR:SNTL` stations. The station list is slow and individual hourly requests are fetched with a concurrency of 4 and retries. Results are cached on disk under `server/cache/` (gitignored).

Freshness:

- Station catalogs are cached for 6 hours.
- Observations are treated as fresh for 15 minutes. A plot can show a cache up to 6 hours old while a background fetch is in flight.
- The header shows NWAC and SNOTEL progress. Refresh refetches only the stations on the plots (at most once a minute each), updates those map pins, and shows each location's latest observation time.
- Map pins color in as each station finishes. NWAC usually fills in within a minute. The full SNOTEL pass takes longer because AWDB is slow and sometimes drops requests.

## How new snow is derived

NWAC does not publish a new-snow field.

- When the 24-hour snow board is sane, each hour's new snow is the rise in that board. A reset (the board drops back toward zero) counts the new reading, not the drop.
- Boards that are mostly negative, including Hood Meadows Base, are discarded. New snow then comes from rises in snow depth and is marked estimated (`~` on the map and amber bars on the plot).
- One-hour spikes are dropped. A depth series that spends the week both near the ground and above 120 inches is rejected. Blewett Pass (NWAC station 48) is in that category; its board is still used when the board itself is valid.
- SNOTEL has no snow board. New snow is the rise in `SNWD` and is always marked estimated. SWE is `WTEQ`. Precipitation on both networks is the running sum of hourly increments inside the selected window. SNOTEL increments come from the `PREC` accumulator, ignoring tiny negative noise.
- NWAC wind is `wind_speed` and `wind_gust` (or `wind_speed_average` and `wind_speed_maximum`), in mph. A precip station that has no anemometer uses the wind from the higher station on the same nwac.us page, such as Meadows Base from Meadows Blue. A station with no wind sensor draws no wind line. A reported zero stays zero.
- NWAC new-snow plots also draw "Snow from precip (10:1), cumulative" on the same right-hand axis as forecast accumulated snow. The total starts at 0 for the plotted window. At or below 32°F each hour adds that hour's precipitation times 10; above 32°F it adds 0. A missing temperature or precipitation hour adds nothing and the line keeps its total. The line is colored by temperature: light blue at 20°F and below, dark blue at 26°F, dark purple at 32°F, yellow at 33°F, and red at 40°F and above. A flat stretch above freezing keeps that warm color. The legend shows the scale. SNOTEL plots do not include it.
- A second dashed 10:1 line uses the same precip and the air temperature from the highest station on the same NWAC page, such as Meadows Blue for Meadows Base. It is drawn only when that higher station reports air temperature. The right-hand axis grows to fit it.
- Forecast accumulated snow uses those same temperature colors, from the selected model's temperature at each hour, on NWAC and SNOTEL plots. A warm forecast hour stays yellow or red even when the total is flat. The right-hand axis label matches the other axis.
- The accumulated snow plot also shows forecast cloud cover as a thin strip along the top. The inch axis and the time axis stay the same. Past station hours stay blank because the stations do not measure clouds. GFS uses GRIB total cloud cover, or Open-Meteo `gfs_global` if the GRIB sources fail. Euro and AI use Open-Meteo, or ECMWF Open Data when Open-Meteo is down. Google AI GRIB has no cloud field, so that plot uses Open-Meteo `ncep_aigfs025` and names that source. A missing value is left blank.

## Gaps

- The first full SNOTEL coloring can take a long while. Failed stations stay gray until the next refresh.
- AWDB times are converted with the `dataTimeZone` offset on the station record. Around daylight-saving changes that offset can be an hour off if NRCS is publishing standard time.
- OpenTopoMap is a public volunteer tile service. If tiles fail, switch the basemap to USGS topo.
- After a cold start the page shows "Loading forecast…" and polls until the selected model is ready. Euro and AI publish once 24 hours of ECMWF steps are in, and each model names the source that served it.
- Forecast snow can come from GFS 0.25°, ECMWF IFS 0.25°, ECMWF AIFS 0.25°, or Google AI (AIGFS, `graphcast025`). The GFS, Euro, AI, and Google switch is kept in the page address, and the status line names the source that served the run. GFS snow is 10:1 from frozen precipitation. IFS and AIFS use the model's snowfall field when Open-Meteo serves them, and ECMWF Open Data snowfall (water equivalent at 10:1) when Open-Meteo is rate limited or down. AIGFS snow is 10:1 from precipitation while 2 m temperature is at or below freezing, because that model has no snowfall field; gusts and freezing level stay empty. WeatherNext 2 is not used: it needs a Google Cloud account. NOAA's AIGFS GRIB is read from NOMADS, then the AWS bucket `noaa-nws-graphcastgfs-pds`, then Open-Meteo `ncep_aigfs025`. A failed download keeps the last good run and retries. If NOMADS returns 429, 5xx, or times out, GFS is read from AWS Open Data and then the Google Cloud public bucket. A 429 from Open-Meteo skips the other Open-Meteo host and reads ECMWF Open Data.
- Plot time axes tick every 12 hours on Pacific midnight and noon. Night is shaded from sunset to sunrise at the station. A collapsed plot header gives a short ski outlook when the selected model shows at least 6 inches in 24 hours or 4 inches overnight.
- This is station weather, not an avalanche forecast.
