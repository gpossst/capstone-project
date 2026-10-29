export const submissionNotificationsSql = `
  SELECT s.id, l.name AS locationName, s.status, s.review_note AS reviewNote,
    s.updated_at AS reviewedAt
  FROM submissions s
  JOIN locations l ON l.id = s.location_id
  WHERE s.user_id = ? AND s.status IN ('accepted', 'rejected')
  ORDER BY s.updated_at DESC, s.id DESC
`

export type SubmissionNotification = {
  id: string
  locationName: string
  status: 'accepted' | 'rejected'
  reviewNote: string | null
  reviewedAt: number
}
