-- The "Project Manager" role is now called "Requester"; its rights are unchanged.
UPDATE "User" SET "roles" = array_replace("roles", 'Project Manager', 'Requester')
WHERE 'Project Manager' = ANY("roles");
