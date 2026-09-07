import { NextRequest, NextResponse } from "next/server";
import { analyzeKline, formatKlineForPrompt } from "@/lib/kline-analyze";
import type { DexScreenerPair, TokenReport } from "@/lib/types";

export interface KlineAiResult {
  oneLiner: string;
  stage: string;
  traditionalTake: string;
  cryptoTake: string;
  watchpoints: string[];
  ifEnter: string;
}

function fallbackAi(summary: string, stage: string, bullets: string[]): KlineAiResult {
  return {
    oneLiner: summary.slice(0, 24) || "盘面数据有限，谨慎观察",
    stage,
    traditionalTake: bullets.find((b) => b.includes("趋势") || b.includes("RSI") || b.includes("MACD")) || "传统指标信号不强或数据不足",
    cryptoTake: bullets.find((b) => b.includes("流动性") || b.includes("买卖") || b.includes("周转") || b.includes("市值")) || "链上盘口需结合池子深度判断",
    watchpoints: bullets.slice(0, 3),
    ifEnter: "若仍要参与：小仓、设好滑点与止损，避免追短时插针",
  };
}

async function narrateWithLlm(promptBlock: string, stage: string, bullets: string[]): Promise<KlineAiResult> {
  const apiKey = process.env.OPENAI_API_KEY;
  const baseUrl = process.env.LLM_BASE_URL || "https://api.openai.com/v1";
  const model = process.env.LLM_INTERPRET_MODEL || "deepseek-v4-pro";
  if (!apiKey || apiKey === "sk-your-key-here") {
    return fallbackAi(bullets[0] || stage, stage, bullets);
  }

  const system = `你是 AlphaScan 的短线盘面分析师。基于给定的 K 线指标做解读。
只输出 JSON：
{
  "oneLiner": "18字内盘面判决",
  "stage": "趋势阶段短词",
  "traditionalTake": "传统指标一句话",
  "cryptoTake": "加密盘口一句话",
  "watchpoints": ["关注点1", "关注点2"],
  "ifEnter": "若决定参与的风控一句"
}
规则：不说买入/卖出建议；不编造未提供的数字；watchpoints最多3条。`;

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.3,
        messages: [
          { role: "system", content: system },
          { role: "user", content: promptBlock },
        ],
      }),
    });
    if (!res.ok) return fallbackAi(bullets[0] || stage, stage, bullets);
    const json = await res.json();
    const text = json?.choices?.[0]?.message?.content || "";
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return fallbackAi(bullets[0] || stage, stage, bullets);
    const parsed = JSON.parse(m[0]) as KlineAiResult;
    return {
      oneLiner: parsed.oneLiner || stage,
      stage: parsed.stage || stage,
      traditionalTake: parsed.traditionalTake || "",
      cryptoTake: parsed.cryptoTake || "",
      watchpoints: Array.isArray(parsed.watchpoints) ? parsed.watchpoints.slice(0, 3) : bullets.slice(0, 3),
      ifEnter: parsed.ifEnter || fallbackAi("", stage, bullets).ifEnter,
    };
  } catch {
    return fallbackAi(bullets[0] || stage, stage, bullets);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const report = body.report as TokenReport | undefined;
    const chain = (body.chain || report?.chain || "solana") as string;
    const pair = (body.pair || report?.rawData?.dexscreener || null) as DexScreenerPair | null;
    const marketCap =
      report?.rawData?.coingecko?.marketCapUsd ??
      (pair as DexScreenerPair | null)?.marketCap ??
      null;

    const analysis = await analyzeKline({ chain, pair, marketCap });
    if (!analysis) {
      return NextResponse.json(
        { error: "无法获取 K 线数据（缺交易对或网络不支持）" },
        { status: 404 }
      );
    }

    const ai = await narrateWithLlm(formatKlineForPrompt(analysis), analysis.stage, analysis.bullets);
    return NextResponse.json({ analysis, ai });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
