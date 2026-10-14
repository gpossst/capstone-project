import assert from 'node:assert/strict'
import { test } from 'node:test'
import { optimizePhoto } from '../src/lib/optimize-photo.ts'

function browser(
  t,
  {
    width = 4000,
    height = 3000,
    decodeFails = false,
    encodes = [new Blob([new Uint8Array(100)], { type: 'image/webp' })],
  } = {},
) {
  const calls = []
  const context = {
    drawImage: (_, ...args) => calls.push(['draw', ...args]),
    fillRect: (...args) => calls.push(['fill', ...args]),
  }
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => context,
    toBlob: (callback, type, quality) => {
      calls.push(['encode', type, quality])
      callback(encodes.shift() ?? null)
    },
  }
  class Image {
    naturalWidth = width
    naturalHeight = height
    async decode() {
      if (decodeFails) throw new Error('Corrupt')
    }
  }
  t.mock.method(URL, 'createObjectURL', () => 'blob:test')
  const revoke = t.mock.method(URL, 'revokeObjectURL', () => {})
  for (const [name, value] of Object.entries({
    Image,
    document: { createElement: () => canvas },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value,
    })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous)
      else delete globalThis[name]
    })
  }
  return { calls, canvas, revoke }
}
const source = (size = 1000) =>
  new File([new Uint8Array(size)], 'photo.jpg', { type: 'image/jpeg' })

test('photo optimization resizes, encodes WebP and releases browser resources', async (t) => {
  const { calls, canvas, revoke } = browser(t)
  const photo = await optimizePhoto(source())
  assert.equal(photo.type, 'image/webp')
  assert.equal(photo.name, 'submission.webp')
  assert.equal(photo.size, 100)
  assert.deepEqual(calls, [
    ['draw', 0, 0, 2048, 1536],
    ['encode', 'image/webp', 0.82],
  ])
  assert.equal(canvas.width, 0)
  assert.equal(canvas.height, 0)
  assert.equal(revoke.mock.callCount(), 1)
})

test('portrait resizing preserves aspect ratio', async (t) => {
  const { calls } = browser(t, { width: 3000, height: 4000 })
  await optimizePhoto(source())
  assert.deepEqual(calls[0], ['draw', 0, 0, 1536, 2048])
})

test('small photos are never upscaled and keep the original if compression is larger', async (t) => {
  const { calls } = browser(t, { width: 100, height: 50 })
  const original = source(50)
  assert.equal(await optimizePhoto(original), original)
  assert.deepEqual(calls[0], ['draw', 0, 0, 100, 50])
})

test('unsupported WebP encoding falls back to JPEG and flattens transparency', async (t) => {
  const { calls } = browser(t, {
    encodes: [
      new Blob(['png'], { type: 'image/png' }),
      new Blob(['jpeg'], { type: 'image/jpeg' }),
    ],
  })
  const photo = await optimizePhoto(source())
  assert.equal(photo.type, 'image/jpeg')
  assert.equal(photo.name, 'submission.jpg')
  assert.deepEqual(calls.slice(1), [
    ['encode', 'image/webp', 0.82],
    ['fill', 0, 0, 2048, 1536],
    ['encode', 'image/jpeg', 0.82],
  ])
})

test('decode failures release resources and show a recoverable error', async (t) => {
  const { revoke, canvas } = browser(t, { decodeFails: true })
  await assert.rejects(optimizePhoto(source()), /could not be opened/)
  assert.equal(revoke.mock.callCount(), 1)
  assert.equal(canvas.width, 0)
})

test('invalid, empty and oversized sources fail before allocating browser resources', async () => {
  await assert.rejects(
    optimizePhoto(new File(['x'], 'photo.svg', { type: 'image/svg+xml' })),
    /JPEG, PNG or WebP/,
  )
  await assert.rejects(optimizePhoto(source(0)), /20 MB/)
  await assert.rejects(optimizePhoto(source(20 * 1024 * 1024 + 1)), /20 MB/)
})

test('an original above the upload limit can be compressed into a valid upload', async (t) => {
  browser(t)
  const photo = await optimizePhoto(source(11 * 1024 * 1024))
  assert.equal(photo.size, 100)
})

test('failed encoding is rejected', async (t) => {
  browser(t, { encodes: [null, null] })
  await assert.rejects(optimizePhoto(source()), /could not compress/)
})

test('compressed output above the server limit is rejected', async (t) => {
  browser(t, {
    encodes: [
      new Blob([new Uint8Array(10 * 1024 * 1024 + 1)], { type: 'image/webp' }),
    ],
  })
  await assert.rejects(optimizePhoto(source()), /still too large/)
})

test('unexpected fallback encoding is rejected rather than mislabeled', async (t) => {
  browser(t, {
    encodes: [
      new Blob(['png'], { type: 'image/png' }),
      new Blob(['png'], { type: 'image/png' }),
    ],
  })
  await assert.rejects(optimizePhoto(source()), /could not compress/)
})
