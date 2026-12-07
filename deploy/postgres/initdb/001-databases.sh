#!/bin/bash
# Une seule instance PostgreSQL (image TimescaleDB) héberge deux bases :
# - chirpstack : serveur réseau LoRaWAN
# - sinusiot   : données de la plateforme (métier + séries temporelles)
set -e

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
    create role chirpstack with login password '${CHIRPSTACK_DB_PASSWORD}';
    create database chirpstack with owner chirpstack;
    create role sinusiot with login password '${SINUSIOT_DB_PASSWORD}';
    create database sinusiot with owner sinusiot;
    create database sinusiot_test with owner sinusiot;
EOSQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname chirpstack <<-EOSQL
    create extension if not exists pg_trgm;
    create extension if not exists hstore;
EOSQL

for db in sinusiot sinusiot_test; do
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" <<-EOSQL
    create extension if not exists timescaledb;
EOSQL
done
