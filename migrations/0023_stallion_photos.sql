-- Stallion photos sent in by owners ("Send us your stallion", migrations-shared/0012) and approved in the owner area.
-- New columns only; nothing existing is changed.
-- On a sire record: the approved photo (shown wherever he appears on the site) and its permission. The photographer's
-- name is kept with the permission for the owner area only; it is never shown on the site.
ALTER TABLE sires ADD COLUMN photo_key TEXT;                              -- sires/<uuid>.<ext> in MEDIA (+ -phone crop)
ALTER TABLE sires ADD COLUMN photo_permission TEXT NOT NULL DEFAULT '';   -- the exact wording the owner ticked
ALTER TABLE sires ADD COLUMN photo_permission_at TEXT;                   -- when they ticked it
ALTER TABLE sires ADD COLUMN photo_by TEXT NOT NULL DEFAULT '';           -- photographer (owner area only)
ALTER TABLE sires ADD COLUMN photo_submission_id INTEGER;                -- stallion_submission.id in the shared database
-- On the six featured listings: the stud's details (shown on a featured listing only) and, for a listing filled from a
-- submission, its permission (a listing photo with none recorded is flagged "Needs checking" in the owner area).
ALTER TABLE stallions ADD COLUMN stud_name TEXT NOT NULL DEFAULT '';
ALTER TABLE stallions ADD COLUMN stud_fee TEXT NOT NULL DEFAULT '';
ALTER TABLE stallions ADD COLUMN photo_permission_at TEXT;
ALTER TABLE stallions ADD COLUMN submission_id INTEGER;
