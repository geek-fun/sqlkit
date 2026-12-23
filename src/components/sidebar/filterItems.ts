export function filterItems<T>(items: T[], search: string | undefined, name: (item: T) => string) {
  const query = search?.trim().toLowerCase()
  return query
    ? items.filter(item => name(item).toLowerCase().includes(query))
    : items
}
