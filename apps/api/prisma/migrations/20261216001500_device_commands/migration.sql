-- CreateEnum
CREATE TYPE "CommandStatus" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'EXPIRED', 'CANCELLED');

-- CreateTable
CREATE TABLE "device_commands" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "template_id" UUID,
    "label" TEXT NOT NULL,
    "value" DOUBLE PRECISION,
    "transport" TEXT NOT NULL,
    "f_port" INTEGER NOT NULL,
    "payload_hex" TEXT NOT NULL,
    "confirmed" BOOLEAN NOT NULL DEFAULT false,
    "status" "CommandStatus" NOT NULL DEFAULT 'QUEUED',
    "external_id" TEXT,
    "error" TEXT,
    "created_by_id" UUID,
    "api_key_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "sent_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_commands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "command_templates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "f_port" INTEGER NOT NULL,
    "payload_hex" TEXT NOT NULL,
    "confirmed" BOOLEAN NOT NULL DEFAULT false,
    "param" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "command_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "device_commands_device_id_created_at_idx" ON "device_commands"("device_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "device_commands_tenant_id_created_at_idx" ON "device_commands"("tenant_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "device_commands_external_id_idx" ON "device_commands"("external_id");

-- CreateIndex
CREATE UNIQUE INDEX "command_templates_tenant_id_name_key" ON "command_templates"("tenant_id", "name");

-- AddForeignKey
ALTER TABLE "device_commands" ADD CONSTRAINT "device_commands_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_commands" ADD CONSTRAINT "device_commands_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_commands" ADD CONSTRAINT "device_commands_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "command_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "command_templates" ADD CONSTRAINT "command_templates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
