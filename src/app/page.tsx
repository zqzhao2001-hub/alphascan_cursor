"use client";

import { useRef, useState, useCallback, useEffect } from "react";
import HomeSections from "./HomeSections";

interface SearchResult {
  symbol: string;
  name: string;
  chain: string;
  address: string | null;
  price: number | null;
  liquidity: number | null;
  venue: "cex" | "dex";
  isBStock: boolean;
}

function detectAddressType(address: string): "solana" | "evm" | null {
  if (/^0x[a-fA-F0-9]{40}$/.test(address)) return "evm";
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return "solana";
  return null;
}

const DEXSCREENER_CHAIN_MAP: Record<string, string> = {
  ethereum: "ethereum",
  bsc: "bsc",
  base: "base",
  arbitrum: "ethereum",
  optimism: "ethereum",
  polygon: "ethereum",
  avalanche: "ethereum",
  pulsechain: "ethereum",
};

/** Shared pointer cache so eyes can aim even before each Eye mounts its own listener. */
const pointer = { x: 0, y: 0, has: false };
if (typeof window !== "undefined") {
  const track = (e: PointerEvent | MouseEvent) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.has = true;
  };
  window.addEventListener("pointermove", track, { passive: true, capture: true });
  window.addEventListener("mousemove", track, { passive: true, capture: true });
}

function pupilTargetForEye(el: HTMLElement) {
  if (!pointer.has) return { x: 0, y: 0 };
  const rect = el.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = pointer.x - cx;
  const dy = pointer.y - cy;
  const angle = Math.atan2(dy, dx);
  const maxX = rect.width * 0.22;
  const maxY = rect.height * 0.22;
  const dist = Math.min(1, Math.hypot(dx, dy) / 320);
  return {
    x: Math.cos(angle) * maxX * dist,
    y: Math.sin(angle) * maxY * dist,
  };
}

