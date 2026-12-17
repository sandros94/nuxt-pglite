/** `/api/visits` on success. Failures are HTTP errors carrying a `DatabaseError`. */
export interface VisitsResponse {
  total: number
  latest: { id: number; createdAt: string }[]
}
