-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "join_eui" TEXT,
ADD COLUMN     "network_managed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "network_profile_id" TEXT;

-- AlterTable
ALTER TABLE "network_links" ADD COLUMN     "drift_count" INTEGER,
ADD COLUMN     "reconciled_at" TIMESTAMPTZ(3);
