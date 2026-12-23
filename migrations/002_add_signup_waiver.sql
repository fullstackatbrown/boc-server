-- Adds TripSignUp.waiver: NULL until the participant signs the trip waiver, then a JSON
-- object {"signature": <typed full name>, "signedAt": <ISO timestamp>}. Signing is how a
-- participant confirms (see queries.confirmSignup). Every existing signup simply has no
-- waiver, so no backfill is needed.
ALTER TABLE trip_signups ADD COLUMN waiver JSON NULL DEFAULT NULL AFTER paid;

-- Down:
-- ALTER TABLE trip_signups DROP COLUMN waiver;
