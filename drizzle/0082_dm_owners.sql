-- Group admins become co-owners; the enum keeps 'admin' only for old rows that no longer exist.
UPDATE "dm_members" SET "role" = 'owner' WHERE "role" = 'admin';
