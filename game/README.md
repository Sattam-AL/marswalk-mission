# Marswalk Mission — 3D EVA simulator (ASTRO-HEROES)

▶ **Play:** https://sattam-al.github.io/marswalk-mission/game/

A first-person 3D astronaut walk in Gale Crater on the project's terrain model (MRO CTX DTM), in Arabic and English, on desktop and mobile.

## What you do
1. **Plan** on a layered map: imagery, elevation, slope, roughness, no-go ground and hazards reported by earlier crews. Pick up to 4 science stops and a route profile (safest, balanced, fastest). The A* engine shows distance, climb, maximum slope, EVA time, oxygen and power, plus an elevation profile coloured by slope.
2. **Walk** the route in 3D. Auto-walk and a time warp are there for the long legs.
3. **Adapt.** A boulder field and a soft-sand patch don't show up in orbital data. Use the LIDAR scan (H) to detect them; the route is re-planned on site. Earth is 12 radio-minutes away, so its messages arrive late. A dust storm cuts visibility and adds load on the suit's filters.
4. **Come home.** Finish the science tasks (hold F) and get back to the habitat before your oxygen runs out. The debrief compares the planned route with the one you walked. Every hazard you found goes into the learning map for the next crew.

## Controls
W A S D / arrows: move · Q E / ← → / drag: turn · Shift: run · F: science task (hold) / end the EVA at the habitat · H: LIDAR scan · R: auto-walk · T: time warp · V: AR slope overlay · M: tactical map · P / Esc: pause. On touch screens: joystick on the left, drag on the right to look, plus on-screen buttons.

## Files
| File | Contents |
|---|---|
| `index.html`, `css/style.css` | Screens, HUD and layout |
| `js/terrain.js` | Heightmap decoding, data cleaning, slope/roughness layers, exact mesh heights, A* route planner, walking model |
| `js/world.js` | Three.js scene: terrain shader (detail, AR overlay, LIDAR ring), sky, Mount Sharp and crater rim on the horizon, rocks, boulder field, habitat, beacons, dust |
| `js/map.js` | Layered 2D map used by the planner, minimap, tactical map and debrief; elevation profile |
| `js/game.js` | Game flow, input, HUD, hazards, re-routing, storm, Earth comms, scoring |
| `js/audio.js` | Procedural wind, footsteps, breathing and alerts (Web Audio) |
| `js/i18n.js` | Arabic and English text |
| `js/assets.js`, `js/data.js` | Embedded heightmap, texture and logo; habitat, route, stops and boulder field from `data/route_outputs` |
| `js/three.min.js` | Three.js r149 (MIT) |

It runs from any static host, or by opening `index.html` directly. No build step is needed.

## Model notes
- Walking: Tobler's hiking function scaled to 2.5 km/h on flat ground; 10 h of oxygen and 11 h of power. Slopes over 15° are no-go. These figures are illustrative, not NASA EVA limits.
- Mount Sharp and the Gale crater rim on the horizon are approximate shapes, there for context. Small rocks, the boulder field and the soft sand are generated.
- AI tools (Claude by Anthropic) assisted in writing the code. Terrain data comes from NASA/USGS sources.
