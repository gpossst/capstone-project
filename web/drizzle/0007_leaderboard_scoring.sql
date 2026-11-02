-- Existing acceptances earn points once per user/location, in their review week.
INSERT INTO point_awards (user_id, location_id, points, earned_at, week_start)
SELECT s.user_id, s.location_id,
  COALESCE((SELECT SUM(tl.points) FROM trip_locations tl JOIN trips t ON t.id = tl.trip_id
    WHERE t.user_id = s.user_id AND tl.location_id = s.location_id AND EXISTS (
      SELECT 1 FROM submissions accepted WHERE accepted.trip_id = tl.trip_id
        AND accepted.location_id = tl.location_id AND accepted.user_id = s.user_id
        AND accepted.status = 'accepted')), 10), MIN(updated_at),
  MIN(updated_at) - ((MIN(updated_at) + 259200000) % 604800000)
FROM submissions s WHERE status = 'accepted'
GROUP BY user_id, location_id;
--> statement-breakpoint
-- Award in the same transaction as review; retries and duplicate photos cannot double-score.
CREATE TRIGGER award_accepted_submission AFTER UPDATE OF status ON submissions
WHEN NEW.status = 'accepted' AND OLD.status != 'accepted'
BEGIN
  INSERT INTO point_awards (user_id, location_id, points, earned_at, week_start)
  VALUES (NEW.user_id, NEW.location_id, 10, unixepoch() * 1000,
    unixepoch() * 1000 - ((unixepoch() * 1000 + 259200000) % 604800000))
  ON CONFLICT(user_id, location_id) DO NOTHING;
END;
