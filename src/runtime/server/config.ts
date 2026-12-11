/** The server side's config: the helper its `pglite.config.ts` uses, and the types around it. */
export { definePGliteServerConfig } from '../core/config'
export type {
  PGliteInstanceFor,
  PGliteServerAction,
  PGliteServerActionContext,
  PGliteServerConfig,
  ResolvedPGliteServerConfig,
  ResolvedPGliteServerConfigOf,
} from '../core/config'
