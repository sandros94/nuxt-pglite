import type { ModuleAppOptions, ModuleServerOptions, ModuleSocketOptions } from './types'

/** The module options with every default applied. */
export interface ResolvedModuleOptions {
  server: ModuleServerOptions
  app: ModuleAppOptions
  socket: boolean | ModuleSocketOptions
  devtools: boolean
  maxTransferBytes?: number
}
