// Preloaded into a session's worker (`test/session.test.ts`): Synthetic's chat endpoint for one worker process. It
// answers with what it was asked, so the test reads the request from the agent's own answer; nothing reaches the network.

globalThis.fetch = async (input, init) => {
	const request = new Request(input, init);
	if (request.url !== "https://api.synthetic.new/openai/v1/chat/completions") {
		throw new Error(`the test has no network: ${request.url}`);
	}
	const { model, reasoning_effort } = await request.json();
	const said = JSON.stringify({ key: request.headers.get("authorization"), model, effort: reasoning_effort });
	const chunk = (delta, finish_reason) =>
		`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
	return new Response(`${chunk({ content: said }, null)}${chunk({}, "stop")}data: [DONE]\n\n`, {
		headers: { "content-type": "text/event-stream" },
	});
};
