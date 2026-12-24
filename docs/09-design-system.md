# 9. Design System

## Idea
The product is about walking a route between two points, so the interface borrows from **campus wayfinding and paper waybills**: strong directional lines, big floor numerals, ticket stubs. The palette comes from the street outside the gate — CNG green and marigold.

## Colour
| Token | Light | Dark | Use |
|---|---|---|---|
| `ground` | #F1F4EE | #0A1310 | page |
| `surface` | #FFFFFF | #111D18 | cards, tables |
| `ink` | #10231C | #EAF2EC | text |
| `muted` | #55675F | #97AAA0 | secondary text |
| `line` | #D9E1D8 | #21322A | rules |
| `primary` | #08624A | #4FCB9B | actions, route line |
| `marigold` | #FFB81C | #FFC23D | money, hero field |
| `signal` | #D6381F | #FF7A5F | destructive, urgent |

Marigold always means money or the hero field; green always means *go* or *the route*. Status is never colour alone: a label or icon always accompanies it.

## Type
- **Anek Bangla** (variable width and weight) for display and figures. It is drawn for Bangla and Latin together, so ৳ sits correctly beside numerals.
- **Hanken Grotesk** for interface text, with tabular figures in tables.

## Signature
1. **The waybill** — a job is a ticket: route on the left, perforation, reward on the stub.
2. **The route line** — filled dot = pickup, square = drop-off, everywhere: cards, tracking, map, 3D hero.
3. **The campus** — the same OpenStreetMap geometry drives the walking graph, the 2D map and the 3D scene.

## Motion
Motion explains movement: the hero parcel follows a real walking path, the tracker line draws forward, new jobs slide into the list. Everything honours `prefers-reduced-motion`; the 3D scene is lazy-loaded, pauses off-screen, and falls back to the static map.

## Role shells
Customer: calm, single task, bottom bar on phones. Partner: dense and glanceable, availability switch always visible. Admin: sidebar workspace built around queues that need a decision.
