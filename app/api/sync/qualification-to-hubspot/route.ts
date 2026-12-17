import { NextResponse } from "next/server";

// The backfill that recalculated the company qualification and pushed it to
// HubSpot is closed: the prospecting status is written by
// POST /api/companies/[id]/status only. The code of
// lib/company-qualification-sync.ts stays in place, unused by this route.
function gone() {
  return NextResponse.json(
    { error: "Rattrapage désactivé depuis la refonte de la prospection (GAN-1991)" },
    { status: 410 },
  );
}

export const GET = gone;
export const POST = gone;
export const PUT = gone;
export const PATCH = gone;
export const DELETE = gone;
