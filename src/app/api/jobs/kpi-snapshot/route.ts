import { NextResponse } from "next/server";
import { takeKpiSnapshot } from "@/lib/kpi/snapshot";

export const maxDuration = 60;

// Scheduled via vercel.json crons, like the overdue job: 21:30 UTC is 01:30 in Dubai and 03:00 in India, so the day being
// closed is over in both. Vercel Cron sends `Authorization: Bearer ${CRON_SECRET}`; without a secret set, nobody gets in.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ ok: true, ...(await takeKpiSnapshot()) });
}
