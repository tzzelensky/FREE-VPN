import { handle } from "../client";

export type OpenFluxCarrierType = "cupsonline" | "vyandex" | "mailru" | "direct";
export type OpenFluxMode = "l3" | "l4";

export type OpenFluxClientLiveState = "free" | "in_use" | "unknown";

export type OpenFluxChannelLiveStatusDto = {
  unit_active: boolean;
  client_state: OpenFluxClientLiveState;
  client_connected: boolean;
  last_session_at?: string | null;
  last_session_transport?: string | null;
};

export type OpenFluxChannelDto = {
  id: string;
  server_id: number;
  channel_name: string;
  carrier_type: OpenFluxCarrierType;
  carrier_url: string;
  direct_port: number;
  mode: OpenFluxMode;
  key: string;
  status: "active" | "inactive" | "error";
  share_link: string;
  qr_svg?: string;
  created_at: string;
  updated_at: string;
  last_error?: string | null;
  is_rescue?: boolean;
  live?: OpenFluxChannelLiveStatusDto;
};

export type OpenFluxDeployRequestDto = {
  server_id: number;
  channel_name?: string;
  carrier_type: OpenFluxCarrierType;
  carrier_url?: string;
  mode?: OpenFluxMode;
  direct_port?: number;
  is_rescue?: boolean;
};

export type OpenFluxClientPayloadDto = {
  ok: boolean;
  available: boolean;
  message?: string;
  channel?: {
    id: string;
    name: string;
    carrier_type: OpenFluxCarrierType;
    mode: OpenFluxMode;
    share_link: string;
    qr_svg?: string;
  };
  apps: {
    androidApk: string;
    androidMain: string;
    iosTestFlight: string;
    desktop: string;
  };
  instructions?: {
    title: string;
    steps: string[];
  };
};

export async function listOpenFluxChannels(
  serverId?: number,
): Promise<{ ok: boolean; channels: OpenFluxChannelDto[] }> {
  const q = serverId != null ? `?server_id=${serverId}` : "";
  const res = await fetch(`/api/openflux/channels${q}`, { credentials: "include" });
  return handle(res);
}

export async function deployOpenFluxChannel(
  req: OpenFluxDeployRequestDto,
  onLog?: (line: string) => void,
): Promise<{ ok: boolean; channel: OpenFluxChannelDto; logs?: string[] }> {
  if (onLog && typeof window !== "undefined" && window.ReadableStream) {
    const res = await fetch("/api/openflux/deploy?stream=1", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/x-ndjson",
      },
      body: JSON.stringify(req),
      credentials: "include",
    });

    if (!res.ok) {
      return handle(res);
    }

    const reader = res.body?.getReader();
    if (!reader) {
      return handle(res);
    }

    const decoder = new TextDecoder();
    let buffer = "";
    let finalChannel: OpenFluxChannelDto | null = null;
    let errorMessage: string | null = null;
    const allLogs: string[] = [];

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line) as {
            type: string;
            message?: string;
            channel?: OpenFluxChannelDto;
            error?: string;
            ok?: boolean;
          };
          if (parsed.type === "log" && parsed.message) {
            allLogs.push(parsed.message);
            onLog(parsed.message);
          } else if (parsed.type === "done" && parsed.channel) {
            finalChannel = parsed.channel;
          } else if (parsed.type === "error" && parsed.error) {
            errorMessage = parsed.error;
          }
        } catch {
          // ignore malformed NDJSON line
        }
      }
    }

    if (errorMessage) {
      throw new Error(errorMessage);
    }
    if (!finalChannel) {
      throw new Error("Канал не был получен от сервера");
    }
    return { ok: true, channel: finalChannel, logs: allLogs };
  }

  const res = await fetch("/api/openflux/deploy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
    credentials: "include",
  });
  return handle(res);
}

export async function toggleOpenFluxChannel(
  id: string,
): Promise<{ ok: boolean; channel: OpenFluxChannelDto }> {
  const res = await fetch(`/api/openflux/channels/${id}/toggle`, {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export async function deleteOpenFluxChannel(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/openflux/channels/${id}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function fetchOpenFluxClientPayload(opts?: {
  initData?: string;
  subToken?: string;
}): Promise<OpenFluxClientPayloadDto> {
  const params = new URLSearchParams();
  const tgInitData =
    opts?.initData ??
    (typeof window !== "undefined"
      ? String((window as any).Telegram?.WebApp?.initData ?? "").trim()
      : "");
  if (tgInitData) {
    params.set("init_data", tgInitData);
  }
  if (opts?.subToken) {
    params.set("sub_token", opts.subToken);
  }
  const qs = params.toString();
  const path = qs
    ? `/api/openflux/client-payload?${qs}`
    : `/api/openflux/client-payload`;
  const res = await fetch(path, { credentials: "include" });
  return handle(res);
}

export type OpenFluxAiConfigResultDto = {
  ok: boolean;
  config?: any;
  share_link?: string;
  qr_svg?: string;
  explanation?: string;
  recommendation?: string;
  model_used?: string;
  source?: "deepseek" | "canonical_engine";
  error?: string;
};

export async function generateOpenFluxAiConfig(params: {
  prompt?: string;
  server_id?: number;
  carrier_type?: OpenFluxCarrierType;
  mode?: OpenFluxMode;
}): Promise<OpenFluxAiConfigResultDto> {
  const res = await fetch("/api/openflux/generate-ai-config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(params),
  });
  return handle(res);
}

// ---------------------------------------------------------------------------
// Bot Hunter (Auto-Search TG Bots with Trials)
// ---------------------------------------------------------------------------

