// @unocss-include
export const groups = [
  {
    name: 'tables',
    type: 'TABLE',
    icon: 'i-lucide-table-properties',
    color: 'text-green-600',
    leaf: 'i-lucide-table text-green-500',
  },
  {
    name: 'views',
    type: 'VIEW',
    icon: 'i-lucide-eye',
    color: 'text-purple-600',
    leaf: 'i-lucide-eye text-purple-500',
  },
  {
    name: 'procedures',
    type: 'PROCEDURE',
    icon: 'i-lucide-terminal',
    color: 'text-blue-600',
    leaf: 'i-lucide-terminal text-blue-500',
  },
  {
    name: 'functions',
    type: 'FUNCTION',
    icon: 'i-lucide-function-square',
    color: 'text-amber-600',
    leaf: 'i-lucide-function-square text-amber-500',
  },
] as const

export type Group = (typeof groups)[number]
export type TreeItem = { name: string, object_type?: string }
