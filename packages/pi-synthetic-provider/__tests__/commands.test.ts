import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerSyntheticModelsCommand } from "../extensions/commands/synthetic-models.js";
import { registerSyntheticQuotaCommand } from "../extensions/commands/synthetic-quota.js";

// ---------------------------------------------------------------------------
// Module-level mock for @earendil-works/pi-tui
// Captures SelectList instances so tests can trigger onSelect / onCancel.
// ---------------------------------------------------------------------------

interface MockSelectList {
	onSelectionChange?: (item: { value: string }) => void;
	onSelect?: (item: { value: string }) => void;
	onCancel?: () => void;
	handleInput: ReturnType<typeof vi.fn>;
	render: ReturnType<typeof vi.fn>;
	invalidate: ReturnType<typeof vi.fn>;
}

interface MockText {
	setText: ReturnType<typeof vi.fn>;
}

let lastSelectList: MockSelectList | null = null;
let lastDetailsText: MockText | null = null;
let createdTexts: string[] = [];

vi.mock("@earendil-works/pi-tui", async (importOriginal) => {
	const original = await importOriginal<typeof import("@earendil-works/pi-tui")>();

	class MockBox {
		addChild = vi.fn();
		render = vi.fn().mockReturnValue([]);
		invalidate = vi.fn();
	}
	class MockContainer {
		addChild = vi.fn();
	}
	class MockSpacer {
		render = vi.fn().mockReturnValue([]);
		invalidate = vi.fn();
	}
	class MockTextImpl {
		setText = vi.fn();
		constructor(initialText: string) {
			createdTexts.push(initialText);
			if (initialText === "") lastDetailsText = this;
		}
	}
	class MockSelectListImpl {
		onSelectionChange?: (item: { value: string }) => void;
		onSelect?: (item: { value: string }) => void;
		onCancel?: () => void;
		handleInput = vi.fn();
		render = vi.fn().mockReturnValue([]);
		invalidate = vi.fn();
		constructor() {
			lastSelectList = this;
		}
	}
	return {
		...original,
		Box: MockBox,
		Container: MockContainer,
		Spacer: MockSpacer,
		Text: MockTextImpl,
		SelectList: MockSelectListImpl,
	};
});

