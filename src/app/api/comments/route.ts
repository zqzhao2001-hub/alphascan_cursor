import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { comments } from "@/lib/db/schema";
import { desc, eq } from "drizzle-orm";

export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address");
  if (!address) {
    return NextResponse.json({ error: "address required" }, { status: 400 });
  }

  const rows = await db
    .select()
    .from(comments)
    .where(eq(comments.address, address.toLowerCase()))
    .orderBy(desc(comments.createdAt))
    .limit(200);

  return NextResponse.json({
    comments: rows.map((r) => ({
      id: String(r.id),
      text: r.text,
      author: r.author,
      createdAt: r.createdAt,
    })),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { address, text, author, symbol, chain } = body;

    if (!address || !text) {
      return NextResponse.json({ error: "address and text required" }, { status: 400 });
    }
    if (text.length > 500) {
      return NextResponse.json({ error: "评论不能超过 500 字" }, { status: 400 });
    }

    const [row] = await db
      .insert(comments)
      .values({
        address: address.toLowerCase(),
        chain: chain || null,
        symbol: symbol || null,
        text: text.slice(0, 500),
        author: (author || "匿名").slice(0, 20),
        createdAt: Date.now(),
      })
      .returning();

    return NextResponse.json({
      comment: {
        id: String(row.id),
        text: row.text,
        author: row.author,
        createdAt: row.createdAt,
      },
    });
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}
