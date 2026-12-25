-- Driver support at the trip level: whether a trip wants drivers, and whether each signup
-- was made as a driver (only users with driverSeats > 0 can, on trips that want drivers).
-- No existing trip wants drivers and nobody has signed up as one, so false is right for
-- every existing row.
ALTER TABLE trips ADD COLUMN drivers_wanted BOOLEAN NOT NULL DEFAULT FALSE AFTER waitlist_size;
ALTER TABLE trip_signups ADD COLUMN driver BOOLEAN NOT NULL DEFAULT FALSE AFTER paid;

-- Down:
-- ALTER TABLE trips DROP COLUMN drivers_wanted;
-- ALTER TABLE trip_signups DROP COLUMN driver;
