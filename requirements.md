# Cascade Board requirements

Cascade Board is a public mountain-weather dashboard for a skier in the Pacific Northwest. These requirements are the behavior in the app, the README, and the reported basemap bug.

## 1. Data sources

1.1. Include every Northwest Avalanche Center weather station, loaded from the SnowObs API (`api.snowobs.com`).
1.2. Include every active USDA NRCS SNOTEL station in Washington and Oregon (`*:WA:SNTL` and `*:OR:SNTL` from the AWDB REST API).
1.3. Present both networks as one catalog. The user can show All, NWAC only, or SNOTEL only.
1.4. Hide NWAC five-minute duplicate sensors. Keep Mt. St. Helens and retired sites on the map and mark them archived.
1.5. NWAC does not publish a new-snow field. When the 24-hour snow board is sane, each hour's new snow is the rise in that board. A reset counts the new reading, not the drop.
1.6. Discard snow boards that are mostly negative, including Hood Meadows Base. New snow then comes from rises in snow depth and is marked estimated.
1.7. Drop one-hour spikes. Reject a depth series that spends the week both near the ground and above 120 inches. Blewett Pass (NWAC station 48) is in that category; its board is still used when the board itself is valid.
1.8. SNOTEL has no snow board. New snow is the rise in `SNWD` and is always estimated. SWE is `WTEQ`.
1.9. Precipitation on both networks is the running sum of hourly increments inside the selected window. SNOTEL increments come from the `PREC` accumulator, ignoring tiny negative noise.
1.10. For an NWAC station, each hour also gets a derived snowfall from that hour's own precipitation and air temperature. Below 32°F (0°C), derived snow in inches is the hour's new precipitation in inches times 10. At 32°F and above, the value is 0. A missing temperature or a missing precipitation increment is a gap, not a zero. Celsius temperatures and millimeter or centimeter precipitation are converted to °F and inches before the multiplication. The comparison uses the temperature at the 0.1° resolution shown on the temperature plot.
1.11. That temperature is the station's own air-temperature sensor. Soil temperature and equipment temperature are not used. NWAC publishes `air_temp` at the station elevation, and the precip gauge is at that same elevation. If a response includes more than one air-temperature series, the series whose sensor elevation is closest to the precip gauge is used. A series with no elevation of its own is treated as mounted at the station elevation. A tie prefers the series named `air_temp`. SNOTEL stations do not get this derived series.
1.12. Convert AWDB timestamps with the station `dataTimeZone` offset. Around daylight-saving changes that offset can be an hour off if NRCS is publishing standard time.
1.13. Station weather and the avalanche forecast are separate. The avalanche forecast is NWAC's product, documented in section 10, and it is not derived from these station observations.

## 2. Map

2.1. The map is a pannable, zoomable slippy map (zoom 5 through 16, opening on the Cascades) used to find stations and add them to the plots.
2.2. Pins sit on station coordinates. Stations that share a coordinate are nudged apart so each pin stays clickable.
2.3. The user chooses the pin stat: total new snow over the past 7 days (the default), new snow over the past 24 hours, total snow depth, or forecast snowfall over the next 24 hours, 48 hours, 7 days, or 10 days. Forecast stats are defined in section 8.
2.4. Pins are colored on a scale for that stat. Gray means there is no reading. A tilde means the new-snow value is estimated. Value labels appear as the user zooms in.
2.5. Clicking a pin opens a popup with depth, 24-hour new snow, 7-day new snow, temperature, wind, the observation time, and the forecast snow totals. Add to plots and Remove from plots are buttons in that popup.
2.6. A search box filters the pins and the table by station name and related text.
2.7. The table under the map lists the same stations and sorts by any column (name, source, elevation, depth, 24-hour snow, 7-day snow, temperature, wind, time). Choosing a row flies the map to that station. The table can be hidden.
2.8. The header shows how many NWAC and SNOTEL stations are loaded and how far the live refresh has gotten. Pins color in as each station finishes.
2.9. Zoom and scale controls stay available. Station markers and other overlays stay above the base tiles.

## 3. Base maps

