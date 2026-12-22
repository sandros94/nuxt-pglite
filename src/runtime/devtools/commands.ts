import type { Backup, Engine, ExportOptions } from '../core/backup'
import { errorMessage } from '../core/actions'
import type { BranchAction, BranchProvider, Database, SelectionResult } from './selection'

export type Command =
  | BranchAction
  | { type: 'backup'; format: Backup['format'] }
  | { type: 'restore'; name: string; backup: Backup }
  | { type: 'replace'; id: string; backup: Backup }

export type Download = { file: Blob }
export type DatabaseResult = SelectionResult | Download | { error: string }
export type LoadDump = () => Promise<Extract<ExportOptions, { format: 'sql' }>['pgDump']>
export type DatabaseHandler = (command: Command) => Promise<DatabaseResult>

/** No path or engine option comes from the dock. Browser files stay local. */
export function databaseHandler(
  provider: BranchProvider<Database>,
  engine: () => Promise<Engine>,
  loadDump?: LoadDump,
): DatabaseHandler {
  return async (command) => {
    try {
      switch (command.type) {
        case 'backup': {
          if (command.format === 'snapshot') return await provider.backup({ format: 'snapshot' })
          if (!loadDump) throw new Error('Install matching PGlite tools to export SQL.')
          return await provider.backup({
            format: 'sql',
            ...(await engine()),
            pgDump: await loadDump(),
          })
        }
        case 'restore':
          await provider.restore(command.name, command.backup, await engine())
          break
        case 'replace':
          return await provider.replace(command.id, command.backup, await engine())
        default:
          return await provider.manage(command)
      }
      return await provider.manage({ type: 'list' })
    } catch (error) {
      return { error: errorMessage(error) }
    }
  }
}
