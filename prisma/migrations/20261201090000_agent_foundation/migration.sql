-- Additive only. Apply explicitly with the operator's usual migration workflow.
CREATE TABLE "AgentSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "model" VARCHAR(32) NOT NULL DEFAULT 'gpt-4.1-mini',
    "instructions" VARCHAR(8000) NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "AgentSettings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AgentSettings_singleton" CHECK ("id" = 'default'),
    CONSTRAINT "AgentSettings_model" CHECK ("model" IN ('gpt-4.1-mini', 'gpt-4.1')),
    CONSTRAINT "AgentSettings_version" CHECK ("version" > 0)
);
CREATE TABLE "AgentKnowledge" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "latestRevision" INTEGER NOT NULL DEFAULT 1,
    "approvedRevision" INTEGER,
    CONSTRAINT "AgentKnowledge_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AgentKnowledge_version" CHECK ("version" > 0 AND "latestRevision" > 0)
);
CREATE TABLE "AgentKnowledgeRevision" (
    "knowledgeId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "content" VARCHAR(4000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentKnowledgeRevision_pkey" PRIMARY KEY ("knowledgeId", "revision"),
    CONSTRAINT "AgentKnowledgeRevision_positive" CHECK ("revision" > 0),
    CONSTRAINT "AgentKnowledgeRevision_knowledgeId_fkey" FOREIGN KEY ("knowledgeId") REFERENCES "AgentKnowledge"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
ALTER TABLE "AgentKnowledge" ADD CONSTRAINT "AgentKnowledge_id_approvedRevision_fkey" FOREIGN KEY ("id", "approvedRevision") REFERENCES "AgentKnowledgeRevision"("knowledgeId", "revision") ON DELETE NO ACTION ON UPDATE NO ACTION;
-- Revision rows are append-only even for accidental application-level UPDATE/DELETE.
CREATE FUNCTION "agent_revision_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Agent knowledge revisions are immutable';
END;
$$;
CREATE TRIGGER "AgentKnowledgeRevision_immutable" BEFORE UPDATE OR DELETE ON "AgentKnowledgeRevision" FOR EACH ROW EXECUTE FUNCTION "agent_revision_immutable"();