3.1. The default base map is OpenTopoMap.
3.2. The menu also offers USGS topo, OpenStreetMap streets, and Esri satellite imagery.
3.3. Each provider has its own HTTPS tile template and a non-empty attribution. OpenTopoMap uses `{s}` with subdomains `abc`. USGS and Esri use `{z}/{y}/{x}`. Streets uses `{z}/{x}/{y}`.
3.4. Choosing any base map swaps the tiles immediately. Exactly one base layer is ever shown.
3.5. Switching back and forth, including back to OpenTopoMap, keeps working. The map center and zoom stay put.
3.6. Providers that do not use `{s}` must not pass `subdomains` into Leaflet. An explicit empty or `undefined` subdomains option overwrites Leaflet's default and `getTileUrl` throws, which leaves a blank map.
3.7. Street tiles are requested with `referrerPolicy: origin`, because the OpenStreetMap tile policy returns a blocked image when no Referer is sent.
3.8. OpenTopoMap is a public volunteer service. If those tiles fail, the user can switch to USGS topo.
3.9. The choice is stored in the URL query parameter `b` and in `localStorage` under `cascade-board-v1`, and it is restored on reload. A shared URL wins over localStorage. An unknown `b` falls back to OpenTopoMap.

## 4. Plots

4.1. The plots view shows one panel per user-selected station, up to eight. Adding a ninth asks the user to remove one first.
4.2. The user turns metrics on and off. The metrics are new snow per hour, snow depth, precipitation running total, temperature, wind speed and gust, wind direction, and SWE.
4.3. Ranges are 24 hours, 3 days, 7 days, and 14 days. Choosing one sets the plot x-axis to that long before now and that long after now: 24h is a 48-hour axis, 3d is 6 days, 7d is 14 days, and 14d is 28 days. Observed history fills the past side. Forecast traces, including the accumulated forecast line, are drawn only on the future side and stop at the right edge, so a 10-day or 16-day model run does not stretch a shorter chart. The axis min, max, and ticks update with the selection. A longer range fetches the extra history. Units are inches, °F, and mph.
4.4. Estimated new snow is drawn differently from measured new snow. SWE is plotted for SNOTEL only; an NWAC panel says that station does not report it.
4.5. The default metrics are new snow, depth, temperature, and wind. The default stations are a small NWAC and SNOTEL set in the Cascades.
4.6. A station can also be added from the plots list. Search filters that list.
4.7. On an NWAC new-snow-per-hour plot, the derived 10:1 series from 1.10 is drawn as a running total labeled "Snow from precip (10:1), cumulative". The total starts at 0 at the left edge of the selected time range and adds each hour's derived snow. Changing 24h, 3d, 7d, or 14d restarts that total at the new left edge. A missing hour adds nothing, and the line keeps the total it already has instead of breaking or resetting. The line shares the right-hand accumulated axis with forecast accumulated snow, and that axis scales to whichever of the two totals is larger. The tooltip shows the cumulative total and that hour's increment. The legend control toggles the line without removing the recorded or forecast new snow. SNOTEL new-snow plots do not include it. The line covers observed hours only.

## 5. State

5.1. The view (map or plots), source filter, plot range, metrics, station selection, map stat (including the forecast windows), basemap, forecast model, and which plot panels are expanded persist in the URL and in `localStorage`. The expanded set is the `open` query parameter, a comma-separated list of station ids. The model is the `model` query parameter.
5.2. When the URL contains any of those fields, the URL is the source of truth and omitted fields use the defaults. Otherwise the saved local state is used. Broken local storage is ignored.
5.3. At most eight station ids are kept, and at most eight expanded panel ids. Unknown metric ids are dropped. Unknown view, source, range, stat, basemap, or model values fall back to the defaults. A missing `open` value means every plot panel is collapsed. The default model is GFS 0.25°. `model=ecmwf_aifs025` selects ECMWF AIFS.
5.4. There is no viewer account. Anyone with the link sees the same selection.

## 6. Live data and caching

