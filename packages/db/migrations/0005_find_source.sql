-- Finds the source behind a webhook URL. Like authenticate_api_key, it looks across tenants, and
-- callers can only use it by already knowing the token.
CREATE FUNCTION "find_source"("token" text)
RETURNS TABLE (
	"id" uuid, "organization_id" uuid, "provider" "public"."provider", "enabled" boolean,
	"signing_secret" text, "signature_header" text, "event_id_header" text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
	SELECT s."id", s."organization_id", s."provider", s."enabled",
		s."signing_secret", s."signature_header", s."event_id_header"
	FROM "public"."sources" s
	WHERE s."ingest_token" = "token";
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "find_source"(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "find_source"(text) TO "hookflow_app";
