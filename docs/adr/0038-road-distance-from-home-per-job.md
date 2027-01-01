# ADR-0038: Work out the kilometres home from two villages by road, with the home kept on each job, instead of typed kilometres only or a straight line

Status: Accepted (owner, 1 January 2027)
Date: 2027-01-01

## Context

`kmHome` is typed by hand, though the job's village is already known. The owner asked for the distance to come from the home and the farm (12 November 2026, 1 January 2027), by road, and noted that the home changes over time and can differ for one job.

Weighed and discarded:
- A straight line times a factor: offline, but useless in the Pyrenees. Measured on eight pairs in Huesca, the road is 1.2 to 3.7 times the line (Benasque to Bielsa: 25 km straight, 94 km by road).
- One home in Ajustes: changing it would rewrite the kilometres of past jobs.
- Google's routes: a paid key, and its terms tie results to its map.
- Exact addresses: they would say where the shepherd lives and where the farm is; a village is enough, and the figure can be corrected.

## Decision

- Each job keeps its own home village in `mine`, never in `terms`, so never shared. A new job starts with the home of the latest job that has one; changing it on a job changes only that job.
- The distance is asked of FOSSGIS's OSRM server (routing.openstreetmap.de, OpenStreetMap data) with the two villages' coordinates and nothing else, once per pair of villages, only after the home is picked. The form says so beside the field, with the attribution its terms require.
- The result fills `kmHome`, which stays editable. A figure typed by hand is never overwritten; «Calcular» puts the figure by road back, from the browser's memory where the pair was already asked. Without network, or if the server fails, it is typed as before.
- Coordinates come from GeoNames in a file of their own, fetched only when a distance is needed.

## Consequences

- The model does not change: it still reads `kmHome`.
- A third party sees two village coordinates and the browser's address. The server has no guarantee of service; one module holds its address, so it can be replaced.
- The distance is from village to village; a farm far from its village needs correcting by hand.
