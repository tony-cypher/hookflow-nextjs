-- Finds the tenant a key belongs to. It has to look across tenants, so it runs with its owner's
-- rights, and callers can only use it by already knowing a key's hash.
CREATE FUNCTION "authenticate_api_key"("hash" text)
RETURNS TABLE ("id" uuid, "organization_id" uuid, "project_id" uuid, "access" "public"."api_key_access")
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
	-- Recorded at most once a minute, to avoid a write on every request.
	WITH "touched" AS (
		UPDATE "public"."api_keys" SET "last_used_at" = now()
		WHERE "key_hash" = "hash" AND "revoked_at" IS NULL
			AND ("last_used_at" IS NULL OR "last_used_at" < now() - interval '1 minute')
	)
	SELECT k."id", k."organization_id", k."project_id", k."access"
	FROM "public"."api_keys" k
	WHERE k."key_hash" = "hash" AND k."revoked_at" IS NULL;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "authenticate_api_key"(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "authenticate_api_key"(text) TO "hookflow_app";
