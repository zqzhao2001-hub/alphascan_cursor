const BASE = "https://api.etherscan.io/v2/api";

function getEtherscanKey(): string {
  return process.env.ETHERSCAN_API_KEY || "";
}

const CHAIN_IDS: Record<string, number> = {
  ethereum: 1,
  bsc: 56,
  base: 8453,
};

export interface EtherscanContractInfo {
  isVerified: boolean;
  contractName: string;
  isProxy: boolean;
}

export interface EtherscanTokenInfo {
  totalSupply: string;
  decimals: string;
  tokenName: string;
  symbol: string;
}

export interface EtherscanEnrichedData {
  contract: EtherscanContractInfo | null;
  token: EtherscanTokenInfo | null;
  topHolders: Array<{ address: string; balance: string; percent: number }>;
  holderCount: number;
}

async function etherscanGet(chainId: number, params: Record<string, string>): Promise<unknown> {
  const key = getEtherscanKey();
  if (!key) return null;
  const qs = new URLSearchParams({ chainid: chainId.toString(), apikey: key, ...params });
  const res = await fetch(`${BASE}?${qs}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) return null;
  const json = await res.json();
  if (json.status === "0" && json.message === "NOTOK") return null;
  return json.result;
}

export async function fetchContractSource(address: string, chain: string): Promise<EtherscanContractInfo | null> {
  const chainId = CHAIN_IDS[chain];
  if (!chainId) return null;
  try {
    const result = await etherscanGet(chainId, { module: "contract", action: "getsourcecode", address });
    if (!result || !Array.isArray(result) || result.length === 0) return null;
    const item = result[0];
    return {
      isVerified: !!item.SourceCode && item.SourceCode !== "",
      contractName: item.ContractName || "",
      isProxy: item.Proxy === "1" || !!item.Implementation,
    };
  } catch {
    return null;
  }
}

export async function fetchTokenInfo(address: string, chain: string): Promise<EtherscanTokenInfo | null> {
  const chainId = CHAIN_IDS[chain];
  if (!chainId) return null;
  try {
    const result = await etherscanGet(chainId, { module: "token", action: "tokeninfo", contractaddress: address });
    if (!result || (Array.isArray(result) && result.length === 0)) return null;
    const item = Array.isArray(result) ? result[0] : result;
    return {
      totalSupply: item.totalSupply || "0",
      decimals: item.divisor || item.decimals || "18",
      tokenName: item.tokenName || item.name || "",
      symbol: item.symbol || "",
    };
  } catch {
    return null;
  }
}

export async function fetchTopTokenHolders(
  address: string,
  chain: string
): Promise<Array<{ address: string; balance: string; percent: number }>> {
  const chainId = CHAIN_IDS[chain];
  if (!chainId) return [];
  try {
    const result = await etherscanGet(chainId, { module: "token", action: "tokenholderlist", contractaddress: address, page: "1", offset: "10" });
    if (!result || !Array.isArray(result)) return [];
    const totalSupply = result.reduce((sum: number, h: { TokenHolderQuantity?: string }) => {
      return sum + parseFloat(h.TokenHolderQuantity || "0");
    }, 0);
    return result.map((h: { TokenHolderAddress?: string; TokenHolderQuantity?: string }) => ({
      address: h.TokenHolderAddress || "",
      balance: h.TokenHolderQuantity || "0",
      percent: totalSupply > 0 ? (parseFloat(h.TokenHolderQuantity || "0") / totalSupply) * 100 : 0,
    }));
  } catch {
    return [];
  }
}

export async function fetchEtherscanData(address: string, chain: string): Promise<EtherscanEnrichedData | null> {
  if (!getEtherscanKey()) return null;
  if (!CHAIN_IDS[chain]) return null;

  const [contract, token, topHolders] = await Promise.all([
    fetchContractSource(address, chain),
    fetchTokenInfo(address, chain),
    fetchTopTokenHolders(address, chain),
  ]);

  const top10Pct = topHolders.reduce((sum, h) => sum + h.percent, 0);

  return {
    contract,
    token,
    topHolders,
    holderCount: 0,
  };
}
