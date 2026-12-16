DROP INDEX "outbox_unpublished_idx";--> statement-breakpoint
DROP INDEX "outbox_delivery_idx";--> statement-breakpoint
ALTER TABLE "destinations" ADD COLUMN "signing_secret" text NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "destination_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "available_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "lease_id" uuid;--> statement-breakpoint
CREATE INDEX "outbox_due_idx" ON "outbox" USING btree ("destination_id","available_at","id") WHERE "outbox"."published_at" is null;--> statement-breakpoint
CREATE INDEX "outbox_leased_idx" ON "outbox" USING btree ("destination_id","published_at") WHERE "outbox"."published_at" is not null;--> statement-breakpoint
CREATE INDEX "outbox_org_delivery_idx" ON "outbox" USING btree ("organization_id","delivery_id");--> statement-breakpoint
ALTER TABLE "outbox" ADD CONSTRAINT "outbox_delivery_key" UNIQUE("delivery_id");--> statement-breakpoint
ALTER TABLE "outbox" ADD CONSTRAINT "outbox_lease_check" CHECK (("outbox"."lease_id" is null) = ("outbox"."published_at" is null));