6.1. The browser talks only to this app. The server proxies NWAC and SNOTEL so it can retry, cache, and derive new snow once.
6.2. The NWAC widget token is scraped at runtime from the public pages on nwac.us. It is not a committed secret. It is cached for 12 hours and refreshed if SnowObs rejects it.
6.3. Station catalogs are cached for 6 hours, in memory and on disk.
6.4. Observations are fresh for 15 minutes. A normal plot load (`GET /api/series`) may show a cache up to 6 hours old while a background fetch is in flight, and that response is marked stale. The page keeps that response until the viewer presses Refresh or changes the selection or the time range.
6.5. NWAC series requests run with concurrency 8. SNOTEL series requests run with concurrency 4, because AWDB is slow and sometimes drops requests. Failed fetches are retried. A failed station stays gray until the next refresh.
6.6. Disk cache lives in `server/cache/` and is gitignored. The process still walks both catalogs once when it starts, so the map can color in. That walk is not what the Refresh button does.
6.7. The API exposes `GET /api/health`, `GET /api/stations`, `GET /api/summary`, `GET /api/series`, `GET /api/forecast`, `GET /api/avalanche`, and `POST /api/refresh`. API responses are not stored by the browser. The built client is served from `dist`, with the index document for non-API routes.
6.8. Refresh is scoped to the stations currently in the plots, at most eight. The button sends `POST /api/refresh` with those ids and the selected time range. The server fetches those stations from upstream, bypassing the 15-minute fresh window and the 6-hour stale window, writes the new series, and updates the map pins for those stations only. A request with no station ids is rejected. The same station is fetched at most once per 60 seconds; a repeat inside that minute returns the series just written (`limited: true`) and still updates the plots. A request that arrives while that station's fetch is already running waits for it instead of returning the older cache.
6.9. The button shows Refreshing while the request is in flight and is disabled for that time. Each plot location shows Updated with the latest observation time, on the collapsed header and in the expanded panel. That time is the observation, not the moment the cache was fetched. SNOTEL's newest hour can still be about an hour behind the clock because AWDB publishes hourly with lag; Updated shows that observation time.
6.10. A station that fails shows an error banner and does not replace the other stations. After the observation fetch, Refresh also asks each forecast model to look again and the avalanche cache to load again. An unchanged GFS run is not downloaded again. A failed forecast refresh does not replace a model that already has a good run.

## 7. Hosting

7.1. The app is public. There is no viewer sign-in.
7.2. The process is `npm start` (`node server/index.js`). It reads `process.env.PORT` and listens on `0.0.0.0`. Locally, with no `PORT`, it uses 8787.
7.3. Production hosting is the free Render web service, which deploys from `main`. Render's filesystem is ephemeral, so the on-disk cache is a performance cache, not the source of truth.
7.4. `node_modules` and `dist` are not committed. `npm run build` writes the client into `dist`. `npm test` runs the server tests and the client tests.
7.5. Frontend development uses `npm run dev`: Vite on port 5173 proxies `/api` to the API on port 8787.

## 8. Forecasts

