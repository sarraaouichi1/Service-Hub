-- The demo "Manager Test" account becomes "Requester Test" (requester@…), with
-- its requests and history, so a database in use keeps them.
UPDATE "User"
SET "email" = 'requester@scheidt-bachmann.de',
    "name" = CASE WHEN "name" = 'Manager Test' THEN 'Requester Test' ELSE "name" END,
    "initials" = CASE WHEN "initials" = 'MT' THEN 'RQ' ELSE "initials" END
WHERE "email" = 'manager@scheidt-bachmann.de'
  AND NOT EXISTS (SELECT 1 FROM "User" WHERE "email" = 'requester@scheidt-bachmann.de');
UPDATE "Project" SET "pm" = 'Requester Test' WHERE "pm" = 'Manager Test';
UPDATE "ProjectEvent" SET "actorName" = 'Requester Test' WHERE "actorName" = 'Manager Test';
