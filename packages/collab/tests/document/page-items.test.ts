import { expect, test } from 'bun:test'

import { readPageItems, writePageItems } from '#collab/document/page-items'
import * as Y from 'yjs'

test('renaming a folder keeps the resolved order when pending pages tie with visible siblings', () => {
  const doc = new Y.Doc()
  try {
    const records = doc.getMap<Y.Map<unknown>>('pageItems')
    const folder = { id: 'folder:work', parentId: null, name: 'Work' }
    const pages = ['A', 'B', 'C', 'D'].map((id) => ({ id, parentId: folder.id }))
    writePageItems(records, [folder, ...pages.toReversed()])
    // Concurrent inserts share an index. The room resolves ties by ID, not arrival order.
    for (const page of pages) records.get(page.id)?.set('index', 0)
    expect(readPageItems(records)).toEqual([folder, ...pages])

    const renamed = { ...folder, name: 'Drafts' }
    writePageItems(records, [renamed, pages[0], pages[3]])
    expect(readPageItems(records)).toEqual([renamed, ...pages])
  } finally {
    doc.destroy()
  }
})
