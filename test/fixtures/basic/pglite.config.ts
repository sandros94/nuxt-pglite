/**
 * The app's config: without an `app/` directory, the app directory is the
 * root. Not built while `pglite.app` is disabled: neither bundle may hold it.
 */
export default definePGliteAppConfig({
  devtoolsActions: [{ id: 'app-only', label: 'basic-fixture-app-marker', run: () => {} }],
})
