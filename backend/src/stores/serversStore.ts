export type ServerSubscriptionCoverage = {
  in_all_subscriptions: boolean;
  users_total: number;
  users_missing: number;
};

export type ServerDeployState = {
  deployed: boolean;
  inSubscriptions: boolean;
  port: number;
};

/**
 * Вспомогательный модуль домена серверов.
 */
export function isServerInSubscriptions(server: {
  vless_deployed: number;
  vless_in_subscriptions: number;
}): boolean {
  return server.vless_deployed === 1 && server.vless_in_subscriptions === 1;
}

export function isHysteriaInSubscriptions(server: {
  hysteria2_deployed: number;
  hysteria2_in_subscriptions: number;
}): boolean {
  return server.hysteria2_deployed === 1 && server.hysteria2_in_subscriptions === 1;
}
