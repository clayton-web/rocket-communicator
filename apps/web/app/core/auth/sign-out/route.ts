import { NextResponse } from 'next/server';
import { AuthConfigError } from '@/lib/auth/errors';
import { getAuthConfig } from '@/lib/auth/config';
import { internalErrorResponse } from '@/lib/auth/http';
import { createClient } from '@/lib/supabase/server';

/**
 * POST /core/auth/sign-out — same session teardown as `/auth/sign-out`, kept under `/core`
 * so the website rewrite never sends sign-out to the marketing origin.
 */
export async function POST(request: Request) {
  try {
    getAuthConfig();
    const supabase = await createClient();
    await supabase.auth.signOut();
    return new NextResponse(null, {
      status: 303,
      headers: { Location: '/core/login?signed_out=1' },
    });
  } catch (error) {
    if (error instanceof AuthConfigError) {
      return internalErrorResponse(error.message);
    }
    void request;
    throw error;
  }
}
