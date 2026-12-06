import { requireCoreOwner, unusedUntilAgentResponse } from '@/lib/core/http';

export async function POST() {
  const owner = await requireCoreOwner();
  if (owner instanceof Response) {
    return owner;
  }
  return unusedUntilAgentResponse();
}
