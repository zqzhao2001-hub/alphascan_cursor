/** GeckoTerminal network helpers (safe for client + server). */

export const GT_NETWORK: Record<string, string> = {
  solana: "solana",
  sol: "solana",
  ethereum: "eth",
  eth: "eth",
  bsc: "bsc",
  base: "base",
  arbitrum: "arbitrum",
  polygon: "polygon_pos",
  "polygon-pos": "polygon_pos",
  avalanche: "avax",
  avax: "avax",
  optimism: "optimism",
  blast: "blast",
  scroll: "scroll",
  linea: "linea",
  sui: "sui-network",
  ton: "ton",
};

export function resolveGtNetwork(chain: string, dexChainId?: string | null): string | null {
  const a = chain?.toLowerCase();
  const b = dexChainId?.toLowerCase();
  return (b && GT_NETWORK[b]) || (a && GT_NETWORK[a]) || null;
}

export function buildEmbedUrl(network: string, poolAddress: string): string {
  return `https://www.geckoterminal.com/${network}/pools/${poolAddress}?embed=1&info=0&swaps=0&grayscale=0&light_chart=1&chart_type=price&resolution=15m`;
}
