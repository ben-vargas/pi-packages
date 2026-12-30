// Preloaded into a session's worker (`session.test.ts`, `web-tools.test.ts`): Ollama Cloud's chat endpoint for one worker
// process. It answers with what it was asked, so the test reads the request from the agent's own answer; nothing reaches
// the network. Asked to "use the web", it calls the web search in a script, where the request offers it, and then answers
// with what that gave.

const NAMESPACE = "benvargas__ollama_cloud__provider";
const CODE = `return JSON.stringify(await tools.${NAMESPACE}__web_search({ query: "pi" }))`;

globalThis.fetch = async (input, init) => {
	const request = new Request(input, init);
	if (request.url !== "https://ollama.com/v1/chat/completions") {
		throw new Error(`the test has no network: ${request.url}`);
	}
	const { model, reasoning_effort, messages } = await request.json();
	const chunk = (delta, finish_reason) =>
		`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
	const answer = (text) =>
		new Response(`${text}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
	const say = (content) => answer(`${chunk({ content }, null)}${chunk({}, "stop")}`);
	if (messages.some(({ role, content }) => role === "user" && JSON.stringify(content).includes("use the web"))) {
		const result = messages.findLast(({ role }) => role === "tool");
		if (result !== undefined) return say(JSON.stringify(result.content));
		if (!JSON.stringify(messages).includes(NAMESPACE)) return say("no web tools");
		const call = { name: "codemode", arguments: JSON.stringify({ code: CODE }) };
		return answer(
			`${chunk({ tool_calls: [{ index: 0, id: "c1", type: "function", function: call }] }, null)}${chunk({}, "tool_calls")}`,
		);
	}
	return say(JSON.stringify({ key: request.headers.get("authorization"), model, effort: reasoning_effort }));
};
