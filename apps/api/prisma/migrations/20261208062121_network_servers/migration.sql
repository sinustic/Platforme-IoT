-- CreateEnum
CREATE TYPE "NetworkServerKind" AS ENUM ('CHIRPSTACK');

-- CreateTable
CREATE TABLE "network_servers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "NetworkServerKind" NOT NULL DEFAULT 'CHIRPSTACK',
    "api_url" TEXT NOT NULL,
    "api_token" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "last_check_at" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "network_servers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "network_links" (
    "tenant_id" UUID NOT NULL,
    "network_server_id" UUID NOT NULL,
    "external_tenant_id" TEXT NOT NULL,
    "external_application_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "network_links_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "network_servers_name_key" ON "network_servers"("name");

-- CreateIndex
CREATE INDEX "network_links_network_server_id_idx" ON "network_links"("network_server_id");

-- AddForeignKey
ALTER TABLE "network_links" ADD CONSTRAINT "network_links_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "network_links" ADD CONSTRAINT "network_links_network_server_id_fkey" FOREIGN KEY ("network_server_id") REFERENCES "network_servers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
