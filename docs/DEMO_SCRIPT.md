# Fathom demo script

## Before the demo

1. Start the API and web app with `pnpm dev` while public source pages are reachable.
2. Open `/api/health`, then request `/api/worlds` once. This initializes seeds by fetching and verifying their real pages. Check the API log for skipped sources and the returned count. Do not replace a skipped seed with a fixture.
3. Open `/gallery`, confirm the expected worlds and citations load, and open one walk URL in a fresh private window to check cold loading.
4. Test keyboard movement, touch controls at a phone viewport, skip labeling, guided rail, source disclosure, and the text transcript.

## Walkthrough

1. Start on the home page. Point out the fixed **1.4 m/s** walking speed and the source-first creation flow.
2. Create an urban-population share from the World Bank indicator page using the seeded 56% / 2018 claim. Show the fetched source quote and the explicit population denominator. Build the crowd world.
3. Walk using WASD or the guided rail. Keep the persistent scale badge in view and show the marked figures use a distinct shape as well as colour.
4. Skip early once and show that the result says the walk was not completed while retaining the full sourced quantity.
5. Open the transcript and end card. Show the source, scope, encoder choice, milestones, and any assumptions.
6. Copy the share link and open it in a private window. The server-rendered preview contains the social metadata before redirecting to the world.
7. Return to the gallery, select two count worlds with **Compare worlds**, and walk the two lanes. Point out the shared scale statement and computed ratio.

## If the network is unavailable

Already stored worlds remain available. The gallery reports only worlds that were previously verified and persisted. A first run may have fewer than ten seeds when upstream sources are unavailable; state the actual count rather than implying all ten seeded successfully.
