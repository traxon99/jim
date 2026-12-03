-- Runs once, when the Postgres volume is first created (supabase/postgres's
-- init-scripts). The image creates Supabase's service roles without
-- passwords; GoTrue and storage-api log in as two of them.
\set pgpass `echo "$POSTGRES_PASSWORD"`

ALTER USER authenticator WITH PASSWORD :'pgpass';
ALTER USER supabase_auth_admin WITH PASSWORD :'pgpass';
ALTER USER supabase_storage_admin WITH PASSWORD :'pgpass';
