import { NextRequest } from "next/server";
import type { TokenReport } from "@/lib/types";

export async function POST(req: NextRequest) {
  const { report, messages, question } = (await req.json()) as {
    report: TokenReport;
    messages: Array<{ role: string; content: string }>;
    question: string;
  };

  const apiKey = process.env.OPENAI_API_KEY;
  const baseUrl = process.env.LLM_BASE_URL || "https://api.openai.com/v1";
  const model = process.env.LLM_CHAT_MODEL || "claude-sonnet-4-6";

  if (!apiKey || apiKey === "sk-your-key-here") {
    return new Response(
      "追问功能需要配置 API Key。请参考上方规则引擎评分自行判断。",
      { headers: { "Content-Type": "text/plain" } }
    );
  }

  const dims = report.dimensions;
  const context = `当前代币报告上下文：
代币: ${report.symbol} (${report.name}) | 链: ${report.chain}
总判决: ${report.overallVerdict} (${report.overallScore}/100)
一票否决: ${report.veto.vetoed ? report.veto.reasons.join("；") : "无"}
合约安全: ${dims.contractSecurity.score}/100 - ${dims.contractSecurity.details.join("、")}
筹码结构: ${dims.tokenDistribution.score}/100 - ${dims.tokenDistribution.details.join("、")}
流动性: ${dims.liquidityHealth.score}/100 - ${dims.liquidityHealth.details.join("、")}
聪明钱: ${dims.smartMoney.score}/100 - ${dims.smartMoney.details.join("、")}
叙事热度: ${dims.narrative.score}/100 - ${dims.narrative.details.join("、")}`;

  const systemPrompt = `你是 AlphaScan AI 分析师。用户正在查看一个代币的评估报告，现在向你追问。

${context}

规则：
- 基于上述数据回答，不编造数据
- 如果问题超出已有数据范围，明确说"该信息需要更多数据源（如链上钱包追踪），当前无法判断"
- 语气简洁犀利，2-4 句话回答
- 不给投资建议，不说"建议买入"
- 用中文回答`;

  const chatMessages = [
    { role: "system" as const, content: systemPrompt },
    ...messages.slice(-8).map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    })),
    { role: "user" as const, content: question },
  ];

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: chatMessages,
        max_tokens: 300,
        temperature: 0.7,
      }),
    });

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content || "无法生成回答";
    return new Response(content, { headers: { "Content-Type": "text/plain" } });
  } catch {
    return new Response("回答生成失败，请重试。", { headers: { "Content-Type": "text/plain" } });
  }
}
