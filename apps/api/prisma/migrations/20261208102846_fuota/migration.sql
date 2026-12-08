-- CreateTable
CREATE TABLE "fuota_campaigns" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "network_server_id" UUID NOT NULL,
    "external_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "device_profile_id" TEXT NOT NULL,
    "firmware_name" TEXT NOT NULL,
    "firmware_size" INTEGER NOT NULL,
    "firmware_sha256" TEXT NOT NULL,
    "multicast_class" TEXT NOT NULL,
    "redundancy_percent" INTEGER NOT NULL,
    "device_ids" UUID[],
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),

    CONSTRAINT "fuota_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fuota_campaigns_tenant_id_created_at_idx" ON "fuota_campaigns"("tenant_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "fuota_campaigns" ADD CONSTRAINT "fuota_campaigns_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fuota_campaigns" ADD CONSTRAINT "fuota_campaigns_network_server_id_fkey" FOREIGN KEY ("network_server_id") REFERENCES "network_servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
