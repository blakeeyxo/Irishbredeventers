-- "Send us your stallion" asks "Is he standing at stud?" and where. New columns only.
-- at_stud: 'standing', 'frozen' (frozen semen available) or 'unavailable'; stud_where: where he stands or where the
-- frozen semen is; death_year: the year he died, if he has (optional).
ALTER TABLE stallion_submission ADD COLUMN at_stud TEXT NOT NULL DEFAULT '';
ALTER TABLE stallion_submission ADD COLUMN stud_where TEXT NOT NULL DEFAULT '';
ALTER TABLE stallion_submission ADD COLUMN death_year INTEGER;
