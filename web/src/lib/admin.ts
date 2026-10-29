function text(value: unknown, label: string, max: number, required = false) {
  if (
    typeof value !== 'string' ||
    value.trim().length > max ||
    (required && !value.trim())
  )
    throw new Error(
      `${label} must be ${required ? 'between 1 and' : 'at most'} ${max} characters.`,
    )
  return value.trim()
}

export function validateReview(value: unknown): {
  id: string
  status: 'accepted' | 'rejected'
  reviewNote: string
} {
  if (!value || typeof value !== 'object') throw new Error('Invalid review.')
  const data = value as Record<string, unknown>
  if (data.status !== 'accepted' && data.status !== 'rejected')
    throw new Error('Choose accept or reject.')
  return {
    id: text(data.id, 'Submission ID', 200, true),
    status: data.status,
    reviewNote: text(data.reviewNote, 'Review note', 2000),
  }
}
