-- "Send us your stallion": photos and stud details sent in by a stallion's owner through the form on either site
-- (/stallions/send). Sent in once, for both sites: each site checks it against its own sire records and approves or
-- rejects it for itself (stallion_submission_site), and can see what the other site decided. Nothing goes on a site
-- until that site approves it. The contact details are never shown on the sites or returned by a public API.
-- The photo waits in the shared bucket (LISTING_MEDIA) under stallion-submissions/, which no public route serves.

CREATE TABLE stallion_submission (
  id               INTEGER PRIMARY KEY,
  site             TEXT NOT NULL,                    -- the site it was sent from: 'iber' or 'ibsr'
  name             TEXT NOT NULL,                    -- the stallion's name as sent
  studbook         TEXT NOT NULL DEFAULT '',
  foaled_year      INTEGER,
  sire             TEXT NOT NULL DEFAULT '',
  dam              TEXT NOT NULL DEFAULT '',
  dam_sire         TEXT NOT NULL DEFAULT '',
  breeder          TEXT NOT NULL DEFAULT '',
  photo_key        TEXT NOT NULL,                    -- stallion-submissions/<uuid>.<ext> (+ -phone crop)
  photographer     TEXT NOT NULL,                    -- the photographer's name, kept with the permission
  about            TEXT NOT NULL DEFAULT '',         -- "About him, in your own words" (300 characters)
  stud_name        TEXT NOT NULL DEFAULT '',
  website          TEXT NOT NULL DEFAULT '',
  stud_fee         TEXT NOT NULL DEFAULT '',
  wants_featured   INTEGER NOT NULL DEFAULT 0,       -- interested in a featured (paid) stallion space
  contact_name     TEXT NOT NULL,                    -- never shown on the sites
  contact_email    TEXT NOT NULL,
  contact_phone    TEXT NOT NULL DEFAULT '',
  permission_text  TEXT NOT NULL,                    -- the exact wording of the box they ticked
  permission_at    TEXT NOT NULL,                    -- when they ticked it (UTC)
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE stallion_submission_site (
  submission_id    INTEGER NOT NULL REFERENCES stallion_submission(id) ON DELETE CASCADE,
  site             TEXT NOT NULL,                    -- 'iber' or 'ibsr'
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  sire_id          INTEGER,                          -- the site's own sire record it was approved for
  sire_name        TEXT NOT NULL DEFAULT '',
  decided_by       TEXT,
  decided_at       TEXT,
  note             TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (submission_id, site)
);
CREATE INDEX idx_stallion_submission_site ON stallion_submission_site (site, status);
