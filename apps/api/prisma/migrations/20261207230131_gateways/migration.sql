-- CreateEnum
CREATE TYPE "GatewayState" AS ENUM ('NEVER_SEEN', 'ONLINE', 'OFFLINE');

-- CreateTable
CREATE TABLE "gateways" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "state" "GatewayState" NOT NULL DEFAULT 'NEVER_SEEN',
    "last_seen_at" TIMESTAMPTZ(3),
    "state_since" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "synced_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gateways_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gateway_incidents" (
    "id" UUID NOT NULL,
    "gateway_id" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),

    CONSTRAINT "gateway_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gateway_incidents_gateway_id_started_at_idx" ON "gateway_incidents"("gateway_id", "started_at" DESC);

-- AddForeignKey
ALTER TABLE "gateway_incidents" ADD CONSTRAINT "gateway_incidents_gateway_id_fkey" FOREIGN KEY ("gateway_id") REFERENCES "gateways"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Un seul incident en cours par passerelle.
CREATE UNIQUE INDEX "gateway_incidents_one_open" ON "gateway_incidents" ("gateway_id") WHERE "ended_at" IS NULL;

-- Qualité radio par passerelle : accès aux trames LoRaWAN récentes.
CREATE INDEX "uplinks_lorawan_time_idx" ON "uplinks" ("time" DESC) WHERE "protocol" = 'lorawan';
