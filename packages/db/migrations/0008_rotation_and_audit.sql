CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_id" uuid,
	"actor_email" text NOT NULL,
	"action" text NOT NULL,
	"target" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "destinations" ADD COLUMN "previous_signing_secret" text;--> statement-breakpoint
ALTER TABLE "destinations" ADD COLUMN "previous_secret_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sources" ADD COLUMN "previous_signing_secret" text;--> statement-breakpoint
ALTER TABLE "sources" ADD COLUMN "previous_secret_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_org_idx" ON "audit_logs" USING btree ("organization_id","id");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_idx" ON "audit_logs" USING btree ("actor_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "audit_logs" AS PERMISSIVE FOR ALL TO "hookflow_app" USING (organization_id = (select nullif(current_setting('app.organization_id', true), '')::uuid)) WITH CHECK (organization_id = (select nullif(current_setting('app.organization_id', true), '')::uuid));--> statement-breakpoint
-- The audit log can only grow. Only the owner role can delete from it.
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_logs" FROM "hookflow_app";--> statement-breakpoint
-- Adds the previous signing secret, while it still works. The return type changes, so the
-- function has to be dropped first.
DROP FUNCTION "find_source"(text);--> statement-breakpoint
CREATE FUNCTION "find_source"("token" text)
RETURNS TABLE (
	"id" uuid, "organization_id" uuid, "provider" "public"."provider", "enabled" boolean,
	"signing_secrets" text[], "signature_header" text, "event_id_header" text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
	SELECT s."id", s."organization_id", s."provider", s."enabled",
		array_remove(ARRAY[
			s."signing_secret",
			CASE WHEN s."previous_secret_expires_at" > now() THEN s."previous_signing_secret" END
		], NULL),
		s."signature_header", s."event_id_header"
	FROM "public"."sources" s
	WHERE s."ingest_token" = "token";
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "find_source"(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "find_source"(text) TO "hookflow_app";
