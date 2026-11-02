-- Fictional sample locations with coordinates around Blacksburg, Virginia.
-- Safe to rerun: existing matching sample locations are not duplicated, and
-- only their compensation is reset below.
WITH samples(name, description, latitude, longitude) AS (
  VALUES
    ('Downtown Discovery', 'Sample location near central Blacksburg.', 37.2296, -80.4139),
    ('Campus Corner', 'Sample location west of downtown.', 37.2284, -80.4231),
    ('Northside Hideaway', 'Sample location on the north side of town.', 37.2441, -80.4192),
    ('Southside Stop', 'Sample location south of downtown.', 37.2138, -80.4096),
    ('East End Explorer', 'Sample location east of central Blacksburg.', 37.2317, -80.3948),
    ('Westward Wander', 'Sample location on the west side of Blacksburg.', 37.2328, -80.4462),
    ('Northeast Lookout', 'Sample location northeast of downtown.', 37.2452, -80.3991),
    ('Southwest Adventure', 'Sample location southwest of downtown.', 37.2162, -80.4345),
    ('Northern Trail', 'Sample location toward northern Blacksburg.', 37.2581, -80.4263),
    ('Southeast Surprise', 'Sample location southeast of central Blacksburg.', 37.2189, -80.3932)
)
INSERT INTO locations (name, description, latitude, longitude, type, release_date, created_at, updated_at)
SELECT name, description, latitude, longitude, 'sample', 0, unixepoch() * 1000, unixepoch() * 1000
FROM samples
WHERE NOT EXISTS (
  SELECT 1 FROM locations
  WHERE locations.name = samples.name AND locations.type = 'sample'
);

UPDATE locations SET compensation = CASE
  WHEN name IN ('Downtown Discovery', 'Southside Stop', 'Northeast Lookout') THEN 'money'
  WHEN name IN ('Campus Corner', 'East End Explorer', 'Southwest Adventure') THEN 'keychain'
  ELSE 'points'
END
WHERE type = 'sample';
