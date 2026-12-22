-- Additive only: legacy settings/instructions and knowledge are untouched.
CREATE FUNCTION agent_identity_fields_valid(value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT jsonb_typeof(value) = 'object'
    AND (SELECT count(*) FROM jsonb_object_keys(value)) = 5
    AND NOT EXISTS (
      SELECT 1 FROM (VALUES ('name',100,true), ('presentation',1000,true),
        ('tone',200,true), ('response_length',200,true), ('additional_guidelines',2000,false)) AS limits(key,maximum,required)
      WHERE NOT (value ? key) OR jsonb_typeof(value->key) <> 'string'
        OR char_length(value->>key) > maximum
        OR (required AND (value->>key) !~ '[^[:space:]]')
    )
$$;
CREATE TABLE "AgentIdentityPublication" (
  id text PRIMARY KEY,
  revision integer NOT NULL UNIQUE CHECK (revision > 0),
  fields jsonb NOT NULL CHECK (agent_identity_fields_valid(fields)),
  "authorId" text NOT NULL CHECK (length("authorId") > 0),
  "authorName" text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "AgentIdentityState" (
  id text PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  generation integer NOT NULL DEFAULT 0 CHECK (generation >= 0),
  "draftVersion" integer NOT NULL DEFAULT 0 CHECK ("draftVersion" >= 0 AND "draftVersion" <= generation),
  draft jsonb CHECK (draft IS NULL OR agent_identity_fields_valid(draft)),
  "draftAuthorId" text,
  "draftAuthorName" text,
  "draftSavedAt" timestamptz(3),
  "currentPublicationId" text UNIQUE REFERENCES "AgentIdentityPublication"(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK ((draft IS NULL AND "draftVersion" = 0 AND "draftAuthorId" IS NULL AND "draftAuthorName" IS NULL AND "draftSavedAt" IS NULL)
    OR (draft IS NOT NULL AND "draftVersion" > 0 AND "draftAuthorId" IS NOT NULL AND "draftAuthorName" IS NOT NULL AND "draftSavedAt" IS NOT NULL))
);
CREATE FUNCTION agent_identity_publication_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Agent identity publications are immutable'; END $$;
CREATE TRIGGER agent_identity_publication_immutable
  BEFORE UPDATE OR DELETE ON "AgentIdentityPublication"
  FOR EACH ROW EXECUTE FUNCTION agent_identity_publication_immutable();