8.1. Every NWAC and SNOTEL station gets three independent forecasts. GFS 0.25° (`gfs.tCCz.pgrb2.0p25`) is the same model behind the SpotWx `gfs_pgrb2_0p25` product. ECMWF IFS 0.25° comes from Open-Meteo `ecmwf_ifs025`. ECMWF AIFS 0.25° comes from Open-Meteo `ecmwf_aifs025_single` (the `ecmwf_aifs025` name is accepted and points at that feed, because the shorter name currently returns empty fields). None of the three is a blend of the others. One model failing does not clear the other two.
8.2. Open-Meteo's `gfs025` / `ncep_gfs025` grid is the real 0.25° GFS model, but that ingest does not include temperature, wind, precipitation, or snowfall. `gfs_seamless` blends HRRR and is not used. `gfs_global` mixes in the 0.11° GFS grid. It is not the primary GFS product. It is the last resort after the GRIB endpoints fail, and the forecast response says so. Primary GFS is still read from the GRIB files.
8.3. GFS is sampled at the nearest 0.25° cell. There is no elevation adjustment. Snow is 10:1 from precipitation while GFS categorical snow is on, or while 2 m temperature is at or below freezing if that flag is missing. The primary download is the NOMADS regional filter, with a 12 second timeout per file. When NOMADS returns 429, 5xx, or times out, that run switches to the public AWS Open Data bucket `noaa-gfs-bdp-pds`. If AWS fails the same way, the same object path is read from `storage.googleapis.com/global-forecast-system`. The `.idx` file selects the surface messages and the GRIB records are read with HTTP byte ranges. A complete run is also discovered from those buckets when the NOMADS listing itself fails. If every GRIB endpoint fails, the model falls back to Open-Meteo `gfs_global` and snow is that feed's snowfall field instead of the 10:1 rule.
8.4. The GFS horizon is 16 days (384 hours). The first 48 hours are hourly. After that the series is 3-hourly. IFS uses Open-Meteo's native 3-hour steps for 10 days. AIFS uses native 6-hour steps for 10 days. The plotted forecast bars split a longer step into hours so the chart stays hourly, and the accumulated line still uses the original step.
8.5. `GET /api/forecast?model=` returns the requested model id, its label, its run time, a one-line note of how its snow is computed, and per station the snowfall totals for the next 24 hours, 48 hours, 7 days, and 10 days. `ids=` adds the step series (snowfall, precipitation, temperature, freezing level when the model has it, wind, gust, direction) for up to eight stations. The response also lists the status of all three models. An unknown model id falls back to GFS.
8.6. Totals are elapsed time from now, not local clock hours, so a daylight-saving change does not add or drop an hour. A step that started before now counts only the part still ahead. A step that ends at now counts as already observed.
8.7. The map legend is in inches. The selected total is on the pin tooltip, and the popup lists all four forecast totals. The choice is the `stat` query parameter (`fcst24`, `fcst48`, `fcst7d`, `fcst10d`) and the same `cascade-board-v1` localStorage entry as the other map stats.
8.8. On the plots, forecast values continue the observed new-snow, precipitation, temperature, wind, and wind-direction traces, and only through the future half of the selected range in 4.3. Hours past that edge are not plotted. Forecast segments are dashed, forecast bars are lighter, and a "now" marker splits the past from the forecast. A line under the station name still gives the 24h / 48h / 7d / 10d snow totals for the full run. Freezing level is drawn when the run includes it and the step falls inside the selected future window.
8.9. The new-snow plot also draws cumulative forecast snowfall. The line starts at 0 at now and stops at the right edge of the selected range, on a right-hand axis in inches, so the hourly bars stay on their own scale. When that axis is only the forecast line, it is labeled "Forecast accumulated". When the NWAC precip-snow cumulative is drawn with it, the axis is labeled "Accumulated" and its scale includes both lines. The forecast line uses the same accumulation as the map totals, and the value it passes through at 24 hours, 48 hours, 7 days, and 10 days matches that station's map forecast. The legend and the touch or hover readout include it. The line is on the phone layout and on desktop. It does not continue the observed snow total; it is the forecast accumulation from now.
8.10. A bar above the map and the plots switches GFS, Euro (ECMWF IFS), and AI (ECMWF AIFS). The same choice is in the phone controls sheet, with 44px targets. Switching updates map pin colors and popup totals for the forecast stats, the collapsed plot header's 24-hour snow, the forecast lines on the plots, and the orange accumulated-snow line. The bar names the active model and its run time. GFS shows the cycle time. IFS and AIFS show the first valid step Open-Meteo returned, because that API does not include the cycle hour. A model that is loading or failed says so, and the other models stay selectable.
8.11. GFS runs every 6 hours. Each model is cached on its own, in memory and in `server/cache`. About once an hour a ready model looks for a newer run. An unchanged GFS GRIB run is not downloaded again. A failed refresh keeps the last good run, marks it stale, and keeps a short error (HTML pages are reduced to the HTTP status and host). It retries on a backoff of 1 minute, 2 minutes, 5 minutes, then every 15 minutes until a fetch succeeds. The disk file is written only after a successful ingest, so an error never replaces a good cache. The Render disk is ephemeral, so a new process fetches again. A station-catalog failure is not stored as a forecast-source failure, and one catalog failing does not block the other. Forecast responses are served from memory. Upstream calls on the request path give up within about 20 seconds and return cached or JSON error state instead of holding the connection until a gateway timeout.
8.12. IFS and AIFS snow are the Open-Meteo snowfall field in inches for each native step. The primary host is `api.open-meteo.com`. A 429, 5xx, or timeout tries `previous-runs-api.open-meteo.com` before the model is marked failed. If a host answers in centimetres or Celsius, those values are converted. Gusts are included for IFS. AIFS does not provide gusts or a freezing level in this feed, so those plot series stay empty for that model.

