import { readFile } from 'node:fs/promises'
import type { Jiti } from 'jiti'

import type { PGliteServerConfig } from '../core/config'
import { transformConfig } from './targets'

/** Evaluates a server config file, as if it were the file itself, with both overrides left in. */
export async function importServerConfig(file: string, jiti: Jiti): Promise<PGliteServerConfig> {
  const { code } = transformConfig(await readFile(file, 'utf8'), file, 'server')
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- shaped by the transform, which refused anything else
  const module = (await jiti.evalModule(code, {
    filename: file,
    forceTranspile: true,
    // Without it, a top-level `await` in the file is a syntax error.
    async: true,
  })) as {
    default: PGliteServerConfig
  }
  return module.default
}
