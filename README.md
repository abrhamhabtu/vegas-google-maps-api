# Vegas Strip — Google map & AV simulation

A Google street/satellite map of Las Vegas with the detailed landmarks, streets and complete vehicle component from `vegas-strip-v2`. Runs as a static site; no build or dependency installation is required.

```sh
npm start
# http://localhost:8080
```

## Explore

- **Places** opens the searchable landmark menu: Bellagio fountains, Paris/Eiffel Tower, Sphere, Luxor, Allegiant Stadium, T-Mobile Arena, Athletics ballpark construction, Hard Rock guitar construction, High Roller, Resorts World, Wynn/Encore, and more.
- **Map layers → Inspect buildings** (directly below **Inspect lane markings**) opens **Landmark Studio**. Orbit 16 models, including the STRAT, and download a metre-scale `.glb` for another project. The Studio is also linked from Places. See the [model notes](docs/center-strip-models.md) for sources and export details.
- **Day / Sunset / Night** smoothly changes building lighting, windows, LEDs, fountain lighting and the map's brightness.
- **Layers** controls buildings, detailed streets/bridges, landmark badges, Google satellite imagery and traffic.
- **Street lanes** returns to the original MGM Road / Bruno Mars Drive intersection in unobstructed 2D.
- The driving card includes **Zoox / Waymo Ojai / Tesla Cybercab / Tesla Robovan** models, four driving profiles, pickup/dropoff bookings, follow camera, manual driving and telemetry. **Pause / Resume / Reset** controls the fleet.
- **Lab** opens the original eight driving scenarios and traffic density control. Autonomous driving uses the source lane graph, signals, stop lines, valets and road-deck elevations.
- **Places → Streets & bridges** includes the Tropicana flyover over Joey Bishop Drive and the Airport Connector at Terminal 3, along with the Flamingo freeway bridge and ARIA tram.
- **Places → Street-level Strip skyline** is a fixed northbound view just south of Harmon for comparing distant roads and buildings without waiting for a ride.

Drag to pan, scroll/pinch to zoom, Shift/right-drag to orbit. Use the camera dock to zoom, turn, tilt or reset north. Keyboard: **T** cycles lighting, **D** toggles 2D/3D, **N** resets north, **P** opens places, **L** opens layers, **B** opens the vehicle Lab, **C** cycles the car camera, **H** hides controls, **Escape** closes panels. In manual driving, use **W/A/S/D** or arrows and **Space** to brake. Map shortcuts yield to manual driving and text fields. Reduced motion stops decorative animation while the vehicle test clock keeps running.

Links can include a view and theme, for example `/#theme=night&view=sphere` or `/#theme=golden&view=bellagio`.

## Bellagio and Paris

Under **Places → Streets & bridges**, choose [Bellagio arrival drive](http://localhost:8080/#theme=night&view=bellagio-drive), [Bellagio & Paris intersection](http://localhost:8080/#theme=night&view=bellagio-paris), [Bellagio turn lanes](http://localhost:8080/#theme=night&view=bellagio-signals), [Paris Drive & the Arc](http://localhost:8080/#theme=golden&view=paris-drive), or [Harmon & the Strip](http://localhost:8080/#theme=day&view=harmon-strip). Press **H** for an unobstructed view.

The two signals share a short stretch of Las Vegas Boulevard. The local plan in `world/bellagio-paris.mjs` uses lane boundaries, movement splines and the simulated phases. The south crossing follows mapped crossing nodes 3783743617 and 3783743618. Curb radii, signal supports, turn-bay taper length, paint, and portal structures are visual estimates. The signal timings are simulated.

The landmark importer overwrites local changes in `landmarks/vendor/map/`. Preserve the integrations in `roads.js`, `lanegraph.js`, `signalplan.js`, `streetscape.js`, `citylights.js` and `names.js` when refreshing the upstream snapshot.

## Next pass — boulevard dividers

Review the Welcome sign through Oakey Boulevard north of the STRAT before extending the valet work. The full corridor alignment and a single control for comparing the model with satellite imagery are still pending. For now, use a top-down view, enable satellite in Layers and toggle detailed streets without moving the camera.

The [Clark County pavement polygons](https://maps.clarkcountynv.gov/arcgis/rest/services/GISMO/Pavement/MapServer/2) (`STREET = 'LAS VEGAS BLVD'`), [concrete lines](https://maps.clarkcountynv.gov/arcgis/rest/services/GISMO/Pavement/MapServer/1) and [City of Las Vegas landscaped medians](https://services1.arcgis.com/F1v0ufATbBQScMtY/arcgis/rest/services/LIVE_Median_poly/FeatureServer/0) (`ON_ = 'S Las Vegas Blvd'`) are potential cross-checks. These records vary in age and coverage. No county or city geometries have been incorporated. Request WGS84 output and convert each GeoJSON coordinate with `toLocal(lat, lng)` in `landmarks/georeference.mjs`.

Compare both inner carriageway boundaries from `boundaryLine(edge, 0)` in `landmarks/vendor/map/lanegraph.js` with the finished median. Check the separate passes in `world/south-strip-pavement.mjs`, `world/strip-corridor-pavement.mjs` and the resort overrides in `landmarks/vendor/map/roads.js`. Keep turn paths clear and run both test commands after geometry changes.

## Shared city geometry

The detailed models and 23,764 building footprints were imported from `abrhamhabtu/vegas-strip-v2`. See [provenance](landmarks/PROVENANCE.md) for the source commit and adaptations. The source checkout is unchanged.

Original building polygons, heights and geographic origin are retained. The custom layer projects source east/up/south metres into MapLibre's Mercator frame, including animated instances. The source renderer's building ownership rules suppress the plain building masses beneath detailed models. Google raster streets, satellite and traffic retain their existing coordinates.

The OpenStreetMap-based snapshot supplies ground polygons, road geometry, lane tags, and bridge levels for the close-up city and simulator. The renderer estimates lane boundaries and deck elevations from those tags. The overview, satellite, traffic and fallback street views use Google imagery. Google's [road-level map details](https://developers.google.com/maps/comms/msa-road-level-details) are available for display, and the [Navigation SDK](https://developers.google.com/maps/documentation/navigation/android-sdk/tbt-feed#lane_guidance) exposes turn directions and recommendations per lane.

The road elevation solver and lane graph provide both the rendered decks and vehicle paths. Bridge supports are placed around lower carriageways, including raised ramps beneath a flyover. Manual vehicles interpolate grade on their current level and can follow connected ramps.

Rail footprints remain geographically fixed. The guideway planner raises connected spans to preserve at least 5.6 metres of clearance above intersecting road surfaces, and places supports outside drivable road envelopes. Road/rail planning is geometric; the simulation is a local testing environment, with the source's simplified vehicle physics.

```sh
npm test
npm run test:drive
# Optional refresh from an existing source checkout (Node >=22.13):
npm run import-landmarks -- /path/to/vegas-strip-v2
```

The driving check runs 69 rides across four vehicle types and four profiles, checking signals, stop lines and pavement containment. The Node regression suite covers projection, camera continuity and depth, road levels and rail clearance.

## Local configuration

Copy `config.example.js` to `config.local.js` for the optional Google API key configuration, or use **Layers → Google map settings**. Local config and `.env` files are ignored by Git. The 3D landmarks are custom models.

Map imagery © Google. Building footprint data © OpenStreetMap contributors (ODbL).
