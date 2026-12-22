import {
  assertSameOriginMutation,
  drainMutationBody,
} from "../../lib/http";

export async function validateFxMutation(request: Request): Promise<void> {
  assertSameOriginMutation(request);
  await drainMutationBody(request);
}