## 9. Phones and tablets

9.1. The page sets `viewport-fit=cover` so layout can use the full screen, and it pads the header, controls, and tab bar with `safe-area-inset` for the notch and the home indicator.
9.2. A window up to 900px wide, and a short landscape phone (height up to 520px and width up to 1100px), uses the phone layout. Wider desktop windows keep the header, map overlay, station table, and side-by-side plots.
9.3. On that phone layout, Map and Plots switch from a bottom tab bar. The forecast model switch sits under the header on both layouts. Station source, the model, the map stat (observed and forecast 24h, 48h, 7d, and 10d), the base map, the time range, the plot metrics, and the station picker also live in a controls sheet. Touch targets there are at least 44px.
9.4. The map fills the space above the tab bar. Its legend is a compact control that opens and closes. Pinch-zoom and pan stay on the map; the page itself does not scroll.
9.5. A station popup stays on screen, and Add to plots is a 44px target. Pins are drawn on a canvas when the phone layout is on, and value labels wait until a closer zoom, so the full catalog stays responsive.
9.6. Plots are one station after another, full width. Charts follow the container size, including a rotation. A touch or pointer on a chart shows the time and values, including forecast accumulated snow when that line is drawn. Forecast segments stay dashed. The accumulated-snow axis stays inside the chart.
9.7. Nothing scrolls the page sideways. The station table scrolls inside its own box.
9.8. A web app manifest and home-screen icon let the board be added to a phone's home screen. It opens standalone.

## 10. Avalanche forecast

10.1. Every plot location can show the Northwest Avalanche Center avalanche forecast. The data comes from the public avalanche.org API that NWAC's site uses: `GET /v2/public/products/map-layer/NWAC` for zone polygons, and `GET /v2/public/products` plus `GET /v2/public/product/{id}` for the forecast product (center `NWAC`).
10.2. A station is matched to a zone by point-in-polygon on those polygons. If the feed has locations but no polygons, the nearest zone is used. A point outside every polygon, including SNOTEL sites in southern or eastern Oregon, gets the note "No NWAC forecast for this location."
10.3. The section sits directly under that location's plots. It shows the zone name, the current danger for below, near, and above treeline, tomorrow's bands when the product includes them, the avalanche problems (name, likelihood, size, and elevation band), the bottom line, the issue time and the expiry time in Pacific time, and a link to the full forecast on nwac.us.
10.4. Danger uses the standard scale: Low green `#55b64f`, Moderate yellow `#f4e500`, Considerable orange `#ff9933`, High red `#e31c23`, Extreme black `#111111`. A missing rating is gray and labeled "No rating". Yellow and orange use dark text.
10.5. The server caches the zones in memory and in `server/cache`, and refreshes about every 45 minutes. A failed refresh keeps the previous zones and marks them stale. Off-season zones and zones with no danger rating are shown as such, not as a missing location.
10.6. The text is NWAC's forecast. The board does not rewrite the danger rating. The full product on nwac.us is the one to read before traveling in avalanche terrain.

## 11. Collapsible plots

11.1. Each location in the plots view is one block: its charts and its avalanche section. The block expands and collapses from a header that shows the location name, the current danger rating, and the next-24-hour forecast snow.
11.2. Expand all and Collapse all sit above the blocks on desktop and on a phone.
11.3. The expanded set is stored with the rest of the app state (`open` in the URL and in `localStorage`). Sharing a link restores which locations are open. The default is every block collapsed, so many locations can be scanned without a long scroll.
11.4. On a phone, the header and the Expand all / Collapse all controls are at least 44px tall. Collapsing a block removes its charts and its avalanche section from the page.
