ALTER TABLE "sources" ADD COLUMN "signing_secret" text;--> statement-breakpoint
ALTER TABLE "sources" ADD COLUMN "signature_header" text;--> statement-breakpoint
ALTER TABLE "sources" ADD COLUMN "event_id_header" text;--> statement-breakpoint
ALTER TABLE "sources" ADD CONSTRAINT "sources_generic_headers_check" CHECK (case when "sources"."provider" = 'generic' then "sources"."signature_header" is not null
        else "sources"."signature_header" is null and "sources"."event_id_header" is null end);