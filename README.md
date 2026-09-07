# AlphaScan AI — Web3 代币决策助手

粘贴代币地址，规则引擎 + LLM 多维评估，1.5 秒出判决。

## 架构

```
用户输入地址
    ↓
并行调用 GoPlus + DEXScreener（免费 API）
    ↓
规则引擎五维打分（确定性代码，毫秒级，零幻觉）
  ├─ 一票否决：蜜罐 / 可增发 / LP 未锁 / 卖税>10%
  └─ 加权评分：合约安全 / 筹码结构 / 流动性 / 聪明钱 / 叙事
    ↓
总判决灯（红/黄/绿）+ 雷达图  ← 1.5s 内展示
    ↓
LLM 大白话解读（流式输出）    ← 2-8s 逐字浮现
```

评分绝不由 LLM 生成。AI 只负责翻译和叙事点评。

## 本地运行

```bash
npm install
npm run dev
```

打开 http://localhost:3000

## 环境变量（可选）

复制 `.env.example` 为 `.env.local`：

- `OPENAI_API_KEY`：填入后启用 LLM 流式解读。不填则使用规则引擎兜底文案。

## MVP 覆盖

- [x] Solana / ETH / BSC / Base 四链查询
- [x] 五维评分 + 一票否决
- [x] GoPlus + DEXScreener 数据聚合
- [x] 60s 缓存（同地址重复查询不重复调 API）
- [x] 评分自动存档（战绩页）
- [x] LLM 解读（有 key 则流式，无 key 则兜底）
- [ ] 战绩周报公示（V1）
- [ ] TG Bot 异动推送（V1）
- [ ] 订阅付费（V2）

## 免责声明

本工具仅展示规则引擎自动分析结果，不构成任何投资建议 (NFA)。
