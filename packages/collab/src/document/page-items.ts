import * as v from 'valibot'

import type { OPEN_PENCIL_PLUGIN_DATA } from '@open-pencil/scene-graph/plugin-data'
import { compareCodeUnits } from '@open-pencil/std/strings'

import { writeChanges, type YRecords } from '../records'

type PageItems = NonNullable<ReturnType<typeof OPEN_PENCIL_PLUGIN_DATA.pageFolders.decode>>
const itemSchema = v.object({
  parentId: v.nullable(v.string()),
  name: v.optional(v.string()),
  index: v.pipe(v.number(), v.safeInteger(), v.minValue(0))
})
type Item = v.InferOutput<typeof itemSchema>

function recordsOf(records: YRecords) {
  const items = new Map<string, Item>()
  for (const [id, record] of records) {
    const result = v.safeParse(itemSchema, record.toJSON())
    if (result.success) items.set(id, result.output)
  }
  return items
}

/** Compare against actual room indices: concurrent inserts can share an index in the room. */
export function writePageItems(records: YRecords, outline: PageItems, deletedPage?: string) {
  const previous = recordsOf(records)
  const items = new Map<string, Item>()
  // An outline edit omits canvases still in transit. Keep their room records and
  // reserve their sibling positions until the canvases arrive or are deleted.
  const known = new Set(outline.map((item) => item.id))
  const reserved = new Map<string | null, Set<number>>()
  const pending = [...previous].some(
    ([id, item]) => item.name === undefined && id !== deletedPage && !known.has(id)
  )
  if (pending) {
    // Reserve the positions peers see, not raw indices that can tie or have gaps.
    const positions = new Map<string | null, number>()
    for (const { id, parentId, name } of resolvedOutline(previous)) {
      if (id === deletedPage) continue
      const index = positions.get(parentId) ?? 0
      positions.set(parentId, index + 1)
      if (name !== undefined || known.has(id)) continue
      const slots = reserved.get(parentId) ?? new Set<number>()
      slots.add(index)
      reserved.set(parentId, slots)
      items.set(id, { parentId, index })
    }
  }
  const counts = new Map<string | null, number>()
  for (const { id, parentId, name } of outline) {
    let index = counts.get(parentId) ?? 0
    const slots = reserved.get(parentId)
    while (slots?.has(index)) index++
    counts.set(parentId, index + 1)
    items.set(id, { parentId, name, index })
  }
  writeChanges(records, items, previous)
  return reserved.size > 0
}

/** Rebuild file preorder without depending on the order in which updates reached this peer. */
export function readPageItems(records: YRecords): PageItems {
  return resolvedOutline(recordsOf(records))
}

function resolvedOutline(items: Map<string, Item>): PageItems {
  // Push siblings in reverse order so the first one is popped first.
  const ordered = [...items].sort(
    ([a, left], [b, right]) => right.index - left.index || compareCodeUnits(b, a)
  )
  const resolved = new Set<string>()
  const detached = new Set<string>()
  // Concurrent moves can form a cycle. Walk from stable ids and detach the closing edge;
  // a child whose parent was deleted concurrently likewise becomes a root item.
  for (const [id] of ordered) {
    const path = new Set<string>()
    let current = id
    while (!resolved.has(current)) {
      const item = items.get(current)
      if (!item || item.parentId === null) break
      path.add(current)
      if (path.has(item.parentId) || items.get(item.parentId)?.name === undefined) {
        detached.add(current)
        break
      }
      current = item.parentId
    }
    for (const visited of path) resolved.add(visited)
  }

  const children = new Map<string | null, PageItems>()
  for (const [id, { parentId: parent, name }] of ordered) {
    const parentId = detached.has(id) ? null : parent
    const siblings = children.get(parentId) ?? []
    siblings.push(name === undefined ? { id, parentId } : { id, parentId, name })
    children.set(parentId, siblings)
  }
  const outline: PageItems = []
  const stack = children.get(null) ?? []
  for (let item = stack.pop(); item; item = stack.pop()) {
    outline.push(item)
    for (const child of children.get(item.id) ?? []) stack.push(child)
  }
  return outline
}
