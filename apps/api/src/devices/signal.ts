/** Qualité de réception du dernier message, quel que soit le protocole. */
export interface SignalSummary {
  protocol: string;
  /** Meilleur RSSI reçu (dBm). */
  rssi: number | null;
  /** Meilleur SNR reçu (dB), LoRaWAN seulement. */
  snr: number | null;
  /** Nombre de passerelles qui ont reçu la trame (LoRaWAN). */
  gateways: number | null;
  spreadingFactor: number | null;
}

interface TransportLike {
  protocol?: string;
  rssi?: number;
  spreadingFactor?: number;
  gateways?: Array<{ rssi?: number; snr?: number }>;
}

const best = (values: Array<number | undefined>): number | null => {
  const known = values.filter((v): v is number => typeof v === 'number');
  return known.length ? Math.max(...known) : null;
};

export function summarizeSignal(transport: unknown): SignalSummary | null {
  if (!transport || typeof transport !== 'object') return null;
  const t = transport as TransportLike;
  if (t.protocol === 'lorawan') {
    const gws = t.gateways ?? [];
    return {
      protocol: 'lorawan',
      rssi: best(gws.map((g) => g.rssi)),
      snr: best(gws.map((g) => g.snr)),
      gateways: gws.length,
      spreadingFactor: t.spreadingFactor ?? null,
    };
  }
  return {
    protocol: t.protocol ?? 'inconnu',
    rssi: typeof t.rssi === 'number' ? t.rssi : null,
    snr: null,
    gateways: null,
    spreadingFactor: null,
  };
}
