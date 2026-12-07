import { DynsecError, DynsecService } from './dynsec.service.js';
import type { MqttClientService } from './mqtt-client.service.js';

describe('DynsecService', () => {
  const env = process.env.MQTT_URL;
  afterAll(() => {
    process.env.MQTT_URL = env;
  });

  function setup(
    reply: (cmd: Record<string, unknown>) => Record<string, unknown>,
  ) {
    process.env.MQTT_URL = 'mqtt://test';
    let service: DynsecService;
    const mqtt = {
      enabled: true,
      connect: vi.fn(),
      register: vi.fn(),
      publish: vi.fn(async (_topic: string, payload: string) => {
        const [cmd] = JSON.parse(payload).commands;
        const response = {
          command: cmd.command,
          correlationData: cmd.correlationData,
          ...reply(cmd),
        };
        queueMicrotask(() =>
          service.onResponse(
            Buffer.from(JSON.stringify({ responses: [response] })),
          ),
        );
      }),
    };
    service = new DynsecService(mqtt as unknown as MqttClientService);
    return { service, mqtt };
  }

  it('envoie la commande et attend la réponse correspondante', async () => {
    const { service, mqtt } = setup(() => ({}));
    await service.run({
      command: 'createClient',
      username: 'u',
      password: 'p',
    });
    expect(mqtt.publish).toHaveBeenCalledWith(
      '$CONTROL/dynamic-security/v1',
      expect.any(String),
    );
    const sent = JSON.parse(mqtt.publish.mock.calls[0][1]).commands[0];
    expect(sent).toMatchObject({
      command: 'createClient',
      username: 'u',
      password: 'p',
    });
  });

  it("lève l'erreur du broker", async () => {
    const { service } = setup(() => ({ error: 'Client not found' }));
    await expect(
      service.run({ command: 'deleteClient', username: 'x' }),
    ).rejects.toBeInstanceOf(DynsecError);
  });

  it('ensure tolère un élément déjà existant', async () => {
    const { service } = setup(() => ({ error: 'Role already exists' }));
    await expect(
      service.ensure({ command: 'createRole', rolename: 'r' }),
    ).resolves.toBeUndefined();
  });
});
