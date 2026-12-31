export type OpenFluxCarrierType = "cupsonline" | "vyandex" | "mailru" | "direct";

export type OpenFluxMode = "l3" | "l4";

export type OpenFluxTransport = {
  type: string;
  name?: string;
  url?: string;
  priority?: number;
  dial?: string;
};

export type OpenFluxShareConfig = {
  name?: string;
  negotiate?: boolean;
  codec?: "batched" | "legacy";
  secret?: string;
  context?: string;
  mode?: string;
  transports: OpenFluxTransport[];
};

export type OpenFluxChannelStatus = "active" | "inactive" | "error";

export type OpenFluxClientLiveState = "free" | "in_use" | "unknown";

export type OpenFluxChannelLiveStatus = {
  unit_active: boolean;
  client_state: OpenFluxClientLiveState;
  client_connected: boolean;
  last_session_at?: string | null;
  last_session_transport?: string | null;
};

export type OpenFluxChannelRow = {
  id: string;
  server_id: number;
  channel_name: string;
  carrier_type: OpenFluxCarrierType;
  carrier_url: string;
  direct_port: number;
  mode: OpenFluxMode;
  key: string;
  status: OpenFluxChannelStatus;
  share_link: string;
  qr_svg?: string;
  created_at: string;
  updated_at: string;
  last_error?: string | null;
  is_rescue?: boolean;
  /** Live occupancy — filled by status enrichment, not persisted. */
  live?: OpenFluxChannelLiveStatus;
};

export type OpenFluxDeployRequest = {
  server_id: number;
  channel_name?: string;
  carrier_type: OpenFluxCarrierType;
  carrier_url?: string;
  mode?: OpenFluxMode;
  direct_port?: number;
  is_rescue?: boolean;
};

export type OpenFluxStoreFile = {
  channels: OpenFluxChannelRow[];
};
