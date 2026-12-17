import { ROLL_SQL } from '#shared/utils/dice'

const getRoll = defineCachedFunction(
  async () => {
    const rows = await useDB().execute(ROLL_SQL, 'objects')
    const roll = Number(rows[0]?.roll)
    if (!Number.isInteger(roll) || roll < 1 || roll > 6) {
      throw createError({ statusCode: 502, statusMessage: 'Invalid die roll' })
    }

    return roll
  },
  { name: 'serverRoll', maxAge: 60, swr: false },
)

export default defineEventHandler(async (event) => {
  // Netlify includes the query string in its cache key. Only cache the canonical URL.
  if (event.path.includes('?')) {
    setResponseStatus(event, 400)
    return { error: 'This endpoint takes no parameters.' }
  }

  const roll = await getRoll()
  setResponseHeader(event, 'Netlify-CDN-Cache-Control', 'public, durable, max-age=60')
  return { roll }
})
