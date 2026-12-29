// The Synthetic kind's forms: the Make step (its key, typed into Auth's sign-in form), the status line and the Settings
// part, built from the parts every model provider's Settings are.

import { Stack, Text } from "@earendil-works/elanor-react";
import type { InputOf } from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	ErrorLine,
	type MakeProps,
	RefreshIcon,
	RowList,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { ModelsRefreshedRow, ModelsRow, PromptCacheSettings } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import { SYNTHETIC_NAME, SyntheticProvider } from "./contract.ts";
import { messages } from "./messages.ts";

const FLOW = flowOf(SyntheticProvider);

/** What the status line reads, and what the Settings part reads. */
export const STATUS_READ = ["info"] as const;
export const SETTINGS_READ = ["info", "models", "modelsRefreshedAt", "promptCache"] as const;

/** The Make step: only a sign-in started in this form enables Make. */
export function SyntheticMake({ onState, blocked }: MakeProps<InputOf<typeof SyntheticProvider>>) {
	const { t } = useMessages(messages);
	const [attempt, setAttempt] = useState<AttemptId | undefined>(undefined);
	useMakeState(
		onState,
		() =>
			attempt === undefined
				? { kind: "missing", line: t("finishSignIn") }
				: { kind: "ready", input: { attempt }, name: SYNTHETIC_NAME },
		[attempt, t],
	);
	return (
		<div data-synthetic-make="" inert={blocked}>
			<SignInResume value="started-here">
				<SignInForm
					flow={FLOW}
					name={SYNTHETIC_NAME}
					onDone={setAttempt}
					onUndone={() => setAttempt(undefined)}
					press="choices"
				/>
			</SignInResume>
		</div>
	);
}

/** The status line under the login's name. */
export function SyntheticStatus({ held }: ThingSettingsProps<typeof SyntheticProvider, typeof STATUS_READ>) {
	const { t } = useMessages(messages);
	const { status } = held.data.info;
	return <Text data-synthetic-status={status}>{t(status === "signedIn" ? "signedIn" : "signInNeeded")}</Text>;
}

/** The Settings part: the models, their last refresh, Sign in again and the prompt cache settings. */
export function SyntheticSettings({
	thing,
	held,
	readOnly,
}: ThingSettingsProps<typeof SyntheticProvider, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { info, models, modelsRefreshedAt, promptCache } = held.data;
	const manage = readOnly ? undefined : held.can.manage;
	// An action each: a refresh under way never makes Sign in again busy, nor the other way round.
	const refreshing = useAction(manage);
	const signingIn = useAction(manage);
	return (
		<Stack align="stretch" gap="small">
			<RowList data={{ "data-synthetic-settings": "" }}>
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
			</RowList>
			<ErrorLine text={refreshing.error} />
			{manage === undefined ? null : (
				<div data-synthetic-sign-in-again="">
					{/* Only a sign-in started here, for this login: one of another form (a Make in another tab) is not its. */}
					<SignInResume value="started-here">
						<SignInForm
							flow={FLOW}
							Icon={RefreshIcon}
							key={thing}
							label={t("signInAgain")}
							name={SYNTHETIC_NAME}
							onDone={(attempt) => void signingIn.run((ctx) => manage.signInAgain({ attempt }, ctx))}
							press="row"
						/>
					</SignInResume>
					<ErrorLine text={signingIn.error} />
				</div>
			)}
			<PromptCacheSettings promptCache={promptCache} provider={thing} set={manage?.setPromptCache} />
		</Stack>
	);
}
