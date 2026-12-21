export function filterConnections<T extends { name: string, host: string }>(items: T[], search: string, fields: (item: T) => string[]): T[] {
  const query = search.trim().toLowerCase()
  return query
    ? items.filter(item => [
        item.name,
        item.host,
        ...fields(item),
      ].some(value => value.toLowerCase().includes(query)))
    : items
}
