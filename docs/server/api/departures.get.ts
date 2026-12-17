import { z } from 'zod'

import { DEPARTURES_SQL } from '#shared/departures'

const timetable = z
  .array(z.object({ destination: z.string(), departure: z.coerce.date() }))
  .length(3)

const getDepartures = defineCachedFunction(
  async () => {
    const rows = await useDB().execute(DEPARTURES_SQL, 'objects')

    return timetable.parse(rows).map(({ destination, departure }) => ({
      destination,
      departsAt: departure.getTime(),
    }))
  },
  {
    name: 'departures',
    maxAge: 120,
    swr: false,
    validate: ({ value }) => (value?.[0]?.departsAt ?? 0) > Date.now(),
  },
)

export default defineEventHandler(async (event) => {
  // Netlify includes the query string in its cache key. Only serve the canonical URL.
  if (event.path.includes('?')) {
    setResponseStatus(event, 400)
    return []
  }

  const departures = await getDepartures()
  const next = departures[0]?.departsAt ?? 0
  const seconds = Math.max(0, Math.floor((next - Date.now()) / 1000))
  setResponseHeader(event, 'Netlify-CDN-Cache-Control', `public, durable, max-age=${seconds}`)
  return departures
})
