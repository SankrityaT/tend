/** Who a workspace is open to, and the links that let somebody in. Apart
 *  from members.ts because that needs the store, and the store makes these. */
export const MEMBERS_TABLES = `CREATE TABLE IF NOT EXISTS tend_members(
  workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('editor','commenter','viewer')),
  money boolean NOT NULL DEFAULT false,
  invited_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id)
);
CREATE INDEX IF NOT EXISTS tend_members_user ON tend_members(user_id);
CREATE TABLE IF NOT EXISTS tend_invites(
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  workspace_id text NOT NULL REFERENCES tend_workspaces(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('editor','commenter','viewer')),
  money boolean NOT NULL DEFAULT false,
  email text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_by text,
  used_at timestamptz
);
CREATE INDEX IF NOT EXISTS tend_invites_workspace ON tend_invites(workspace_id);`;
