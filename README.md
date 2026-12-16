# SoCal Slush Puppie Map

A fan-made, crowdsourced map of Slush Puppie machines in LA County and Orange County.

Live site: https://dodgerseric.github.io/slush-puppie-map/

## How to add a spot
1. Open `spots.csv` (Excel or VS Code).
2. Add a row. Status is one of: `Confirmed`, `Online lead`, `Gone`.
3. `lat` and `lng` are the map position. In Google Maps, right-click the spot and click the numbers at the top to copy them.
4. Set `approximate` to `yes` if you don't know the exact spot yet, otherwise `no`.
5. Put a link to where you found it in `source` (optional).
6. Save and commit. The site updates within a minute or two.

## Visitor submissions and "Still here?" votes
Visitors can send in spots and confirm them. That part uses a free Supabase database.
Setup steps: [SETUP-SUPABASE.md](SETUP-SUPABASE.md). Until `config.js` is filled in,
the site is map-only.

Colors: green = Confirmed (Mike saw it), blue = Crowd verified (3+ visitors said it's there),
orange = Online lead, grey = Gone / Reported gone.
