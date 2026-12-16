-- Whether a stallion is standing at stud, and where. New columns only; nothing existing is changed.
-- at_stud and stud_where are for the owner area only and never shown on the site: at_stud '' not known, 'standing'
-- (standing at stud), 'frozen' (not standing, frozen semen available) or 'unavailable'; stud_where says where he stands
-- or where the frozen semen is. death_year, when he has died, is shown on his profile as an end date ("died 2023").
ALTER TABLE sires ADD COLUMN death_year INTEGER;
ALTER TABLE sires ADD COLUMN at_stud TEXT NOT NULL DEFAULT '';
ALTER TABLE sires ADD COLUMN stud_where TEXT NOT NULL DEFAULT '';