// Also mock DynamicBorder from @earendil-works/pi-coding-agent
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => {
	const original = await importOriginal<typeof import("@earendil-works/pi-coding-agent")>();
	class MockDynamicBorder {
		render = vi.fn().mockReturnValue([]);
		invalidate = vi.fn();
	}
	return {
		...original,
		DynamicBorder: MockDynamicBorder,
	};
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Shape returned by the TUI renderer factory callback. */
interface RendererResult {
	render: (width: number) => unknown;
	invalidate: () => void;
	handleInput: (data: string) => void;
}

const createMockPi = () =>
	({
		registerCommand: vi.fn(),
		setModel: vi.fn(),
	}) satisfies Partial<ExtensionAPI>;

type MockPi = ReturnType<typeof createMockPi>;

/** Extract the handler function that was passed to `pi.registerCommand(name, { handler })`. */
function getHandler(mockPi: MockPi, commandName: string) {
	const call = mockPi.registerCommand.mock.calls.find(([name]) => name === commandName);
	if (!call) throw new Error(`Command "${commandName}" was not registered`);
	return call[1].handler as (args: string, ctx: ReturnType<typeof createMockCtx>) => Promise<void>;
}

/** Create a mock theme object that returns text unchanged for any formatting call. */
const createMockTheme = () => ({
	fg: (_color: string, text: string) => text,
	bg: (_color: string, text: string) => text,
	bold: (text: string) => text,
});

/** Create a mock TUI object for the renderer callback. */
const createMockTui = () => ({
	terminal: { rows: 50, columns: 140 },
	requestRender: vi.fn(),
});

/**
 * Create a `ctx.ui.custom` mock that captures the renderer factory callback,
 * invokes it with mock TUI/theme, and returns the renderer result for assertions.
 */
function createCapturingCustomMock() {
	let capturedRenderer: RendererResult | null = null;
	const doneFn = vi.fn();

	// biome-ignore lint/suspicious/noExplicitAny: test helper needs to accept the opaque factory shape
	const customFn = vi.fn().mockImplementation(async (factory: (...args: any[]) => RendererResult) => {
		capturedRenderer = factory(createMockTui(), createMockTheme(), {}, doneFn);
	});

	return {
		customFn,
		getCapturedRenderer: (): RendererResult => {
			if (!capturedRenderer) throw new Error("Renderer was not captured — was ctx.ui.custom called?");
			return capturedRenderer;
		},
		doneFn,
	};
}

const createMockCtx = (
	overrides: { hasUI?: boolean; isIdle?: boolean; apiKey?: string | undefined } = {},
	customMock?: ReturnType<typeof vi.fn>,
) => ({
	hasUI: overrides.hasUI ?? true,
	isIdle: vi.fn().mockReturnValue(overrides.isIdle ?? true),
	ui: {
		notify: vi.fn(),
		custom: customMock ?? vi.fn().mockResolvedValue(undefined),
	},
	modelRegistry: {
		getApiKeyForProvider: vi.fn().mockResolvedValue(overrides.apiKey ?? "syn_test_key"),
		find: vi.fn(),
		registerProvider: vi.fn(),
	},
});

/** Standard mock API response with one always-on model. */
const SINGLE_MODEL_RESPONSE = {
	ok: true,
	json: vi.fn().mockResolvedValue({
		data: [
			{
				id: "hf:test/model",
				hugging_face_id: "test/model",
				name: "Test Model",
				input_modalities: ["text"],
				output_modalities: ["text"],
				context_length: 128000,
				max_output_length: 32768,
				pricing: { prompt: "$0.001", completion: "$0.002" },
				supported_features: ["tools", "reasoning"],
				reasoning_parameters: { efforts: ["low", "high", "max"] },
				always_on: true,
				provider: "synthetic",
			},
		],
	}),
};

// ---------------------------------------------------------------------------
// /synthetic-models command tests
// ---------------------------------------------------------------------------

describe("/synthetic-models command", () => {
	beforeEach(() => {
		vi.stubGlobal("fetch", vi.fn());
		lastSelectList = null;
		lastDetailsText = null;
		createdTexts = [];
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("exits early when ctx.hasUI is false", async () => {
		const mockPi = createMockPi();
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		const ctx = createMockCtx({ hasUI: false });
		await handler("", ctx);

		expect(ctx.ui.notify).not.toHaveBeenCalled();
		expect(ctx.ui.custom).not.toHaveBeenCalled();
	});

	it("warns and exits when not idle", async () => {
		const mockPi = createMockPi();
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		const ctx = createMockCtx({ isIdle: false });
		await handler("", ctx);

		expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("current response"), "warning");
		expect(ctx.ui.custom).not.toHaveBeenCalled();
	});

	it("opens overlay and renderer supports input handling", async () => {
		const mockPi = createMockPi();
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		vi.mocked(fetch).mockResolvedValue(SINGLE_MODEL_RESPONSE as unknown as Response);

		const { customFn, getCapturedRenderer } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		await handler("", ctx);

		expect(ctx.ui.custom).toHaveBeenCalledTimes(1);
		expect(ctx.ui.custom).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ overlay: true }));
		if (!lastDetailsText) throw new Error("Details text was not created");
		expect(lastDetailsText.setText).toHaveBeenCalledWith(expect.stringContaining("Reasoning efforts: low, high, max"));

		const renderer = getCapturedRenderer();
		expect(typeof renderer.render).toBe("function");
		expect(typeof renderer.invalidate).toBe("function");
		expect(typeof renderer.handleInput).toBe("function");

		// Exercise handleInput — should not throw
		renderer.handleInput("j");
		renderer.handleInput("k");
		renderer.render(120);
	});

	it("cancel via onCancel calls done to close overlay", async () => {
		const mockPi = createMockPi();
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		vi.mocked(fetch).mockResolvedValue(SINGLE_MODEL_RESPONSE as unknown as Response);

		const { customFn, doneFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		await handler("", ctx);

		expect(lastSelectList).toBeTruthy();
		expect(lastSelectList?.onCancel).toBeDefined();

		lastSelectList?.onCancel?.();
		expect(doneFn).toHaveBeenCalledTimes(1);
	});

	it("onSelect switches model when registered", async () => {
		const mockPi = createMockPi();
		mockPi.setModel.mockResolvedValue(true);
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		vi.mocked(fetch).mockResolvedValue(SINGLE_MODEL_RESPONSE as unknown as Response);

		const { customFn, doneFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		ctx.modelRegistry.find.mockReturnValue({ id: "hf:test/model", provider: "synthetic" });
		await handler("", ctx);

		expect(lastSelectList?.onSelect).toBeDefined();

		// Trigger model selection
		lastSelectList?.onSelect?.({ value: "synthetic:hf:test/model" });

		// onSelect uses void async, flush microtasks
		await vi.waitFor(() => {
			expect(mockPi.setModel).toHaveBeenCalled();
		});

		expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("Switched model"), "info");
		expect(doneFn).toHaveBeenCalled();
	});

	it("onSelect shows error when setModel returns false", async () => {
		const mockPi = createMockPi();
		mockPi.setModel.mockResolvedValue(false);
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		vi.mocked(fetch).mockResolvedValue(SINGLE_MODEL_RESPONSE as unknown as Response);

		const { customFn, doneFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		ctx.modelRegistry.find.mockReturnValue({ id: "hf:test/model", provider: "synthetic" });
		await handler("", ctx);

		lastSelectList?.onSelect?.({ value: "synthetic:hf:test/model" });

		await vi.waitFor(() => {
			expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("No API key"), "error");
		});

		expect(doneFn).not.toHaveBeenCalled();
	});

	it("shows Alias of in details and keeps the route id as selection key", async () => {
		const mockPi = createMockPi();
		mockPi.setModel.mockResolvedValue(true);
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		vi.mocked(fetch).mockResolvedValue({
			ok: true,
			json: vi.fn().mockResolvedValue({
				data: [
					{
						id: "syn:small:vision",
						hugging_face_id: "thinkingmachines/Inkling-2-Mini",
						name: "syn:small:vision",
						alias_of: "Inkling 2 Mini",
						input_modalities: ["text", "image"],
						output_modalities: ["text"],
						context_length: 1024000,
						max_output_length: 65536,
						pricing: { prompt: "$0.00000008", completion: "$0.0000004", input_cache_reads: "$0.00000002" },
						supported_features: ["tools", "reasoning"],
						reasoning_parameters: { efforts: ["low", "medium", "xhigh"] },
						always_on: true,
						provider: "synthetic",
					},
				],
			}),
		} as unknown as Response);

		const { customFn, doneFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		ctx.modelRegistry.find.mockReturnValue({ id: "syn:small:vision", provider: "synthetic" });
		await handler("", ctx);

		if (!lastDetailsText) throw new Error("Details text was not created");
		expect(lastDetailsText.setText).toHaveBeenCalledWith(expect.stringContaining("Alias of: Inkling 2 Mini"));

		lastSelectList?.onSelect?.({ value: "synthetic:syn:small:vision" });
		await vi.waitFor(() => {
			expect(ctx.modelRegistry.find).toHaveBeenCalledWith("synthetic", "syn:small:vision");
			expect(mockPi.setModel).toHaveBeenCalled();
		});
		expect(doneFn).toHaveBeenCalledTimes(1);
	});

	it("onSelect catches setModel rejections, keeps overlay open, and blocks double-Enter", async () => {
		const mockPi = createMockPi();
		let rejectFirst!: (reason?: unknown) => void;
		mockPi.setModel
			.mockImplementationOnce(
				() =>
					new Promise<boolean>((_resolve, reject) => {
						rejectFirst = reject;
					}),
			)
			.mockResolvedValueOnce(true);
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		vi.mocked(fetch).mockResolvedValue(SINGLE_MODEL_RESPONSE as unknown as Response);

		const { customFn, doneFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		ctx.modelRegistry.find.mockReturnValue({ id: "hf:test/model", provider: "synthetic" });
		await handler("", ctx);

		// Press Enter twice while the first setModel promise is still pending; Esc is also blocked mid-switch
		lastSelectList?.onSelect?.({ value: "synthetic:hf:test/model" });
		lastSelectList?.onSelect?.({ value: "synthetic:hf:test/model" });
		lastSelectList?.onCancel?.();
		expect(mockPi.setModel).toHaveBeenCalledTimes(1);
		expect(doneFn).not.toHaveBeenCalled();

		rejectFirst(new Error("switch failed"));
		await vi.waitFor(() => {
			expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("switch failed"), "error");
		});
		expect(doneFn).not.toHaveBeenCalled();

		// Overlay remains usable for a subsequent selection
		lastSelectList?.onSelect?.({ value: "synthetic:hf:test/model" });
		await vi.waitFor(() => {
			expect(doneFn).toHaveBeenCalledTimes(1);
		});
		expect(mockPi.setModel).toHaveBeenCalledTimes(2);
	});

	it("onSelect warns with /reload when a tools-capable model is not in registry", async () => {
		const mockPi = createMockPi();
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		vi.mocked(fetch).mockResolvedValue(SINGLE_MODEL_RESPONSE as unknown as Response);

		const { customFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		ctx.modelRegistry.find.mockReturnValue(undefined);
		await handler("", ctx);

		lastSelectList?.onSelect?.({ value: "synthetic:hf:test/model" });

		await vi.waitFor(() => {
			expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("/reload"), "warning");
		});

		expect(mockPi.setModel).not.toHaveBeenCalled();
	});

	it("onSelect rejects a non-tools live model even if a stale registry entry exists", async () => {
		const mockPi = createMockPi();
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		vi.mocked(fetch).mockResolvedValue({
			ok: true,
			json: vi.fn().mockResolvedValue({
				data: [
					{
						id: "hf:test/no-tools",
						hugging_face_id: "test/no-tools",
						name: "No Tools Model",
						input_modalities: ["text"],
						output_modalities: ["text"],
						context_length: 128000,
						max_output_length: 32768,
						pricing: { prompt: "$0.001", completion: "$0.002" },
						supported_features: ["reasoning"],
						always_on: true,
						provider: "synthetic",
					},
				],
			}),
		} as unknown as Response);

		const { customFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		ctx.modelRegistry.find.mockReturnValue({ id: "hf:test/no-tools", provider: "synthetic" });
		await handler("", ctx);

		lastSelectList?.onSelect?.({ value: "synthetic:hf:test/no-tools" });

		await vi.waitFor(() => {
			expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("unsupported for tools"), "warning");
		});

		expect(mockPi.setModel).not.toHaveBeenCalled();
	});

	it("reports HTTP errors without doubling the prefix or dumping HTML bodies", async () => {
		const mockPi = createMockPi();
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		vi.mocked(fetch).mockResolvedValue({
			ok: false,
			status: 502,
			statusText: "Bad Gateway",
			text: vi.fn().mockResolvedValue("<html><body>502 Bad Gateway</body></html>"),
		} as unknown as Response);

		const ctx = createMockCtx();
		await handler("", ctx);

		expect(ctx.ui.notify).toHaveBeenCalledWith("Failed to fetch models: API error: 502 Bad Gateway", "error");
		expect(ctx.ui.custom).not.toHaveBeenCalled();
	});

	it("times out after 10 seconds when the catalog body stalls", async () => {
		vi.useFakeTimers();
		const mockPi = createMockPi();
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		let capturedSignal: AbortSignal | undefined;
		vi.mocked(fetch).mockImplementation((async (_url: string | URL | Request, init?: RequestInit) => {
			capturedSignal = init?.signal ?? undefined;
			return {
				ok: true,
				json: () => new Promise(() => {}),
			};
		}) as typeof fetch);

		const ctx = createMockCtx();
		const pending = handler("", ctx);
		await vi.advanceTimersByTimeAsync(10_000);
		await pending;

		expect(capturedSignal?.aborted).toBe(true);
		expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("Timed out fetching Synthetic models"), "error");
		expect(ctx.ui.custom).not.toHaveBeenCalled();
	});

	it("warns when no always-on models are returned", async () => {
		const mockPi = createMockPi();
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		const mockResponse = {
			ok: true,
			json: vi.fn().mockResolvedValue({ data: [{ id: "off-model", always_on: false }] }),
		};
		vi.mocked(fetch).mockResolvedValue(mockResponse as unknown as Response);

		const ctx = createMockCtx();
		await handler("", ctx);

		expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("No always-on"), "warning");
		expect(ctx.ui.custom).not.toHaveBeenCalled();
	});

	it("shows error notification when fetch fails", async () => {
		const mockPi = createMockPi();
		registerSyntheticModelsCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-models");

		vi.mocked(fetch).mockRejectedValue(new Error("Network error"));

		const ctx = createMockCtx();
		await handler("", ctx);

		expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("Network error"), "error");
		expect(ctx.ui.custom).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// /synthetic-quota command tests
// ---------------------------------------------------------------------------

describe("/synthetic-quota command", () => {
	let savedApiKey: string | undefined;

	beforeEach(() => {
		vi.stubGlobal("fetch", vi.fn());
		savedApiKey = process.env.SYNTHETIC_API_KEY;
		createdTexts = [];
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		if (savedApiKey !== undefined) {
			process.env.SYNTHETIC_API_KEY = savedApiKey;
		} else {
			delete process.env.SYNTHETIC_API_KEY;
		}
	});

	it("exits early when ctx.hasUI is false", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		const ctx = createMockCtx({ hasUI: false });
		await handler("", ctx);

		expect(ctx.ui.notify).not.toHaveBeenCalled();
		expect(ctx.ui.custom).not.toHaveBeenCalled();
	});

	it("warns and exits when not idle", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		const ctx = createMockCtx({ isIdle: false });
		await handler("", ctx);

		expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("current response"), "warning");
		expect(ctx.ui.custom).not.toHaveBeenCalled();
	});

	it("shows error when API key is missing", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		const ctx = createMockCtx({ apiKey: undefined });
		delete process.env.SYNTHETIC_API_KEY;
		ctx.modelRegistry.getApiKeyForProvider.mockResolvedValue(undefined);
		await handler("", ctx);

		expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("not configured"), "error");
		expect(ctx.ui.custom).not.toHaveBeenCalled();
	});

	it("opens overlay and renderer handles Esc to close", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		const mockResponse = {
			ok: true,
			json: vi.fn().mockResolvedValue({
				subscription: { limit: 135, requests: 42, renewsAt: new Date(Date.now() + 3600_000).toISOString() },
			}),
		};
		vi.mocked(fetch).mockResolvedValue(mockResponse as unknown as Response);

		const { customFn, getCapturedRenderer, doneFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		await handler("", ctx);

		expect(ctx.ui.custom).toHaveBeenCalledTimes(1);

		const renderer = getCapturedRenderer();
		expect(typeof renderer.handleInput).toBe("function");

		renderer.render(80);

		expect(doneFn).not.toHaveBeenCalled();
		renderer.handleInput("\x1b"); // Escape
		expect(doneFn).toHaveBeenCalledTimes(1);
	});

	it("renderer handles Enter to close", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		const mockResponse = {
			ok: true,
			json: vi.fn().mockResolvedValue({
				subscription: { limit: 100, requests: 10, renewsAt: new Date(Date.now() + 1800_000).toISOString() },
			}),
		};
		vi.mocked(fetch).mockResolvedValue(mockResponse as unknown as Response);

		const { customFn, getCapturedRenderer, doneFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		await handler("", ctx);

		const renderer = getCapturedRenderer();
		expect(doneFn).not.toHaveBeenCalled();
		renderer.handleInput("\r"); // Enter
		expect(doneFn).toHaveBeenCalledTimes(1);
	});

	it("renderer handles keypad Enter to close", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		const mockResponse = {
			ok: true,
			json: vi.fn().mockResolvedValue({
				subscription: { limit: 100, requests: 10, renewsAt: new Date(Date.now() + 1800_000).toISOString() },
			}),
		};
		vi.mocked(fetch).mockResolvedValue(mockResponse as unknown as Response);

		const { customFn, getCapturedRenderer, doneFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		await handler("", ctx);

		const renderer = getCapturedRenderer();
		expect(doneFn).not.toHaveBeenCalled();
		renderer.handleInput("\x1bOM"); // keypad Enter in some terminals
		expect(doneFn).toHaveBeenCalledTimes(1);
	});

	it("renderer handles normalized Escape variants to close", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		const mockResponse = {
			ok: true,
			json: vi.fn().mockResolvedValue({
				subscription: { limit: 100, requests: 10, renewsAt: new Date(Date.now() + 1800_000).toISOString() },
			}),
		};
		vi.mocked(fetch).mockResolvedValue(mockResponse as unknown as Response);

		const { customFn, getCapturedRenderer, doneFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		await handler("", ctx);

		const renderer = getCapturedRenderer();
		expect(doneFn).not.toHaveBeenCalled();
		renderer.handleInput("\x1b[27;1;27~"); // xterm modifyOtherKeys Escape
		expect(doneFn).toHaveBeenCalledTimes(1);
	});

	it("opens overlay for hybrid legacy + enhanced quota responses", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		const mockResponse = {
			ok: true,
			json: vi.fn().mockResolvedValue({
				subscription: { limit: 600, requests: 0, renewsAt: new Date(Date.now() + 3600_000).toISOString() },
				search: {
					hourly: { limit: 250, requests: 0, renewsAt: new Date(Date.now() + 1800_000).toISOString() },
				},
				freeToolCalls: { limit: 0, requests: 0, renewsAt: new Date(Date.now() + 86_400_000).toISOString() },
				weeklyTokenLimit: {
					nextRegenAt: new Date(Date.now() + 12 * 3600_000).toISOString(),
					percentRemaining: 99.9,
				},
				rollingFiveHourLimit: {
					nextTickAt: new Date(Date.now() + 10 * 60_000).toISOString(),
					tickPercent: 0.05,
					remaining: 600,
					max: 600,
					limited: false,
				},
			}),
		};
		vi.mocked(fetch).mockResolvedValue(mockResponse as unknown as Response);

		const { customFn, getCapturedRenderer } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		await handler("", ctx);

		expect(ctx.ui.custom).toHaveBeenCalledTimes(1);
		const renderer = getCapturedRenderer();
		expect(() => renderer.render(80)).not.toThrow();
	});

	it("shows the current plans' weekly credits, and not the unused subscription bucket beside them", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		// As Synthetic answered on 2026-12-30.
		vi.mocked(fetch).mockResolvedValue({
			ok: true,
			json: vi.fn().mockResolvedValue({
				subscription: { limit: 500, requests: 0, renewsAt: new Date(Date.now() + 5 * 3600_000).toISOString() },
				search: { hourly: { limit: 250, requests: 0, renewsAt: new Date(Date.now() + 3600_000).toISOString() } },
				planWeeklyLimit: {
					nextRegenAt: new Date(Date.now() + 48.5 * 60_000).toISOString(),
					percentRemaining: 98.14002476190477,
					nextRegenPercent: 2,
				},
			}),
		} as unknown as Response);

		const { customFn } = createCapturingCustomMock();
		await handler("", createMockCtx({}, customFn));

		const allRendered = createdTexts.join("\n");
		expect(allRendered).toContain("Weekly Credits");
		expect(allRendered).toContain("98.14%");
		expect(allRendered).toContain("1.86% used");
		expect(allRendered).toMatch(/48m\S* \(\+2%\)/);
		expect(allRendered).toContain("Search (hourly)");
		expect(allRendered).not.toContain("Subscription");
		expect(allRendered).not.toContain("Hybrid quota system");
	});

	it("labels visible freeToolCalls as Free Tool Calls even when empty toolCallDiscounts is present", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		const mockResponse = {
			ok: true,
			json: vi.fn().mockResolvedValue({
				toolCallDiscounts: { limit: 0, requests: 0, renewsAt: new Date(Date.now() + 3600_000).toISOString() },
				freeToolCalls: { limit: 100, requests: 5, renewsAt: "invalid-date" },
			}),
		};
		vi.mocked(fetch).mockResolvedValue(mockResponse as unknown as Response);

		const { customFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		await handler("", ctx);

		const allRendered = createdTexts.join("\n");
		expect(allRendered).toContain("Free Tool Calls");
		expect(allRendered).not.toContain("Tool Call Discounts");
		expect(allRendered).toContain("n/a");
	});

	it("renders empty state when no active quota limits are returned", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		vi.mocked(fetch).mockResolvedValue({
			ok: true,
			json: vi.fn().mockResolvedValue({}),
		} as unknown as Response);

		const { customFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		await handler("", ctx);

		const allRendered = createdTexts.join("\n");
		expect(allRendered).toContain("No active quota limits reported for this account.");
		expect(allRendered).not.toContain("Classic quota system");
	});

	it("renders n/a instead of NaN or 100% used when quota numbers are missing", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		vi.mocked(fetch).mockResolvedValue({
			ok: true,
			json: vi.fn().mockResolvedValue({
				search: {
					hourly: { limit: 100, renewsAt: new Date(Date.now() + 1800_000).toISOString() },
				},
				weeklyTokenLimit: {
					nextRegenAt: new Date(Date.now() + 3600_000).toISOString(),
				},
			}),
		} as unknown as Response);

		const { customFn } = createCapturingCustomMock();
		const ctx = createMockCtx({}, customFn);
		await handler("", ctx);

		const allRendered = createdTexts.join("\n");
		expect(allRendered).toContain("n/a");
		expect(allRendered).not.toContain("NaN");
		expect(allRendered).not.toContain("100.00% used");
	});

	it("times out after 10 seconds when quota body stalls", async () => {
		vi.useFakeTimers();
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		let capturedSignal: AbortSignal | undefined;
		vi.mocked(fetch).mockImplementation((async (_url: string | URL | Request, init?: RequestInit) => {
			capturedSignal = init?.signal ?? undefined;
			return {
				ok: true,
				json: () => new Promise(() => {}),
			};
		}) as typeof fetch);

		const ctx = createMockCtx();
		const pending = handler("", ctx);
		await vi.advanceTimersByTimeAsync(10_000);
		await pending;

		expect(capturedSignal?.aborted).toBe(true);
		expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("Timed out fetching Synthetic quota"), "error");
		expect(ctx.ui.custom).not.toHaveBeenCalled();
	});

	it("shows one weekly limit: the current plan's, or the older one where that is malformed", async () => {
		const weeklyTokenLimit = { nextRegenAt: new Date(Date.now() + 3600_000).toISOString(), percentRemaining: 33 };
		for (const [planWeeklyLimit, shown, hidden] of [
			[{ ...weeklyTokenLimit, percentRemaining: 98 }, "Weekly Credits", "Weekly Token Limit"],
			["98% test-key", "Weekly Token Limit", "Weekly Credits"],
		] as const) {
			createdTexts = [];
			const mockPi = createMockPi();
			registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
			vi.mocked(fetch).mockResolvedValue({
				ok: true,
				json: vi.fn().mockResolvedValue({ planWeeklyLimit, weeklyTokenLimit }),
			} as unknown as Response);
			const { customFn } = createCapturingCustomMock();
			await getHandler(mockPi, "synthetic-quota")("", createMockCtx({}, customFn));
			expect(createdTexts.join("\n").includes("  Weekly credits")).toBe(shown === "Weekly Credits");
			const sections = createdTexts.filter((text) => text.includes("📅")).join("\n");
			expect(sections).toContain(shown);
			expect(sections).not.toContain(hidden);
		}
	});

	it("starts every section with an icon two columns wide, so their titles line up", async () => {
		const at = new Date(Date.now() + 3600_000).toISOString();
		const bucket = { limit: 100, requests: 5, renewsAt: at };
		const older = {
			search: { hourly: bucket },
			freeToolCalls: bucket,
			weeklyTokenLimit: { nextRegenAt: at, percentRemaining: 50 },
			rollingFiveHourLimit: { nextTickAt: at, tickPercent: 0.05, remaining: 90, max: 100, limited: false },
		};
		createdTexts = [];
		for (const answer of [older, { subscription: bucket }]) {
			const mockPi = createMockPi();
			registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
			vi.mocked(fetch).mockResolvedValue({
				ok: true,
				json: vi.fn().mockResolvedValue(answer),
			} as unknown as Response);
			const { customFn } = createCapturingCustomMock();
			await getHandler(mockPi, "synthetic-quota")("", createMockCtx({}, customFn));
		}
		const icons = createdTexts.flatMap((text) => /^(\p{Extended_Pictographic}\uFE0F?) {2}/u.exec(text)?.[1] ?? []);
		expect(icons).toHaveLength(5);
		// Terminals draw the others, such as the spiral calendar, one column wide.
		for (const icon of icons) expect(icon).toMatch(/^\p{Emoji_Presentation}$/u);
	});

	it("keeps the API key out of an error that quotes it", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		vi.mocked(fetch).mockResolvedValue({
			ok: false,
			status: 403,
			statusText: "Forbidden",
			text: async () => "no access for syn_quoted_key",
		} as unknown as Response);
		const ctx = createMockCtx();
		ctx.modelRegistry.getApiKeyForProvider.mockResolvedValue("syn_quoted_key");
		await getHandler(mockPi, "synthetic-quota")("", ctx);
		expect(ctx.ui.notify).toHaveBeenLastCalledWith(
			"Failed to fetch quota: Quota API error: 403 Forbidden - no access for [API key]",
			"error",
		);
	});

	it("shows error notification when quota fetch fails", async () => {
		const mockPi = createMockPi();
		registerSyntheticQuotaCommand(mockPi as unknown as ExtensionAPI);
		const handler = getHandler(mockPi, "synthetic-quota");

		vi.mocked(fetch).mockRejectedValue(new Error("Quota API down"));

		const ctx = createMockCtx();
		await handler("", ctx);

		expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("Quota API down"), "error");
		expect(ctx.ui.custom).not.toHaveBeenCalled();
	});
});
