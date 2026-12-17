import { queryCollection } from '@nuxt/content/server'

export default defineMcpTool({
  description:
    'List Nuxt PGlite guides, recipes, deployment instructions and API references. Each entry has a title, description, path and URL. Pass the path to get-page for the full Markdown.',
  cache: '1h',
  handler: async () => {
    const event = useEvent()
    const url = getRequestURL(event)
    const siteUrl = import.meta.dev ? `${url.protocol}//${url.hostname}:${url.port}` : url.origin

    try {
      const pages = await queryCollection(event, 'docs')
        .where('extension', '=', 'md')
        .select('title', 'path', 'description')
        .all()

      const result = pages.map((page) => ({
        title: page.title,
        path: page.path,
        description: page.description,
        url: `${siteUrl}${page.path}`,
      }))

      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      }
    } catch {
      return {
        content: [{ type: 'text', text: 'Failed to list pages' }],
        isError: true,
      }
    }
  },
})
