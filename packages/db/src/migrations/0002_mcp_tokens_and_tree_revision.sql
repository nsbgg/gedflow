ALTER TABLE genealogy_tree ADD COLUMN revision integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE mcp_token (
  id text PRIMARY KEY NOT NULL,
  user_id text NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  name text NOT NULL,
  token_hash text NOT NULL,
  prefix text NOT NULL,
  can_write integer NOT NULL DEFAULT 0,
  expires_at integer,
  last_used_at integer,
  created_at integer NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer))
);
--> statement-breakpoint
CREATE UNIQUE INDEX mcp_token_hash_idx ON mcp_token(token_hash);
--> statement-breakpoint
CREATE INDEX mcp_token_user_idx ON mcp_token(user_id);
--> statement-breakpoint
CREATE TABLE genealogy_tree_change (
  tree_id text NOT NULL REFERENCES genealogy_tree(id) ON DELETE CASCADE,
  request_id text NOT NULL,
  user_id text NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  request_hash text NOT NULL,
  revision integer NOT NULL,
  operation text NOT NULL,
  result text NOT NULL,
  created_at integer NOT NULL DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)),
  PRIMARY KEY(tree_id, request_id)
);
