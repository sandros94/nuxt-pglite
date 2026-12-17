export const DEPARTURES_SQL = /* sql */ `SELECT destination,
       date_bin('6 minutes', now(), first_train)
         + interval '6 minutes' AS departure
FROM (VALUES
  ('Old Town', timestamptz '2000-01-01 00:00Z'),
  ('Harbour',  timestamptz '2000-01-01 00:02Z'),
  ('Museum',   timestamptz '2000-01-01 00:04Z')
) AS timetable(destination, first_train)
ORDER BY departure;`

export const WATCH_PINS_SQL = /* sql */ `SELECT destination FROM pinned_destinations;`

// A second click can arrive before the live query delivers the first change.
export const TOGGLE_PIN_SQL = /* sql */ `WITH removed AS (
  DELETE FROM pinned_destinations
  WHERE destination = $1 RETURNING destination
)
INSERT INTO pinned_destinations (destination)
SELECT $1::text
WHERE NOT EXISTS (SELECT FROM removed);`
