INSERT INTO "paints" ("name", "definition", "is_free", "sort_order") VALUES
  ('Kitty', '{"kind":"linear","angle":90,"stops":[{"color":"#b29ce4","at":0},{"color":"#b3aae6","at":0.2},{"color":"#b4b8e9","at":0.4},{"color":"#b6c6eb","at":0.6},{"color":"#b7d4ee","at":0.8},{"color":"#b8e2f0","at":1}]}', true, 250)
ON CONFLICT ("name") DO NOTHING;
