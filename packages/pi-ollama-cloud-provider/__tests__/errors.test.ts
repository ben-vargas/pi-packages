import { isContextOverflow } from "@earendil-works/pi-ai";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/compat";
import { describe, expect, it } from "vitest";
import { explainChatError, withoutKey } from "../extensions/shared/errors.ts";

const KEY = "0123456789abcdef.secretsecret";
const explain = (text: string) => explainChatError(text, KEY, { signIn: "Sign in again." });
const failed = (errorMessage: string) => ({ stopReason: "error", errorMessage }) as never;
const body = (message: string, type = "api_error") =>
	JSON.stringify({ message: `${message} (ref: 3c1f-22)`, type, param: null, code: null });

describe("chat errors", () => {
	it("explains a refused key, so that Pi doesn't try it again", () => {
		const text = `401: ${body("Unauthorized")}`;
		expect(isRetryableAssistantError(failed(text)), "what Pi makes of Ollama's own text").toBe(true);
		expect(explain(text)).toBe("Ollama Cloud didn't accept your API key. Sign in again.");
		expect(isRetryableAssistantError(failed(explain(text)))).toBe(false);
	});

	it.each([
		[`402: ${body("this model requires a subscription")}`, "this model requires a subscription"],
		[`403: ${body("your account is suspended")}`, "your account is suspended"],
		[`404: ${body('model "gone" not found', "not_found_error")}`, 'model "gone" not found. Choose another model.'],
		['410: {"error":"glm-5.2 was retired"}', "glm-5.2 was retired. Choose another model."],
		["402 status code (no body)", "your credits are used up"],
		['402 "your credits are depleted"', "your credits are depleted"],
		[`403: ${body("your account has been terminated")}`, "your account has been terminated"],
	])("says what Ollama says, once: %s", (text, said) => {
		expect(explain(text)).toContain(said);
		expect(explain(text)).not.toContain("ref:");
		expect(isRetryableAssistantError(failed(explain(text)))).toBe(false);
	});

	it("tells a used-up plan from too many requests at once", () => {
		const usedUp = `429: ${body("you've reached your weekly usage limit", "rate_limit_error")}`;
		expect(isRetryableAssistantError(failed(usedUp)), "what Pi makes of Ollama's own text").toBe(true);
		expect(explain(usedUp)).toBe("Ollama Cloud quota exceeded: you've reached your weekly usage limit");
		expect(isRetryableAssistantError(failed(explain(usedUp)))).toBe(false);
		const busy = `429: ${body("too many concurrent requests", "rate_limit_error")}`;
		expect(explain(busy)).toBe(busy);
		expect(isRetryableAssistantError(failed(explain(busy)))).toBe(true);
	});

	it("knows both without a status, in the middle of an answer or in Pi's words around it", () => {
		for (const text of [
			body("weekly usage limit reached, rate limit", "rate_limit_error"),
			"Server requested 1200s retry delay (max: 60s). 429 you've reached your session usage limit",
		]) {
			expect(isRetryableAssistantError(failed(text)), "what Pi makes of Ollama's own text").toBe(true);
			expect(explain(text)).toMatch(/^Ollama Cloud quota exceeded/);
			expect(isRetryableAssistantError(failed(explain(text)))).toBe(false);
		}
		const busy = "too many concurrent requests";
		expect(isRetryableAssistantError(failed(busy)), "what Pi makes of Ollama's own text").toBe(false);
		expect(isRetryableAssistantError(failed(explain(busy)))).toBe(true);
	});

	it("doesn't have Pi send again what Ollama refuses for what is in it", () => {
		const text = `400: ${body("max_tokens (9) exceeds model's maximum output tokens (5)")}`;
		expect(isRetryableAssistantError(failed(text)), "what Pi makes of Ollama's own text").toBe(true);
		expect(explain(text)).toBe("400: max_tokens (9) exceeds model's maximum output tokens (5)");
		expect(isRetryableAssistantError(failed(explain(text)))).toBe(false);
	});

	it("leaves what Pi acts on as it is: Ollama's own faults, and a conversation too long", () => {
		expect(isRetryableAssistantError(failed(explain("503: overloaded")))).toBe(true);
		const long = `400: ${body("prompt too long; exceeded max context length by 5 tokens")}`;
		expect(isContextOverflow(failed(explain(long)), 1000)).toBe(true);
	});

	it("takes the key out, whole, cut short, and as a bearer token", () => {
		expect(explain(`500: bad key ${KEY}!`)).toBe("500: bad key [API key]!");
		expect(withoutKey(`bad key ${KEY.slice(0, 15)}`, KEY)).toBe("bad key [API key]");
		expect(withoutKey('{"authorization":"Bearer abc.def"}', "")).toBe('{"authorization":"Bearer [API key]"}');
		expect(withoutKey("nothing here", "")).toBe("nothing here");
		const once = withoutKey(`Bearer ${KEY}, and more`, KEY);
		expect(once).toBe("Bearer [API key], and more");
		expect(withoutKey(withoutKey(once, KEY), "")).toBe(once);
		const odd = "abc123456789:secret!part@tail$";
		expect(withoutKey(`bad ${odd}, really`, odd)).toBe("bad [API key], really");
	});
});
