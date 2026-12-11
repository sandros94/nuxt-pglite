/** The app side's config: the helper its `pglite.config.ts` uses, and the types around it. */
export { definePGliteAppConfig } from '../core/config'
export type {
  PGliteAppAction,
  PGliteAppActionContext,
  PGliteAppConfig,
  PGliteAppInstanceFor,
  PGliteAppMainThreadInstanceFor,
  PGliteAppWorkerInstanceFor,
  ResolvedPGliteAppConfig,
  ResolvedPGliteAppConfigOf,
} from '../core/config'