export default function Home() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [chain, setChain] = useState("solana");
  const [loading, setLoading] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [searching, setSearching] = useState(false);
  const [eyeMood, setEyeMood] = useState<"awake" | "dozing" | "drowsy" | "waking">("awake");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const eyeMoodRef = useRef(eyeMood);
  eyeMoodRef.current = eyeMood;

  const detectEvmChain = useCallback(async (address: string) => {
    setDetecting(true);
    try {
      const res = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${address}`);
      const data = await res.json();
      const pairs = data?.pairs;
      if (pairs && pairs.length > 0) {
        const sorted = pairs.sort(
          (a: { liquidity?: { usd?: number } }, b: { liquidity?: { usd?: number } }) =>
            (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0)
        );
        const topChain = sorted[0].chainId as string;
        const mapped = DEXSCREENER_CHAIN_MAP[topChain] || topChain;
        if (["ethereum", "bsc", "base"].includes(mapped)) {
          setChain(mapped);
        }
      }
    } catch { /* ignore */ }
    setDetecting(false);
  }, []);

  function handleInputChange() {
    const value = inputRef.current?.value?.trim() || "";
    const type = detectAddressType(value);

    if (type === "solana") {
      setChain("solana");
      setShowDropdown(false);
      setSearchResults([]);
      return;
    }
    if (type === "evm") {
      setChain("ethereum");
      detectEvmChain(value);
      setShowDropdown(false);
      setSearchResults([]);
      return;
    }

    // Not an address — treat as name/symbol search
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (value.length < 2) {
      setShowDropdown(false);
      setSearchResults([]);
      return;
    }

    debounceRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(value)}`);
        const data = await res.json();
        setSearchResults(data.results || []);
        setShowDropdown(true);
      } catch {
        setSearchResults([]);
      }
      setSearching(false);
    }, 400);
  }

  function handleSelectResult(result: SearchResult) {
    setShowDropdown(false);
    setLoading(true);
    if (result.venue === "cex" && !result.address) {
      window.location.href = `/report/cex/${encodeURIComponent(result.symbol)}`;
    } else if (result.address) {
      window.location.href = `/report/${encodeURIComponent(result.address)}?chain=${result.chain}`;
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const value = inputRef.current?.value?.trim();
    if (!value) return;
    setLoading(true);
    const type = detectAddressType(value);
    if (type) {
      window.location.href = `/report/${encodeURIComponent(value)}?chain=${chain}`;
    } else {
      // Name search: if single result, go directly; otherwise show dropdown
      if (searchResults.length === 1) {
        handleSelectResult(searchResults[0]);
      } else if (searchResults.length > 1) {
        setShowDropdown(true);
        setLoading(false);
      } else {
        // Trigger search
        setLoading(false);
      }
    }
  }

  // Close dropdown on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      const target = e.target as HTMLElement;
      if (!target.closest(".search-container")) setShowDropdown(false);
    }
    document.addEventListener("click", handleClick);
    return () => document.removeEventListener("click", handleClick);
  }, []);

  // Idle: awake → dozing (slow) → drowsy. Activity while drowsy → waking sequence.
  useEffect(() => {
    let idleTimer: ReturnType<typeof setTimeout>;
    let dozeTimer: ReturnType<typeof setTimeout>;
    let wakeTimer: ReturnType<typeof setTimeout>;

    const scheduleIdle = () => {
      clearTimeout(idleTimer);
      clearTimeout(dozeTimer);
      idleTimer = setTimeout(() => {
        if (eyeMoodRef.current !== "awake") return;
        setEyeMood("dozing");
        dozeTimer = setTimeout(() => {
          if (eyeMoodRef.current === "dozing") setEyeMood("drowsy");
        }, 1800);
      }, 8000);
    };

    const onActivity = () => {
      const mood = eyeMoodRef.current;
      if (mood === "drowsy" || mood === "dozing") {
        // Both full-asleep and falling-asleep wake via the same soft sequence
        setEyeMood("waking");
        clearTimeout(wakeTimer);
        clearTimeout(dozeTimer);
        wakeTimer = setTimeout(() => {
          setEyeMood("awake");
          scheduleIdle();
        }, 1700);
        return;
      }
      if (mood === "waking") return;
      scheduleIdle();
    };

    const events: Array<keyof WindowEventMap> = ["mousemove", "mousedown", "keydown", "scroll", "touchstart"];
    events.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true }));
    scheduleIdle();
    return () => {
      clearTimeout(idleTimer);
      clearTimeout(dozeTimer);
      clearTimeout(wakeTimer);
      events.forEach((ev) => window.removeEventListener(ev, onActivity));
    };
  }, []);

  return (
    <>
    {/* 扣掉 layout 导航栏高度(~4rem)，否则底部会顶出首屏 */}
    <div className="relative overflow-hidden flex flex-col h-[calc(100dvh-4rem)]">
      {/* Scattered sticker pills, à la the reference */}
      <FloatingPill className="left-[6%] top-[90px] md:top-[130px]" rot={-8} delay={0.5} floatDur={5.2}>
        链上安检
      </FloatingPill>
      <FloatingPill className="right-[9%] top-[70px] md:top-[110px]" rot={7} delay={0.62} floatDur={4.6}>
        AI 解读
      </FloatingPill>
      <FloatingPill className="left-[6%] top-[215px] md:top-[270px]" rot={5} delay={0.74} floatDur={5.6}>
        3秒出结论
      </FloatingPill>
      <FloatingPill className="right-[8%] top-[200px] md:top-[255px]" rot={-6} delay={0.86} floatDur={4.9}>
        七维评分
      </FloatingPill>

      {/* Hero headline */}
      <div className="relative z-10 text-center pt-10 md:pt-14 pb-4 px-4">
        <h1 className="font-display font-light leading-[1.1] text-ink text-[14vw] md:text-[5.5rem]">
          <span className="block anim-rise" style={{ animationDelay: "0.05s" }}>这个币</span>
          <span className="block anim-rise" style={{ animationDelay: "0.18s" }}>
            能<span className="italic">冲</span>吗
          </span>
        </h1>
        <p className="font-sub font-medium text-base md:text-xl mt-3 md:mt-4 text-ink/80 anim-rise" style={{ animationDelay: "0.34s" }}>
          <span className="block">别信喊单，信数据</span>
          <span className="block mt-1 text-sm md:text-base text-ink/70">AI 3 秒七维尽调 · 专业的事别靠感觉</span>
        </p>
      </div>

      {/* Big mascot eyes over the lime dome — clipped so only the top arc shows */}
      <div className="relative flex-1 min-h-[200px] overflow-hidden">
        <div
          className="absolute left-1/2 top-2 w-[150vw] md:w-[1000px] aspect-square rounded-full bg-lime anim-circle"
          style={{ zIndex: 1, animationDelay: "0.3s" }}
        />
        {/* Eyes absolutely pinned near the arc top so they aren't clipped by short flex height */}
        <div className="absolute inset-x-0 top-[22%] z-10 flex justify-center gap-6 md:gap-10 pointer-events-none">
          <Eye blinkDelay={0} mood={eyeMood} />
          <Eye blinkDelay={0.15} mood={eyeMood} />
        </div>
      </div>

      {/* Search card — 高度约为原来的 3/4，内容必须落在首屏内 */}
      <div className="relative z-20 bg-lime py-4 md:py-5 shrink-0">
        <form onSubmit={handleSubmit} className="w-full max-w-xl mx-auto px-5 space-y-2 anim-rise" style={{ animationDelay: "0.5s" }}>
          <div className="relative search-container">
            <input
              ref={inputRef}
              type="text"
              placeholder="输入合约地址或代币名字…"
              onChange={handleInputChange}
              onFocus={() => searchResults.length > 0 && setShowDropdown(true)}
              className="w-full bg-cream border-2 border-ink rounded-full px-5 py-2.5 text-sm font-medium placeholder:text-ink/40 focus:outline-none focus:shadow-[3px_3px_0_var(--ink)] transition-shadow"
            />
            {searching && (
              <span className="absolute right-4 top-4 text-xs text-ink/50">搜索中…</span>
            )}

            {showDropdown && searchResults.length > 0 && (
              <div className="absolute z-50 w-full mt-2 bg-cream border-2 border-ink rounded-2xl shadow-[3px_3px_0_var(--ink)] max-h-80 overflow-y-auto">
                {searchResults.map((r, i) => (
                  <button
                    key={`${r.symbol}-${r.chain}-${i}`}
                    type="button"
                    onClick={() => handleSelectResult(r)}
                    className="w-full text-left px-4 py-2.5 hover:bg-lime border-b border-ink/10 last:border-0 flex items-center gap-3 transition-colors"
                    style={{ animation: `row-in 0.3s ease-out ${Math.min(i * 0.04, 0.3)}s both` }}
                  >
                    <div className="flex-1 min-w-0">
                      <span className="text-sm font-semibold text-ink">{r.symbol}</span>
                      <span className="text-xs text-ink/50 ml-2 truncate">{r.name}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {r.isBStock && (
                        <span className="text-[10px] border border-ink rounded-full px-1.5 py-0.5 font-medium">bStock</span>
                      )}
                      <span className="text-[10px] text-ink/50 uppercase">{r.chain}</span>
                      {r.price && (
                        <span className="text-xs text-ink/70">${r.price > 1 ? r.price.toFixed(2) : r.price.toPrecision(4)}</span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex gap-3">
            <select
              value={chain}
              onChange={(e) => setChain(e.target.value)}
              className="bg-cream border-2 border-ink rounded-full px-4 py-2 text-sm font-medium focus:outline-none"
            >
              <option value="solana">Solana</option>
              <option value="ethereum">Ethereum</option>
              <option value="bsc">BSC</option>
              <option value="base">Base</option>
            </select>
            {detecting && <span className="text-xs text-ink/60 self-center">识别链中…</span>}
            <button
              type="submit"
              disabled={loading || detecting}
              className="flex-1 bg-ink text-lime font-semibold rounded-full px-4 py-2 text-sm uppercase tracking-wide hover:-translate-y-0.5 active:translate-y-0 transition-transform disabled:opacity-40 border-2 border-ink"
            >
              {loading ? (
                <span className="inline-flex items-center justify-center gap-1">
                  分析中
                  <span className="inline-flex gap-0.5 ml-1">
                    <span className="w-1 h-1 rounded-full bg-lime" style={{ animation: "dot-bounce 1.2s 0s infinite" }} />
                    <span className="w-1 h-1 rounded-full bg-lime" style={{ animation: "dot-bounce 1.2s 0.15s infinite" }} />
                    <span className="w-1 h-1 rounded-full bg-lime" style={{ animation: "dot-bounce 1.2s 0.3s infinite" }} />
                  </span>
                </span>
              ) : (
                "开始分析"
              )}
            </button>
          </div>
          <p className="text-[11px] text-ink/60 text-center">
            支持合约地址 + 名字/符号搜索，自动识别链和交易所 · 不构成投资建议
          </p>
        </form>
      </div>

    </div>
    <HomeSections />
    </>
  );
}

function FloatingPill({
  children,
  className,
  rot,
  delay,
  floatDur,
}: {
  children: React.ReactNode;
  className: string;
  rot: number;
  delay: number;
  floatDur: number;
}) {
  // Outer element: entrance pop (scale+rotate settle), then a gentle float loop
  // kicks in after the pop finishes. Rotation is carried via the --rot var so
  // both keyframes keep the sticker tilt.
  return (
    <span
      className={`pill absolute z-30 inline-flex px-4 py-2 text-sm uppercase tracking-wide anim-pop hover:scale-110 hover:shadow-[4px_6px_0_rgba(18,18,15,0.9)] transition-transform duration-300 ${className}`}
      style={
        {
          "--rot": `${rot}deg`,
          animationDelay: `${delay}s`,
          // Chain: pop once, then infinite float (both share the --rot tilt)
          animation: `sticker-pop 0.6s cubic-bezier(0.34,1.56,0.64,1) ${delay}s forwards, tag-float ${floatDur}s ease-in-out ${delay + 0.7}s infinite`,
        } as React.CSSProperties
      }
    >
      {children}
    </span>
  );
}

function Eye({
  blinkDelay = 0,
  mood = "awake",
}: {
  blinkDelay?: number;
  mood?: "awake" | "dozing" | "drowsy" | "waking";
}) {
  const eyeRef = useRef<HTMLDivElement>(null);
  const pupilRef = useRef<HTMLDivElement>(null);
  const current = useRef({ x: 0, y: 0 });
  const moodRef = useRef(mood);
  const drowsyPhase = useRef(Math.random() * Math.PI * 2);
  const [startle, setStartle] = useState(false);
  const prevMoodRef = useRef(mood);
  moodRef.current = mood;

  // Trigger startle once when entering waking; clear after it finishes so
  // removing the animation doesn't snap the eye transform.
  useEffect(() => {
    if (prevMoodRef.current === mood) return;
    const prev = prevMoodRef.current;
    prevMoodRef.current = mood;
    if (mood === "waking" && (prev === "drowsy" || prev === "dozing")) {
      setStartle(true);
      const t = setTimeout(() => setStartle(false), 1700);
      return () => clearTimeout(t);
    }
  }, [mood]);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const el = eyeRef.current;
      const pupil = pupilRef.current;
      const m = moodRef.current;
      if (!pupil) {
        raf = requestAnimationFrame(tick);
        return;
      }

      // Desired pupil pose for this mood — always lerp toward it (never teleport)
      let desireX = 0;
      let desireY = 0;
      let ease = 0.1;

      if (m === "awake" || m === "waking") {
        const target = el ? pupilTargetForEye(el) : { x: 0, y: 0 };
        desireX = target.x;
        desireY = target.y;
        // waking eases a bit slower so droop → mouse reads as a soft wake-up
        ease = m === "waking" ? 0.07 : pointer.has ? 0.14 : 0.08;
      } else if (m === "dozing") {
        desireX = 0;
        desireY = 14;
        ease = 0.055; // ~1.5–2s to settle from a far mouse look
      } else if (m === "drowsy") {
        drowsyPhase.current += 0.016;
        const p = drowsyPhase.current;
        desireX = Math.sin(p * 0.7) * 5;
        desireY = 14 + Math.sin(p * 0.55) * 2.5;
        ease = 0.08;
      }

      const nextX = current.current.x + (desireX - current.current.x) * ease;
      const nextY = current.current.y + (desireY - current.current.y) * ease;
      current.current.x = nextX;
      current.current.y = nextY;
      pupil.style.transform = `translate(${nextX.toFixed(2)}px, ${nextY.toFixed(2)}px)`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const lidStyle: React.CSSProperties =
    mood === "drowsy"
      ? {
          transform: "scaleY(0.6)",
          animation: "drowse-lid 3.6s ease-in-out infinite",
          transition: "transform 0.8s ease-out",
        }
      : mood === "dozing"
        ? { animation: "doze-lid 1.8s ease-in-out both" }
        : mood === "waking"
          ? { animation: "wake-lid 1.7s ease-in-out both" }
          : {
              transform: "scaleY(0)",
              animation: `blink 6s ${blinkDelay}s ease-in-out infinite`,
              transition: "transform 0.85s ease-out",
            };

  return (
    <div
      ref={eyeRef}
      className="relative bg-white rounded-full w-[9vw] h-[13.5vw] md:w-16 md:h-24 flex items-center justify-center overflow-hidden pointer-events-auto"
      style={
        startle
          ? { animation: "eye-startle 1.7s cubic-bezier(0.34, 1.2, 0.64, 1) both" }
          : { transform: "scale(1)" }
      }
    >
      <div
        ref={pupilRef}
        className="eye-pupil bg-ink rounded-full w-[3.5vw] h-[3.5vw] md:w-6 md:h-6"
        style={{ transition: "none" }}
      />
      <div className="eye-lid absolute inset-0 bg-cream origin-top" style={lidStyle} />
    </div>
  );
}
