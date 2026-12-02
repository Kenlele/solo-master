/**
 * Adapt a translation chunk iterator to the OpenAI-style SSE frames the
 * client already understands (`choices[0].delta.content`, then `[DONE]`).
 * Mid-stream failures are sent as an `{ error }` frame so the UI can show them.
 */
export function iteratorToSse(
  iterator: AsyncGenerator<string, void, void>,
  first?: IteratorResult<string, void>
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let pendingFirst = first ?? null;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const result = pendingFirst ?? (await iterator.next());
        pendingFirst = null;
        if (result.done) {
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
          return;
        }
        const frame = { choices: [{ delta: { content: result.value } }] };
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: message })}\n\n`));
        controller.close();
      }
    },
    async cancel() {
      await iterator.return(undefined);
    },
  });
}
