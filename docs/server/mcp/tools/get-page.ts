import { z } from 'zod'
import { queryCollection } from '@nuxt/content/server'

export default defineMcpTool({
  description:
    'Read a Nuxt PGlite documentation page by path, including its Markdown, examples and URL. Use list-pages first if you don’t know the path.',
  inputSchema: {
    path: z
      .string()
      .describe(
        'The page path from list-pages or provided by the user (e.g., /guide/installation)',
      ),
  },
  cache: '1h',
  handler: async ({ path }) => {
    const event = useEvent()
    const url = getRequestURL(event)
    const siteUrl = import.meta.dev ? `${url.protocol}//${url.hostname}:${url.port}` : url.origin

    try {
      const page = await queryCollection(event, 'docs')
        .where('extension', '=', 'md')
        .where('path', '=', path)
        .select('title', 'path', 'description')
        .first()

      if (!page) {
        return {
          content: [{ type: 'text', text: 'Page not found' }],
          isError: true,
        }
      }

      const content = await $fetch<string>(`/raw${path}.md`, {
        baseURL: siteUrl,
      })

      const result = {
        title: page.title,
        path: page.path,
        description: page.description,
        content,
        url: `${siteUrl}${page.path}`,
      }

      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      }
    } catch {
      return {
        content: [{ type: 'text', text: 'Failed to get page' }],
        isError: true,
      }
    }
  },
})
