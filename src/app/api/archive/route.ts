import { NextResponse } from "next/server";
import { getArchive } from "@/lib/data-fetcher";

export async function GET() {
  const archive = getArchive();
  return NextResponse.json(archive);
}
