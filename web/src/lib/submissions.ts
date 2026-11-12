export const SUBMISSION_RADIUS_METERS = 30.48
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024
export const MAX_PHOTOS = 5

export const ALLOWED_PHOTO_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const

export type AllowedPhotoType = (typeof ALLOWED_PHOTO_TYPES)[number]

export function distanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180
  const dLat = radians(lat2 - lat1)
  const dLon = radians(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

export function isAllowedPhotoType(value: string): value is AllowedPhotoType {
  return (ALLOWED_PHOTO_TYPES as readonly string[]).includes(value)
}

export function hasValidPhotoSignature(
  bytes: Uint8Array,
  contentType: AllowedPhotoType,
): boolean {
  if (contentType === 'image/jpeg') {
    return (
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    )
  }
  if (contentType === 'image/png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    )
  }
  return (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  )
}

export function validateCoordinates(latitude: unknown, longitude: unknown) {
  return (
    typeof latitude === 'number' &&
    Number.isFinite(latitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    typeof longitude === 'number' &&
    Number.isFinite(longitude) &&
    longitude >= -180 &&
    longitude <= 180
  )
}

type UploadInput = {
  locationId: number
  tripId: string | null
  latitude: number
  longitude: number
  accuracy: number
  photos: File[]
  routeId: string | null
}

export function validateUpload(value: unknown): UploadInput {
  if (!(value instanceof FormData)) throw new Error('Expected form data.')
  const numberField = (name: string) => {
    const field = value.get(name)
    if (typeof field !== 'string' || !field.trim())
      throw new Error(`Missing ${name}.`)
    return Number(field)
  }
  const tripId = value.get('tripId')
  if (
    tripId !== null &&
    (typeof tripId !== 'string' || !/^[a-f0-9-]{36}$/.test(tripId))
  ) {
    throw new Error('Invalid trip.')
  }
  const locationId = numberField('locationId')
  const latitude = numberField('latitude')
  const longitude = numberField('longitude')
  const accuracy = numberField('accuracy')
  const photos = value.getAll('photo')
  const routeId = value.get('routeId')
  if (
    routeId !== null &&
    (typeof routeId !== 'string' || !routeId || routeId.length > 100)
  ) {
    throw new Error('Invalid route.')
  }
  if (tripId && routeId)
    throw new Error('Choose one mileage source per submission.')
  if (!Number.isSafeInteger(locationId) || locationId <= 0) {
    throw new Error('Invalid location.')
  }
  if (!validateCoordinates(latitude, longitude)) {
    throw new Error('Invalid coordinates.')
  }
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100_000) {
    throw new Error('Invalid location accuracy.')
  }
  if (photos.length === 0 || photos.length > MAX_PHOTOS) {
    throw new Error(`Choose between 1 and ${MAX_PHOTOS} photos.`)
  }
  for (const photo of photos) {
    if (
      !(photo instanceof File) ||
      photo.size === 0 ||
      photo.size > MAX_PHOTO_BYTES
    ) {
      throw new Error('Photo must be between 1 byte and 10 MiB.')
    }
    if (!isAllowedPhotoType(photo.type))
      throw new Error('Unsupported photo type.')
  }
  return {
    locationId,
    tripId,
    latitude,
    longitude,
    accuracy,
    photos: photos as File[],
    routeId,
  }
}
