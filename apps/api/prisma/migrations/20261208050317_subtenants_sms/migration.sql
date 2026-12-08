-- CreateEnum
CREATE TYPE "SmsMode" AS ENUM ('PLATFORM', 'OWN');

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "route" TEXT;

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "max_devices" INTEGER,
ADD COLUMN     "max_subtenants" INTEGER,
ADD COLUMN     "parent_id" UUID,
ADD COLUMN     "sms_mode" "SmsMode" NOT NULL DEFAULT 'PLATFORM',
ADD COLUMN     "sms_provider_config" TEXT,
ADD COLUMN     "sms_quota_monthly" INTEGER;

-- CreateIndex
CREATE INDEX "tenants_parent_id_idx" ON "tenants"("parent_id");

-- AddForeignKey
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
