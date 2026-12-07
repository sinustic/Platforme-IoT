#!/bin/bash
# Une seule instance PostgreSQL (image TimescaleDB) héberge deux bases :
# - chirpstack : serveur réseau LoRaWAN
# - sinusiot   : données de la plateforme (métier + séries temporelles)
set -e

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
    create role chirpstack with login password '${CHIRPSTACK_DB_PASSWORD}';
    create database chirpstack with owner chirpstack;
    create role sinusiot with login createdb password '${SINUSIOT_DB_PASSWORD}';
    create database sinusiot with owner sinusiot;
    create database sinusiot_test with owner sinusiot;
EOSQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname chirpstack <<-EOSQL
    create extension if not exists pg_trgm;
    create extension if not exists hstore;
EOSQL

# TimescaleDB aussi dans template1 : toute base créée ensuite (dont la base
# temporaire de Prisma Migrate) dispose de l'extension.
for db in template1 sinusiot sinusiot_test; do
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" <<-EOSQL
    create extension if not exists timescaledb;
EOSQL
done
