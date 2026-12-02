import { vector } from '@electric-sql/pglite-pgvector'

import { definePGliteClientConfig } from '../../../../src/runtime/client/config'

export default definePGliteClientConfig({
  extensions: { vector },
})
