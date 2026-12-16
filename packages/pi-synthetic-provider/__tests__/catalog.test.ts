import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { type ExtensionAPI, ModelRuntime, type ProviderConfig } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SYNTHETIC_API_BASE_URL } from "../extensions/config.js";
import syntheticProvider, { getFallbackModels } from "../extensions/index.js";

const pin = {
	id: "hf:example/future",
	name: "Future",
	always_on: true,
	supported_features: ["tools", "reasoning"],
	input_modalities: ["text", "image"],
	context_length: 524288,
	max_output_length: 65536,
	pricing: { prompt: "$0.0000006", completion: "$0.0000012", input_cache_reads: "$0.00000003" },
	reasoning_parameters: { efforts: ["none", "low", "high", "xhigh", "max"] },
};
const alias = { ...pin, id: "syn:large:text", hugging_face_id: "example/future", reasoning_parameters: undefined };
const response = (...data: unknown[]) => Response.json({ data });
const fetchMock = vi.fn<typeof fetch>();

async function loadProvider() {
	const registerProvider = vi.fn();
	const on = vi.fn();
	await syntheticProvider({ registerProvider, on, registerCommand: vi.fn() } as unknown as ExtensionAPI);
	const config = registerProvider.mock.calls[0][1] as ProviderConfig;
	const start = on.mock.calls.find(([name]) => name === "session_start")?.[1];
	return { config, start, registerProvider };
}
type Context = Parameters<NonNullable<ProviderConfig["refreshModels"]>>[0];
function context(stored?: Context["stored"]) {
	return {
		stored,
		allowNetwork: false,
		signal: new AbortController().signal,
		publish: vi.fn<Context["publish"]>().mockResolvedValue(true),
	};
}

async function snapshot() {
	fetchMock.mockResolvedValueOnce(response(alias, pin));
	const { config } = await loadProvider();
	const ctx = context();
	const models = await config.refreshModels?.(ctx);
	expect(models).toHaveLength(2);
	const stored = ctx.publish.mock.calls[0][0].persist;
	if (!stored) throw new Error("missing snapshot");
	return stored;
}

