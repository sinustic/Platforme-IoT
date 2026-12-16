-- CreateEnum
CREATE TYPE "BillingMode" AS ENUM ('ACTIVE', 'REGISTERED');

-- CreateEnum
CREATE TYPE "PlanCode" AS ENUM ('EDUCATION', 'STARTUP', 'ENTERPRISE');

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "plan_code" "PlanCode";

-- CreateTable
CREATE TABLE "plans" (
    "code" "PlanCode" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "billing_mode" "BillingMode" NOT NULL DEFAULT 'ACTIVE',
    "price_per_device" INTEGER NOT NULL,
    "monthly_fee" INTEGER NOT NULL DEFAULT 0,
    "sms_included" INTEGER NOT NULL DEFAULT 0,
    "sms_price" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "usage_statements" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "tenant_slug" TEXT NOT NULL,
    "tenant_name" TEXT NOT NULL,
    "period" DATE NOT NULL,
    "plan_code" "PlanCode",
    "plan_name" TEXT,
    "billing_mode" "BillingMode" NOT NULL DEFAULT 'ACTIVE',
    "price_per_device" INTEGER NOT NULL DEFAULT 0,
    "monthly_fee" INTEGER NOT NULL DEFAULT 0,
    "sms_included" INTEGER NOT NULL DEFAULT 0,
    "sms_price" INTEGER NOT NULL DEFAULT 0,
    "declared_devices" INTEGER NOT NULL,
    "enabled_devices" INTEGER NOT NULL DEFAULT 0,
    "active_devices" INTEGER NOT NULL,
    "billed_devices" INTEGER NOT NULL,
    "messages" INTEGER NOT NULL,
    "sms_platform" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "breakdown" JSONB NOT NULL DEFAULT '[]',
    "closed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_statements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "usage_statements_period_idx" ON "usage_statements"("period");

-- CreateIndex
CREATE UNIQUE INDEX "usage_statements_tenant_id_period_key" ON "usage_statements"("tenant_id", "period");

-- AddForeignKey
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_plan_code_fkey" FOREIGN KEY ("plan_code") REFERENCES "plans"("code") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_statements" ADD CONSTRAINT "usage_statements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- Offres par défaut : tarif indicatif de 300 FCFA par objet et par mois, à ajuster par l'opérateur.
INSERT INTO "plans" ("code", "name", "description", "price_per_device", "updated_at") VALUES
  ('EDUCATION', 'Éducation', 'Universités, écoles et travaux pratiques', 300, CURRENT_TIMESTAMP),
  ('STARTUP', 'Start-up', 'Jeunes entreprises et projets pilotes', 300, CURRENT_TIMESTAMP),
  ('ENTERPRISE', 'Entreprise', 'Entreprises et administrations', 300, CURRENT_TIMESTAMP);
