import { Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { DynsecService } from './dynsec.service.js';
import { tenantUpTopic } from './topics.js';

/** Rôle du broker partagé par les comptes d'un locataire. */
export function tenantRoleName(slug: string): string {
  return `tenant-${slug}`;
}

/**
 * Comptes MQTT des locataires. Chaque compte ne peut publier que sur
 * `sinusiot/{slug}/up/{deviceId}` ; le mot de passe n'est connu que du broker
 * et n'est montré qu'une fois, à la création.
 */
@Injectable()
export class MqttCredentialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dynsec: DynsecService,
  ) {}

  async create(tenantId: string, name: string) {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
    });
    const rolename = tenantRoleName(tenant.slug);
    const topic = tenantUpTopic(tenant.slug);
    await this.dynsec.ensure({
      command: 'createRole',
      rolename,
      acls: [
        { acltype: 'publishClientSend', topic, priority: 10, allow: true },
      ],
    });

    const username = `${tenant.slug}.${randomBytes(4).toString('hex')}`;
    const password = randomBytes(24).toString('base64url');
    await this.dynsec.run({
      command: 'createClient',
      username,
      password,
      roles: [{ rolename, priority: 10 }],
    });
    const record = await this.prisma.mqttCredential.create({
      data: { tenantId, name, username },
    });
    return {
      id: record.id,
      name,
      username,
      password,
      topic: topic.replace('+', '{deviceId}'),
      createdAt: record.createdAt,
    };
  }

  list(tenantId: string) {
    return this.prisma.mqttCredential.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Supprime le compte du broker (ses connexions sont coupées) et le marque révoqué. */
  async revoke(tenantId: string, id: string) {
    const record = await this.prisma.mqttCredential.findFirst({
      where: { id, tenantId, revokedAt: null },
    });
    if (!record) throw new NotFoundException('identifiant MQTT introuvable');
    await this.dynsec
      .run({ command: 'deleteClient', username: record.username })
      .catch((e) => {
        if (!/not found/i.test(String(e))) throw e;
      });
    await this.prisma.mqttCredential.update({
      where: { id },
      data: { revokedAt: new Date() },
    });
  }
}
