-- Historical normalized dates had no ownership cascade. Retain every value that
-- is still referenced, including values shared across trees or legacy IDs.
DELETE FROM genealogy_date
WHERE NOT EXISTS (SELECT 1 FROM genealogy_person_event WHERE date_id=genealogy_date.id)
  AND NOT EXISTS (SELECT 1 FROM genealogy_relationship WHERE start_date_id=genealogy_date.id OR end_date_id=genealogy_date.id)
  AND NOT EXISTS (SELECT 1 FROM genealogy_person_name WHERE from_date_id=genealogy_date.id OR to_date_id=genealogy_date.id)
  AND NOT EXISTS (SELECT 1 FROM genealogy_person_residence WHERE from_date_id=genealogy_date.id OR to_date_id=genealogy_date.id);
