import { MAX_PHOTO_BYTES, isAllowedPhotoType } from './submissions'

const MAX_SOURCE_BYTES = 20 * 1024 * 1024
const MAX_DIMENSION = 2048
const QUALITY = 0.82

export async function optimizePhoto(photo: File): Promise<File> {
  if (!isAllowedPhotoType(photo.type)) {
    throw new Error('Choose a JPEG, PNG or WebP photo.')
  }
  if (photo.size === 0 || photo.size > MAX_SOURCE_BYTES) {
    throw new Error('Choose a photo between 1 byte and 20 MB.')
  }

  const url = URL.createObjectURL(photo)
  const image = new Image()
  const canvas = document.createElement('canvas')
  try {
    image.src = url
    try {
      await image.decode()
    } catch {
      throw new Error('This photo could not be opened. Choose another photo.')
    }
    const { naturalWidth: width, naturalHeight: height } = image
    if (!width || !height) {
      throw new Error('This photo could not be opened. Choose another photo.')
    }
    const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height))
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Your browser could not prepare this photo.')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)

    const encode = (type: string) =>
      new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, type, QUALITY),
      )
    let compressed = await encode('image/webp')
    if (compressed?.type !== 'image/webp') {
      // Some browsers decode WebP but cannot encode it. Flatten alpha for JPEG.
      context.globalCompositeOperation = 'destination-over'
      context.fillStyle = '#fff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      compressed = await encode('image/jpeg')
    }
    if (
      !compressed ||
      compressed.size === 0 ||
      (compressed.type !== 'image/webp' && compressed.type !== 'image/jpeg')
    ) {
      throw new Error(
        'Your browser could not compress this photo. Try another browser.',
      )
    }
    // Keep an already-small original when re-encoding would increase its size.
    if (
      scale === 1 &&
      photo.size <= compressed.size &&
      photo.size <= MAX_PHOTO_BYTES
    ) {
      return photo
    }
    if (compressed.size > MAX_PHOTO_BYTES) {
      throw new Error(
        'This photo is still too large after compression. Choose a smaller photo.',
      )
    }
    const extension = compressed.type === 'image/webp' ? 'webp' : 'jpg'
    return new File([compressed], `submission.${extension}`, {
      type: compressed.type,
    })
  } finally {
    URL.revokeObjectURL(url)
    image.src = ''
    canvas.width = 0
    canvas.height = 0
  }
}
