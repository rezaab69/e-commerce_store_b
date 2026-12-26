-- Account security (P7-WP5; IDN-008 to IDN-010): authenticator apps with recovery codes, accounts at
-- an external identity provider, the browsers an account is used from, and its sign-ins.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "platform"."known_devices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "known_devices_user_id_token_hash_key" UNIQUE("user_id","token_hash")
);
--> statement-breakpoint
CREATE TABLE "platform"."mfa_recovery_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "mfa_recovery_codes_user_id_code_hash_key" UNIQUE("user_id","code_hash")
);
--> statement-breakpoint
CREATE TABLE "platform"."sign_ins" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"method" text NOT NULL,
	"ip" "inet",
	"user_agent" text,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sign_ins_outcome_check" CHECK (outcome in ('succeeded', 'wrong_password', 'wrong_code')),
	CONSTRAINT "sign_ins_method_check" CHECK (method in ('password', 'app_code', 'recovery_code', 'external'))
);
--> statement-breakpoint
CREATE TABLE "platform"."user_identities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"issuer" text NOT NULL,
	"subject" text NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "user_identities_issuer_subject_key" UNIQUE("issuer","subject")
);
--> statement-breakpoint
CREATE TABLE "platform"."user_mfa" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"secret_encrypted" "bytea" NOT NULL,
	"secret_key_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	"last_step" bigint
);
--> statement-breakpoint
ALTER TABLE "platform"."sessions" ADD COLUMN "authenticated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform"."sessions" ADD COLUMN "mfa_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform"."sessions" ADD COLUMN "pending_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform"."organizations" ADD COLUMN "mfa_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "platform"."known_devices" ADD CONSTRAINT "known_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "platform"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "platform"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."sign_ins" ADD CONSTRAINT "sign_ins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "platform"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."user_identities" ADD CONSTRAINT "user_identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "platform"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."user_mfa" ADD CONSTRAINT "user_mfa_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "platform"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "known_devices_last_seen_at_idx" ON "platform"."known_devices" USING btree ("last_seen_at");--> statement-breakpoint
CREATE INDEX "sign_ins_user_id_occurred_at_idx" ON "platform"."sign_ins" USING btree ("user_id","occurred_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "sign_ins_occurred_at_idx" ON "platform"."sign_ins" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "user_identities_user_id_idx" ON "platform"."user_identities" USING btree ("user_id");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "platform"."user_mfa" TO sb_runtime;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "platform"."mfa_recovery_codes" TO sb_runtime;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "platform"."known_devices" TO sb_runtime;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "platform"."user_identities" TO sb_runtime;--> statement-breakpoint
-- A record of what happened: added to and, after 90 days, deleted; never changed.
GRANT SELECT, INSERT, DELETE ON "platform"."sign_ins" TO sb_runtime;
