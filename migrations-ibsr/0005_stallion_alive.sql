-- Whether a stallion is still alive. New columns only; nothing existing is changed.
-- death_year is shown on his profile as an end date ("foaled 2005, died 2023"). at_stud is for the owner area only and
-- never shown on the site: '' not known, 'alive' standing at stud, 'frozen' dead with frozen semen available, 'dead'.
ALTER TABLE sires ADD COLUMN death_year INTEGER;
ALTER TABLE sires ADD COLUMN at_stud TEXT NOT NULL DEFAULT '';
