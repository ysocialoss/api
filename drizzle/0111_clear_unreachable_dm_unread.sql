UPDATE "notifications" n SET "read_at" = now()
FROM "dm_members" mem
WHERE n."kind" IN ('dm_message', 'dm_invite')
  AND n."read_at" IS NULL
  AND n."conversation_id" IS NOT NULL
  AND mem."conversation_id" = n."conversation_id"
  AND mem."user_id" = n."recipient_id"
  AND NOT EXISTS (
    SELECT 1 FROM "dm_messages" m
    WHERE m."id"::text = n."subject"
      AND m."conversation_id" = n."conversation_id"
      AND m."deleted_at" IS NULL
      AND m."sequence" > mem."joined_sequence"
      AND (
        m."kind" = 'system'
        OR EXISTS (
          SELECT 1 FROM "dm_devices" d
          JOIN "users" u ON u."id" = d."user_id" AND u."dm_generation" = d."generation"
          WHERE d."user_id" = n."recipient_id"
            AND d."revoked_at" IS NULL
            AND (d."root" OR d."approved_by" IS NOT NULL)
            AND jsonb_exists(m."envelopes", d."id"::text)
        )
      )
  );
