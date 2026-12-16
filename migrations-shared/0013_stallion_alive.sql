-- "Send us your stallion" asks whether he is still alive. New columns only.
-- at_stud: 'alive' (standing at stud), 'frozen' (dead, frozen semen available) or 'dead'; death_year when not alive.
ALTER TABLE stallion_submission ADD COLUMN at_stud TEXT NOT NULL DEFAULT '';
ALTER TABLE stallion_submission ADD COLUMN death_year INTEGER;