beforeEach(() => {
	vi.stubEnv("PI_OFFLINE", undefined);
	vi.stubEnv("SYNTHETIC_API_KEY", "fake-synthetic");
	vi.stubGlobal("fetch", fetchMock.mockReset());
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

describe("Synthetic native catalog", () => {
	it("restores a new pinned model before selection across two real Pi runtimes", async () => {
		const dir = mkdtempSync(join(tmpdir(), "synthetic-store-"));
		const options = {
			authPath: join(dir, "auth.json"),
			modelsPath: join(dir, "models.json"),
			modelsStorePath: join(dir, "models-store.json"),
			allowModelNetwork: false,
		};
		try {
			const boot = async () => {
				const runtime = await ModelRuntime.create(options);
				const { config } = await loadProvider();
				runtime.registerProvider("synthetic", config);
				const result = await runtime.refresh({ allowNetwork: false });
				expect(result.errors.get("synthetic")).toBeUndefined();
				return runtime;
			};
			fetchMock.mockResolvedValueOnce(
				response(alias, { ...pin, headers: { Authorization: "secret" }, baseUrl: "https://invalid.example" }),
			);
			const live = await boot();
			expect(live.getModel("synthetic", alias.id)?.thinkingLevelMap?.max).toBe("max");
			// registerProvider also schedules a refresh that may supersede our explicit pass.
			const file = await vi.waitFor(() => {
				const contents = readFileSync(options.modelsStorePath, "utf8");
				expect(contents).toContain(pin.id);
				return contents;
			});
			expect(file).not.toMatch(/fake-synthetic|secret|invalid\.example/);
			vi.stubEnv("PI_OFFLINE", "1");
			const offline = await boot();
			const model = offline.getModel("synthetic", pin.id);
			if (!model) throw new Error("Missing cached model");
			expect(model).toMatchObject({
				name: pin.name,
				input: pin.input_modalities,
				contextWindow: 524288,
				maxTokens: 65536,
				cost: { input: 0.6, output: 1.2, cacheRead: 0.03, cacheWrite: 0 },
				baseUrl: SYNTHETIC_API_BASE_URL,
			});
			expect(getSupportedThinkingLevels(model)).toEqual(["off", "low", "high", "xhigh", "max"]);
			expect(offline.getModel("synthetic", alias.id)?.thinkingLevelMap).toBeUndefined();
			expect(fetchMock).toHaveBeenCalledTimes(1);
			expect(readFileSync(options.modelsStorePath, "utf8")).toBe(file);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it.each(["failure", "empty", "filtered", "invalid", "malformed"])(
		"keeps the last good catalog on %s",
		async (kind) => {
			const stored = await snapshot();
			vi.spyOn(console, "error").mockImplementation(() => {});
			vi.spyOn(console, "warn").mockImplementation(() => {});
			if (kind === "failure") fetchMock.mockRejectedValueOnce(new Error("unreachable"));
			else if (kind === "empty") fetchMock.mockResolvedValueOnce(response());
			else if (kind === "filtered")
				fetchMock.mockResolvedValueOnce(response({ ...pin, supported_features: ["reasoning"] }));
			else if (kind === "invalid") fetchMock.mockResolvedValueOnce(response({ ...pin, id: "" }));
			else fetchMock.mockResolvedValueOnce(Response.json({ data: null }));
			const { config } = await loadProvider();
			const ctx = context(stored);
			const models = await config.refreshModels?.(ctx);
			expect(models?.map((m) => m.id)).toEqual([alias.id, pin.id]);
			expect(ctx.publish).not.toHaveBeenCalled();
		},
	);

	it("skips malformed rows and uses the first valid definition of a duplicate id", async () => {
		fetchMock.mockResolvedValueOnce(
			response(
				null,
				{ ...pin, id: "" },
				{ ...pin, supported_features: {} },
				{ ...pin, input_modalities: "text" },
				{ ...pin, context_length: 0 },
				{ ...pin, max_output_length: "65536" },
				{ ...pin, pricing: { prompt: {} } },
				alias,
				pin,
				{ ...pin, name: "duplicate", reasoning_parameters: { efforts: [] } },
			),
		);
		const { config } = await loadProvider();
		const ctx = context();
		expect(await config.refreshModels?.(ctx)).toMatchObject([
			{ id: alias.id, thinkingLevelMap: { max: "max" } },
			{ id: pin.id, name: pin.name, thinkingLevelMap: { max: "max" } },
		]);
		expect(ctx.publish.mock.calls[0][0].persist?.models).toHaveLength(2);
	});

	it("keeps an account-only pin through public startup until authenticated discovery replaces it", async () => {
		const dir = mkdtempSync(join(tmpdir(), "synthetic-account-"));
		const options = {
			authPath: join(dir, "auth.json"),
			modelsPath: join(dir, "models.json"),
			modelsStorePath: join(dir, "models-store.json"),
			allowModelNetwork: false,
		};
		const privateId = "hf:example/account";
		const boot = async () => {
			const runtime = await ModelRuntime.create(options);
			fetchMock.mockResolvedValueOnce(response(pin));
			const { config, start, registerProvider } = await loadProvider();
			registerProvider.mockImplementation(runtime.registerProvider.bind(runtime));
			runtime.registerProvider("synthetic", config);
			await runtime.refresh({ allowNetwork: false });
			const session = async (...rows: unknown[]) => {
				fetchMock.mockResolvedValueOnce(response(...rows));
				const background = runtime.refresh({ allowNetwork: false });
				await start(
					{},
					{
						hasUI: true,
						modelRegistry: { getApiKeyForProvider: async () => "fake-key", refresh: runtime.refresh.bind(runtime) },
					},
				);
				await background;
			};
			return { runtime, session };
		};
		try {
			const first = await boot();
			// The authenticated listing puts the private pin first. Public startup
			// appends it, which should not trigger a write for order alone.
			await first.session({ ...pin, id: privateId }, pin);
			const file = await vi.waitFor(() => {
				const saved = readFileSync(options.modelsStorePath, "utf8");
				expect(saved).toContain(privateId);
				return saved;
			});
			const second = await boot();
			expect(second.runtime.getModel("synthetic", privateId)?.id).toBe(privateId);
			expect(readFileSync(options.modelsStorePath, "utf8")).toBe(file);
			await second.session(pin);
			await vi.waitFor(() => {
				expect(second.runtime.getModel("synthetic", privateId)).toBeUndefined();
				expect(readFileSync(options.modelsStorePath, "utf8")).not.toContain(privateId);
			});
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("never applies aborted discoveries", async () => {
		fetchMock.mockResolvedValueOnce(response(pin));
		const { config } = await loadProvider();
		const ctx = context();
		await config.refreshModels?.({ ...ctx, signal: AbortSignal.abort() });
		expect(ctx.publish).not.toHaveBeenCalled();
		await config.refreshModels?.(ctx);
		const controller = new AbortController();
		fetchMock.mockImplementationOnce(async () => {
			await Promise.resolve();
			controller.abort();
			return response(alias);
		});
		await expect(
			config.refreshModels?.({ ...ctx, signal: controller.signal, allowNetwork: true, force: true }),
		).rejects.toMatchObject({ name: "AbortError" });
		expect(ctx.publish).toHaveBeenCalledTimes(1);
		expect(await config.refreshModels?.(ctx)).toMatchObject([{ id: pin.id }]);
	});

	it("keeps live metadata and credential changes usable when Pi cannot write the store", async () => {
		const dir = mkdtempSync(join(tmpdir(), "synthetic-readonly-"));
		try {
			const stored = await snapshot();
			const write = vi.fn(async () => {
				throw new Error("read-only catalog");
			});
			const runtime = await ModelRuntime.create({
				authPath: join(dir, "auth.json"),
				modelsPath: null,
				allowModelNetwork: false,
				modelsStore: {
					read: async (provider) => (provider === "synthetic" ? stored : undefined),
					write,
					delete: vi.fn(),
				},
			});
			fetchMock.mockResolvedValueOnce(response({ ...pin, name: "Updated", reasoning_parameters: undefined }));
			const { config } = await loadProvider();
			runtime.registerProvider("synthetic", config);
			await runtime.refresh({ allowNetwork: false, providers: ["synthetic"] });
			await vi.waitFor(() => expect(write).toHaveBeenCalled());
			await runtime.setRuntimeApiKey("synthetic", "fake-override");
			const calls = write.mock.calls.length;
			await runtime.removeRuntimeApiKey("synthetic");
			expect(write).toHaveBeenCalledTimes(calls);
			expect(runtime.getModel("synthetic", pin.id)).toMatchObject({
				name: "Updated",
				thinkingLevelMap: { max: "max" },
			});
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("propagates aborted writes and explicit refresh failures without replacing live models", async () => {
		fetchMock.mockResolvedValueOnce(response(pin));
		const { config } = await loadProvider();
		const ctx = context();
		const controller = new AbortController();
		ctx.publish.mockImplementationOnce(async () => {
			controller.abort();
			throw controller.signal.reason;
		});
		await expect(config.refreshModels?.({ ...ctx, signal: controller.signal })).rejects.toMatchObject({
			name: "AbortError",
		});
		await config.refreshModels?.(ctx);
		expect(ctx.publish).toHaveBeenCalledTimes(2);
		fetchMock.mockResolvedValueOnce(response(alias));
		ctx.publish.mockRejectedValueOnce(new Error("disk full"));
		await expect(config.refreshModels?.({ ...ctx, allowNetwork: true, force: true })).rejects.toThrow("disk full");
		expect(await config.refreshModels?.(ctx)).toMatchObject([{ id: pin.id }]);
	});

	it("recovers on a normal network refresh after login without extra healthy-session fetches", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		fetchMock.mockRejectedValueOnce(new Error("offline"));
		const { config } = await loadProvider();
		const ctx = { ...context(), allowNetwork: true, credential: { type: "api_key" as const, key: "fake-login" } };
		vi.stubEnv("PI_OFFLINE", "1");
		expect(await config.refreshModels?.(ctx)).toEqual(getFallbackModels());
		vi.stubEnv("PI_OFFLINE", undefined);
		fetchMock.mockResolvedValueOnce(response(pin));
		expect(await config.refreshModels?.(ctx)).toMatchObject([{ id: pin.id }]);
		expect(fetchMock.mock.calls.at(-1)?.[1]?.headers).toMatchObject({ Authorization: "Bearer fake-login" });
		await config.refreshModels?.(ctx);
		expect(ctx.publish).toHaveBeenCalledTimes(1);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("discovers account pins after public startup and refreshes once per changed login", async () => {
		const dir = mkdtempSync(join(tmpdir(), "synthetic-login-"));
		try {
			vi.stubEnv("SYNTHETIC_API_KEY", undefined);
			const file = join(dir, "models-store.json");
			const runtime = await ModelRuntime.create({
				authPath: join(dir, "auth.json"),
				modelsPath: join(dir, "models.json"),
				modelsStorePath: file,
				allowModelNetwork: false,
			});
			fetchMock.mockResolvedValueOnce(response(pin));
			const { config } = await loadProvider();
			runtime.registerProvider("synthetic", config);
			await runtime.refresh({ allowNetwork: false });
			await vi.waitFor(() => expect(readFileSync(file, "utf8")).toContain(pin.id));
			const refresh = async () => {
				const result = await runtime.refresh({ providers: ["synthetic"], allowNetwork: true });
				expect(result.errors.get("synthetic")).toBeUndefined();
			};
			const account = { ...pin, id: "hf:example/private" };
			await runtime.setRuntimeApiKey("synthetic", "fake-first");
			fetchMock.mockResolvedValueOnce(response(pin, account));
			await refresh();
			expect(runtime.getModel("synthetic", account.id)).toBeDefined();
			expect(fetchMock.mock.calls.at(-1)?.[1]?.headers).toMatchObject({ Authorization: "Bearer fake-first" });
			expect(readFileSync(file, "utf8")).toContain(account.id);
			await refresh();
			expect(fetchMock).toHaveBeenCalledTimes(2);
			await runtime.setRuntimeApiKey("synthetic", "fake-second");
			fetchMock.mockResolvedValueOnce(response(pin));
			await refresh();
			expect(runtime.getModel("synthetic", account.id)).toBeUndefined();
			expect(readFileSync(file, "utf8")).not.toContain(account.id);
			expect(fetchMock).toHaveBeenCalledTimes(3);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("retries a failed authenticated session start after successful public discovery", async () => {
		fetchMock.mockResolvedValueOnce(response(pin)).mockRejectedValueOnce(new Error("temporary outage"));
		const { config, start } = await loadProvider();
		const ctx = context();
		await config.refreshModels?.(ctx);
		await start(
			{},
			{
				hasUI: true,
				ui: { notify: vi.fn() },
				modelRegistry: { getApiKeyForProvider: async () => "fake-login" },
			},
		);
		const account = { ...pin, id: "hf:example/private" };
		fetchMock.mockResolvedValueOnce(response(account));
		const network = { ...ctx, allowNetwork: true, credential: { type: "api_key" as const, key: "fake-login" } };
		expect(await config.refreshModels?.(network)).toMatchObject([{ id: account.id }]);
		await config.refreshModels?.(network);
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});

	it("treats the cache as data and ignores foreign, broken and duplicate entries", async () => {
		const stored = await snapshot();
		const row = stored.models[1];
		vi.stubEnv("PI_OFFLINE", "true");
		const { config, start } = await loadProvider();
		const ctx = context({
			models: [
				{ ...row, provider: "other" },
				{ ...row, id: "" },
				{ ...row, id: "hf:example/blank", name: "   " },
				{ ...row, baseUrl: "https://invalid.example", headers: { Authorization: "secret" } },
				row,
			],
		});
		const models = await config.refreshModels?.(ctx);
		expect(models?.map((m) => m.id)).toEqual([pin.id]);
		expect(JSON.stringify(models)).not.toMatch(/secret|invalid\.example/);
		await start({}, { hasUI: true, modelRegistry: { getApiKeyForProvider: vi.fn().mockResolvedValue("fake") } });
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const invalidLevels = { ...row, thinkingLevelMap: ["max"] } as unknown as typeof row;
		const corrupt = await loadProvider();
		expect(await corrupt.config.refreshModels?.(context({ models: [invalidLevels] }))).toMatchObject([
			{ id: pin.id, compat: { supportsReasoningEffort: false } },
		]);
		const cold = await loadProvider();
		expect(await cold.config.refreshModels?.(context({ models: [{ ...row, id: "" }] }))).toEqual(getFallbackModels());
		expect(ctx.publish).not.toHaveBeenCalled();
	});

	it("uses cached pinned efforts only for omissions and never resurrects removed ids", async () => {
		const stored = await snapshot();
		for (const [overrides, enabled] of [
			[{ reasoning_parameters: undefined }, true],
			[{ reasoning_parameters: { efforts: null } }, true],
			[{ reasoning_parameters: { efforts: [] } }, false],
			[{ reasoning_parameters: { efforts: ["unknown"] } }, false],
			[{ supported_features: ["tools"] }, false],
		] as const) {
			fetchMock.mockResolvedValueOnce(response({ ...pin, ...overrides }));
			const { config } = await loadProvider();
			const ctx = context(stored);
			const models = await config.refreshModels?.(ctx);
			expect(models?.map((m) => m.id)).toEqual([pin.id]);
			expect(models?.[0]).toMatchObject({ compat: { supportsReasoningEffort: enabled } });
			expect(ctx.publish.mock.calls[0][0].persist?.models).toHaveLength(1);
		}
	});

	it("does not rewrite identical metadata or fetch during cache-only refreshes", async () => {
		const stored = await snapshot();
		fetchMock.mockResolvedValueOnce(response(alias, pin));
		const { config } = await loadProvider();
		const ctx = context(stored);
		await config.refreshModels?.({ ...ctx, force: true });
		expect(ctx.publish).not.toHaveBeenCalled();
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("uses the resolved credential for an explicit refresh and discards superseded results", async () => {
		const stored = await snapshot();
		vi.stubEnv("PI_OFFLINE", "1");
		const { config } = await loadProvider();
		vi.stubEnv("PI_OFFLINE", undefined);
		const ctx = {
			...context(stored),
			allowNetwork: true,
			force: true,
			credential: { type: "api_key" as const, key: "fake-resolved" },
		};
		fetchMock.mockResolvedValueOnce(response({ ...pin, id: "hf:example/stale" }));
		ctx.publish.mockResolvedValueOnce(false);
		await config.refreshModels?.(ctx);
		expect(fetchMock.mock.calls.at(-1)?.[1]?.headers).toMatchObject({ Authorization: "Bearer fake-resolved" });
		const after = await config.refreshModels?.({ ...ctx, allowNetwork: false });
		expect(after?.map((m) => m.id)).toEqual([alias.id, pin.id]);
		expect(ctx.publish).toHaveBeenCalledTimes(1);
		fetchMock.mockResolvedValueOnce(response({ ...pin, id: "hf:example/next" }));
		const next = await config.refreshModels?.(ctx);
		expect(next?.map((m) => m.id)).toEqual(["hf:example/next"]);
		expect(ctx.publish).toHaveBeenCalledTimes(2);
	});

	it("does not borrow an old target's controls when an alias rotates", async () => {
		const stored = await snapshot();
		fetchMock.mockResolvedValueOnce(response({ ...alias, hugging_face_id: "example/other" }));
		const { config } = await loadProvider();
		const models = await config.refreshModels?.(context(stored));
		expect(models?.find((m) => m.id === alias.id)).toMatchObject({ compat: { supportsReasoningEffort: false } });
	});

	it("updates the native store after authenticated discovery and preserves the new catalog on repeated refreshes", async () => {
		fetchMock
			.mockResolvedValueOnce(response(pin))
			.mockResolvedValueOnce(response({ ...pin, id: "hf:example/private" }));
		const { config, start, registerProvider } = await loadProvider();
		const ctx = context();
		await config.refreshModels?.(ctx);
		const refresh = vi.fn(async () => {
			expect(registerProvider).toHaveBeenCalledTimes(1);
			await config.refreshModels?.(ctx);
		});
		await start(
			{},
			{ hasUI: true, modelRegistry: { getApiKeyForProvider: vi.fn().mockResolvedValue("api-key"), refresh } },
		);
		expect(registerProvider).toHaveBeenCalledTimes(2);
		expect(registerProvider.mock.invocationCallOrder[1]).toBeGreaterThan(ctx.publish.mock.invocationCallOrder[1]);
		expect(fetchMock.mock.calls[1][1]?.headers).toMatchObject({ Authorization: "Bearer api-key" });
		expect(ctx.publish).toHaveBeenCalledTimes(2);
		expect(ctx.publish.mock.calls[1][0].persist?.models.map((m) => m.id)).toEqual(["hf:example/private"]);
		expect(JSON.stringify(ctx.publish.mock.calls)).not.toContain("api-key");
		expect((await config.refreshModels?.(ctx))?.map((m) => m.id)).toEqual(["hf:example/private"]);
		await config.refreshModels?.({ ...ctx, allowNetwork: true, credential: { type: "api_key", key: "api-key" } });
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(ctx.publish).toHaveBeenCalledTimes(2);
	});
});
