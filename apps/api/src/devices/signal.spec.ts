import { summarizeSignal } from './signal.js';

describe('summarizeSignal', () => {
  it('garde la meilleure réception parmi les passerelles LoRaWAN', () => {
    expect(
      summarizeSignal({
        protocol: 'lorawan',
        spreadingFactor: 9,
        gateways: [
          { gatewayId: 'a', rssi: -112, snr: -4.5 },
          { gatewayId: 'b', rssi: -97, snr: 6.2 },
        ],
      }),
    ).toEqual({
      protocol: 'lorawan',
      rssi: -97,
      snr: 6.2,
      gateways: 2,
      spreadingFactor: 9,
    });
  });

  it('lit le RSSI cellulaire et tolère les envois sans métadonnées', () => {
    expect(summarizeSignal({ protocol: 'cellular', rssi: -71 })).toMatchObject({
      rssi: -71,
    });
    expect(summarizeSignal({ protocol: 'mqtt' })).toMatchObject({
      protocol: 'mqtt',
      rssi: null,
    });
    expect(summarizeSignal(null)).toBeNull();
  });
});
