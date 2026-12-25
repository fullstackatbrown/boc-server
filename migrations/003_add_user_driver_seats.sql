-- Adds User.driverSeats: how many seats (driver's included) the user's car has if they are
-- registered as a SafeDrive-certified driver, and 0 for everyone who isn't. Nobody is a
-- driver yet, so the default of 0 is the right value for every existing row.
ALTER TABLE users ADD COLUMN driver_seats INT NOT NULL DEFAULT 0 AFTER phone;

-- Down:
-- ALTER TABLE users DROP COLUMN driver_seats;
