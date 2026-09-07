"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, Suspense } from "react";

function RedirectContent() {
  const params = useSearchParams();
  const address = params.get("address");
  const chain = params.get("chain") || "solana";

  useEffect(() => {
    if (address) {
      window.location.replace(`/report/${encodeURIComponent(address)}?chain=${chain}`);
    }
  }, [address, chain]);

  if (!address) {
    return <p className="text-ink/50 text-center py-20">缺少地址参数，请从首页输入</p>;
  }

  return <p className="text-ink/50 text-center py-20">跳转中...</p>;
}

export default function ReportRedirect() {
  return (
    <Suspense fallback={<div className="text-center py-20 text-ink/50">跳转中...</div>}>
      <RedirectContent />
    </Suspense>
  );
}
