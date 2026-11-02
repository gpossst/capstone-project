import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateReview } from '../src/lib/admin.ts'

test('reviews allow only accept/reject and bounded notes', () => {
  assert.deepEqual(
    validateReview({
      id: 'test',
      status: 'accepted',
      reviewNote: ' Good photo ',
    }),
    { id: 'test', status: 'accepted', reviewNote: 'Good photo' },
  )
  assert.equal(
    validateReview({ id: 'test', status: 'rejected', reviewNote: '' })
      .reviewNote,
    '',
  )
  for (const invalid of [
    null,
    {},
    { id: '', status: 'accepted', reviewNote: '' },
    { id: 'test', status: 'pending', reviewNote: '' },
    { id: 'test', status: 'rejected', reviewNote: 'a'.repeat(2001) },
  ])
    assert.throws(() => validateReview(invalid))
})
