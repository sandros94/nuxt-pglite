// The server loads this extension too: each side imports it for itself.
import { vector } from '@electric-sql/pglite-pgvector'

export default definePGliteAppConfig({
  extensions: { vector },
  init: (pg) => pg.exec('SELECT 1 -- nitro3-fixture-app-marker'),
  devtoolsActions: [{ id: 'app-only', label: 'nitro3-fixture-app-action-marker', run: () => {} }],
})
