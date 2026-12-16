-- The API connects as this role. It owns nothing, so row-level security applies to it.
-- Roles belong to the whole server, so it may already exist from another database.
DO $$ BEGIN
	CREATE ROLE "hookflow_app" NOLOGIN;
EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
END $$;--> statement-breakpoint
GRANT "hookflow_app" TO CURRENT_USER;--> statement-breakpoint
GRANT USAGE ON SCHEMA "public" TO "hookflow_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "public" TO "hookflow_app";--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA "public" GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "hookflow_app";
