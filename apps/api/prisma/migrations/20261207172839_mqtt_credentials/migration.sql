-- CreateTable
CREATE TABLE "mqtt_credentials" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "mqtt_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mqtt_credentials_username_key" ON "mqtt_credentials"("username");

-- CreateIndex
CREATE INDEX "mqtt_credentials_tenant_id_idx" ON "mqtt_credentials"("tenant_id");

-- AddForeignKey
ALTER TABLE "mqtt_credentials" ADD CONSTRAINT "mqtt_credentials_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
