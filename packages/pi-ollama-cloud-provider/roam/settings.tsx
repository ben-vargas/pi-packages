// The Ollama Cloud kind's forms: the Make step (its key, typed into Auth's sign-in form), the status line and the Settings
// part, built from the parts every model provider's Settings are.

import { Stack, Text } from "@earendil-works/elanor-react";
import type { InputOf } from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	ErrorLine,
	type MakeProps,
	RefreshIcon,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { ModelsRefreshedRow, ModelsRow } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import { OLLAMA_CLOUD_NAME, OllamaCloudProvider } from "./contract.ts";
import { messages } from "./messages.ts";

const FLOW = flowOf(OllamaCloudProvider);

/** What the status line reads, and what the Settings part reads. */
export const STATUS_READ = ["info"] as const;
export const SETTINGS_READ = ["info", "models", "modelsRefreshedAt", "webTools"] as const;

/** The Make step: only a sign-in started in this form enables Make. */
export function OllamaCloudMake({ onState, blocked }: MakeProps<InputOf<typeof OllamaCloudProvider>>) {
	const { t } = useMessages(messages);
	const [attempt, setAttempt] = useState<AttemptId | undefined>(undefined);
	useMakeState(
		onState,
		() =>
			attempt === undefined
				? { kind: "missing", line: t("finishSignIn") }
				: { kind: "ready", input: { attempt }, name: OLLAMA_CLOUD_NAME },
		[attempt, t],
	);
	return (
		<div data-ollama-cloud-make="" inert={blocked}>
			<SignInResume value="started-here">
				<SignInForm
					flow={FLOW}
					name={OLLAMA_CLOUD_NAME}
					onDone={setAttempt}
					onUndone={() => setAttempt(undefined)}
					press="choices"
				/>
			</SignInResume>
		</div>
	);
}

/** The status line under the login's name. */
export function OllamaCloudStatus({ held }: ThingSettingsProps<typeof OllamaCloudProvider, typeof STATUS_READ>) {
	const { t } = useMessages(messages);
	const { status } = held.data.info;
	return <Text data-ollama-cloud-status={status}>{t(status === "signedIn" ? "signedIn" : "signInNeeded")}</Text>;
}

/** The Settings part: the models, their last refresh, the web tools' switch and Sign in again. */
export function OllamaCloudSettings({
	thing,
	held,
	readOnly,
}: ThingSettingsProps<typeof OllamaCloudProvider, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { info, models, modelsRefreshedAt, webTools } = held.data;
	const switchWeb = readOnly ? undefined : held.can.switchWeb;
	const manage = readOnly ? undefined : held.can.manage;
	// An action each: a refresh under way never makes Sign in again busy, nor the other way round.
	const refreshing = useAction(manage);
	const signingIn = useAction(manage);
	const switching = useAction(switchWeb);
	return (
		<Stack align="stretch" gap="small">
			<RowList data={{ "data-ollama-cloud-settings": "" }}>
				<ModelsRow models={models.rows} providerName={info.providerName} />
				<ModelsRefreshedRow
					refresh={
						manage === undefined
							? undefined
							: {
									run: () => void refreshing.run((ctx) => manage.refreshModels({}, ctx)),
									pending: refreshing.pending,
								}
					}
					refreshedAt={modelsRefreshedAt}
				/>
				<SwitchRow
					checked={webTools}
					data={{ "data-ollama-cloud-web-tools": "" }}
					description={t("webToolsLine")}
					disabled={switching.pending}
					label={t("webTools")}
					onChange={
						switchWeb === undefined
							? undefined
							: (on) => void switching.run((ctx) => switchWeb.setWebTools({ on }, ctx))
					}
				/>
			</RowList>
			<ErrorLine text={refreshing.error} />
			<ErrorLine text={switching.error} />
			{manage === undefined ? null : (
				<div data-ollama-cloud-sign-in-again="">
					{/* Only a sign-in started here, for this login: one of another form (a Make in another tab) is not its. */}
					<SignInResume value="started-here">
						<SignInForm
							flow={FLOW}
							Icon={RefreshIcon}
							key={thing}
							label={t("signInAgain")}
							name={OLLAMA_CLOUD_NAME}
							onDone={(attempt) => void signingIn.run((ctx) => manage.signInAgain({ attempt }, ctx))}
							press="row"
						/>
					</SignInResume>
					<ErrorLine text={signingIn.error} />
				</div>
			)}
		</Stack>
	);
}
