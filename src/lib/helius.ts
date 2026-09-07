function getHeliusKey(): string { return process.env.HELIUS_API_KEY || ""; }
function getRpcUrl(): string { return `https://mainnet.helius-rpc.com/?api-key=${getHeliusKey()}`; }

export interface HeliusTokenInfo {
  mintAuthority: string | null;
  freezeAuthority: string | null;
  supply: number;
  decimals: number;
  mutable: boolean;
}

export interface HeliusCreatorHistory {
  address: string;
  totalTokensCreated: number;
  ruggedTokens: number;
  recentTxTypes: string[];
}

export async function fetchTokenAsset(address: string): Promise<HeliusTokenInfo | null> {
  if (!getHeliusKey()) return null;
  try {
    const res = await fetch(getRpcUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "alphascan",
        method: "getAsset",
        params: { id: address, displayOptions: { showFungible: true } },
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const result = json?.result;
    if (!result) return null;

    const tokenInfo = result.token_info || {};
    return {
      mintAuthority: tokenInfo.mint_authority || null,
      freezeAuthority: tokenInfo.freeze_authority || null,
      supply: tokenInfo.supply || 0,
      decimals: tokenInfo.decimals || 0,
      mutable: result.mutable ?? true,
    };
  } catch {
    return null;
  }
}

export async function fetchCreatorHistory(creatorAddress: string): Promise<HeliusCreatorHistory | null> {
  if (!getHeliusKey() || !creatorAddress) return null;
  try {
    const url = `https://api.helius.xyz/v0/addresses/${creatorAddress}/transactions?api-key=${getHeliusKey()}&type=TOKEN_MINT&limit=20`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const txs = await res.json();
    if (!Array.isArray(txs)) return null;

    const txTypes = txs.map((t: { type?: string }) => t.type || "UNKNOWN");
    return {
      address: creatorAddress,
      totalTokensCreated: txs.length,
      ruggedTokens: 0,
      recentTxTypes: txTypes.slice(0, 10),
    };
  } catch {
    return null;
  }
}

export interface HeliusEnrichedData {
  mintAuthority: string | null;
  freezeAuthority: string | null;
  mutable: boolean;
  creatorHistory: HeliusCreatorHistory | null;
}

export async function fetchHeliusData(address: string): Promise<HeliusEnrichedData | null> {
  if (!getHeliusKey()) return null;

  const asset = await fetchTokenAsset(address);
  if (!asset) return null;

  let creatorHistory: HeliusCreatorHistory | null = null;
  if (asset.mintAuthority) {
    creatorHistory = await fetchCreatorHistory(asset.mintAuthority);
  }

  return {
    mintAuthority: asset.mintAuthority,
    freezeAuthority: asset.freezeAuthority,
    mutable: asset.mutable,
    creatorHistory,
  };
}
