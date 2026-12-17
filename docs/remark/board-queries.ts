type MarkdownNode = {
  type: string
  lang?: string
  value?: string
  children?: MarkdownNode[]
}

/** Expand the board’s SQL fences before Nuxt Content highlights them. */
export default function boardQueries(queries: Record<string, string>) {
  return function visit(node: MarkdownNode) {
    if (node.type === 'code' && node.lang === 'sql' && node.value) {
      if (Object.hasOwn(queries, node.value)) node.value = queries[node.value]
    }
    node.children?.forEach(visit)
  }
}
