# INDICON 2026 campus map

Phone-first 3D map with walking directions to every INDICON hall. It is a static site: upload the contents of `dist/` to any **HTTPS** host. Phones only share their location over HTTPS.

| Command | What it does |
| --- | --- |
| `npm run dev` | Run locally |
| `npm run sync` | Copy the latest sessions from the official programme page into `data/programme.json` |
| `npm run sync:apply -- --live` | List what that changes on the live map; add `--write` to save it. Events edited in the dashboard are left alone |
| `npm run build` | Build `dist/` |
| `npm run check` | Phone-size walkthrough of the build: every hall, GPS, offline |
| `npm run bake` | Rebuild the navmesh from `tools/walkable.json` |

## Hosting

Live at https://indicon-map.vercel.app (Vercel project `indicon-map`, team `ganesha9`). Pushing to GitHub does not update the site. To publish a change:

1. `npm run sync` if the programme changed
2. `npx vercel deploy --prod`
3. `npm run check` with the environment variable `SITE=https://indicon-map.vercel.app` to test the live copy

## Links for QR codes and the programme page

`?to=apple&from=main-gate` opens a route directly.

- Halls: `vrr alpha beta apple tesla delta ssr mainauditorium d2101 d2102 d2103 newton`
- Places (also valid for `from`): the `id` values in `data/places.json`
- `?now=2026-12-18T10:00` rehearses a given moment

## To confirm on site

- **Newton hall** is placed in the Digital Library, as the organisers confirmed. The official programme page still says G Block.
- **Lift and stairs**: the blue line inside a building goes to `shaft` in `data/places.json`, unless it was moved in the dashboard under Locations. The original positions are estimates, not surveyed.
- **D2101 to D2103** are shown on the 1st floor, as in the official programme.
- **Stadium Gate 3**: the route ends at the large west portico. If Gate 3 is another door, move the stadium's entrance in the dashboard under Locations. Doors in the model: west (19.5, -31.0), north (22.1, -24.5) and (29.3, -22.7), east (33.4, -27.7), south (24.8, -35.6) and (32.0, -33.9).
- **D Block**: the model has no path to its door, so a short link was added from the library forecourt.

Run `npm run bake` after changing a door. It fails if a place cannot be reached from the main gate.

## How it works

The hologram is cut out of the campus model by the `boxes` of a place. `levels` holds the height of each floor, ground first and the roof last, so a hall on the "3rd floor" lights `levels[3]`. `view` is the direction the camera looks from.

Live guidance keeps the arrow on the route and ignores small GPS errors. Two fixes in a row more than 22 to 45 m away (depending on GPS accuracy) give a new route. GPS cannot tell which floor someone is on, so the floor view opens within 20 m of the door.

The `.blend` roads are the walkable surface and the buildings are obstacles (`tools/extract_walkable.py`). The road along the cricket ground, from the SIGMA road to the junction below the SIT roundabout, was taken out of `campus.glb` and `tools/walkable.json` afterwards at the organisers' request; a fresh export from the `.blend` would bring it back. Recast bakes them into `navmesh.bin`, and Detour finds the path on the phone. GPS is matched to the model using 12 OpenStreetMap landmarks (`tools/fit_geo.py`); the median error is about 10 m, on top of the phone's own.

## Dashboard

`/admin` is where organisers change events, venues and users. Saved changes reach visitors within a few minutes; no redeploy is needed.

- **Data**: two private JSON files in Vercel Blob (`content.json`, `users.json`). Before the first save the map uses `data/programme.json`.
- **Roles**: editors change events and venues; admins also manage users. New users get a one-time password and choose their own when they first sign in.
- **3D picker**: `src/admin/picker.js`. Tap a building, then tap the floor or drag the arrows.
- **Locations**: `src/admin/locations.js`. Pins, entrances and lifts of all places, and all venues, moved with the arrows. `data/places.json` stays the original; moved points are kept under `places` in `content.json` and laid over it by `placesWith` in `src/content.js`. The building a pin stands in gives the place its outline, floors and entrance. Locations can also be added and removed there; removed original places can be put back.
- **Lost admin password**: `vercel env pull .env.local`, then `npm run admin -- <user name> "<full name>" --live`. The login is written to `.admin-login.txt`, which git ignores.
- **Locally**: `npm run admin -- me "My Name"`, then `npm run dev` and open `/admin`. Local data stays in `.data/`.
- **Checks**: `npm run check:api`, `npm run check:store` (saves to the hosted storage in a throwaway folder; needs `.env.local`), and after a build `npm run check:admin` and `npm run check`.
