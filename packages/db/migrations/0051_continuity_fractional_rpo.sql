-- ═══════════════════════════════════════════════════════════════════════
-- 0051 · Continuité d'activité : RTO / RPO décimaux (ex. 0.25 h = 15 min)
-- ═══════════════════════════════════════════════════════════════════════

ALTER TABLE continuity_activities
  DROP CONSTRAINT IF EXISTS continuity_activities_rto_hours_check,
  DROP CONSTRAINT IF EXISTS continuity_activities_rpo_hours_check;

ALTER TABLE continuity_activities
  ALTER COLUMN rto_hours TYPE numeric(6,2) USING rto_hours::numeric(6,2),
  ALTER COLUMN rpo_hours TYPE numeric(6,2) USING rpo_hours::numeric(6,2);

ALTER TABLE continuity_activities
  ADD CONSTRAINT continuity_activities_rto_hours_check CHECK (rto_hours >= 0 AND rto_hours <= 8760),
  ADD CONSTRAINT continuity_activities_rpo_hours_check CHECK (rpo_hours >= 0 AND rpo_hours <= 8760);

-- Aligne la PDMA cible de Renault Group (15 min = 0.25 h) si l'activité existe.
UPDATE continuity_activities
   SET rpo_hours = 0.25
 WHERE name = 'Ligne assemblage ElectriCity Douai';
