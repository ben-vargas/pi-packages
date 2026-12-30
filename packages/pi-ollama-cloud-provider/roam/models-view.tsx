// The pane's Models side: every model of the nearest login's list, one row each with its price now, and its details as it
// is opened. The list is Ollama's public one, the same for every login, so one login's is enough.

import { Chip, Collapsible, Heading, KeyValue, Search, SegmentedControl, Text } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ChevronRightIcon, ErrorLine, NotAvailable, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import { isOffPeak } from "../extensions/shared/prices.ts";
import { useClock } from "./clock.ts";
import type { OllamaCloudProviderId } from "./contract.ts";
import { messages } from "./messages.ts";
import { type ModelDetails, OllamaCloudModels, type Rates } from "./model-details.ts";
import styles from "./models.module.css";

const READ = ["models"] as const;

/** The models of login `provider`, as `workspace` has it. */
export function ModelsView({
	workspace,
	provider,
}: {
	readonly workspace: WorkspaceId;
	readonly provider: OllamaCloudProviderId;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(OllamaCloudModels, { workspace, provider }, READ);
	switch (hold.kind) {
		case "loading":
			return <Text className={styles.quiet}>{t("loading")}</Text>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			return <Models models={hold.held.data.models} />;
	}
}

function Models({ models }: { readonly models: readonly ModelDetails[] }) {
	const { t } = useMessages(messages);
	const [find, setFind] = useState("");
	const [images, setImages] = useState(false);
	const now = useClock();
	const offPeak = isOffPeak(now);
	const wanted = find.trim().toLowerCase();
	const shown = models.filter((one) => one.id.toLowerCase().includes(wanted) && (!images || one.images));
	const staying = shown.filter(({ retiresOn }) => retiresOn === undefined);
	const retiring = shown.filter(({ retiresOn }) => retiresOn !== undefined);
	const rows = (some: readonly ModelDetails[]) => some.map((one) => <ModelRow key={one.id} model={one} now={now} />);
	return (
		<div className={styles.models} data-ollama-cloud-models="">
			<div className={styles.find}>
				<Search
					aria-label={t("findModel")}
					onValueChange={setFind}
					placeholder={t("findModel")}
					rootClassName={styles.search}
					value={find}
				/>
				<SegmentedControl.Root<"all" | "images">
					aria-label={t("filter")}
					onValueChange={([only]) => {
						if (only !== undefined) setImages(only === "images");
					}}
					value={[images ? "images" : "all"]}
				>
					<SegmentedControl.Item value="all">{t("all")}</SegmentedControl.Item>
					<SegmentedControl.Item data-ollama-cloud-images="" value="images">
						{t("images")}
					</SegmentedControl.Item>
				</SegmentedControl.Root>
			</div>
			{shown.length === 0 ? <Text className={styles.quiet}>{t("noModels")}</Text> : null}
			{staying.length === 0 ? null : <div>{rows(staying)}</div>}
			{retiring.length === 0 ? null : (
				<div>
					<Heading className={styles.retiring} level={3} size={6}>
						{t("retiring")}
					</Heading>
					{rows(retiring)}
				</div>
			)}
			{shown.length === 0 ? null : (
				<Text className={styles.quiet}>
					{t("priceUnit")}
					{offPeak ? ` ${t("offPeakNow")}` : null}
				</Text>
			)}
		</div>
	);
}

/** One model: its name, price now and size; opened, everything known of it. */
function ModelRow({ model, now }: { readonly model: ModelDetails; readonly now: number }) {
	const { t, locale } = useMessages(messages);
	const { id, contextWindow, images, price } = model;
	const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 0 }).format(
		contextWindow,
	);
	const offPeak = isOffPeak(now);
	const rates = price === null ? undefined : offPeak ? (price.offPeak ?? price.regular) : price.regular;
	const retires = useRetirement(model.retiresOn, now);
	return (
		<Collapsible.Root className={styles.model} data-ollama-cloud-model={id}>
			<Collapsible.Trigger className={styles.row}>
				<span className={styles.name}>{id}</span>
				<span className={styles.price}>{rates === undefined ? t("noPrice") : <InOut rates={rates} />}</span>
				<ChevronRightIcon className={styles.chevron} />
				<span className={styles.about}>
					{retires === undefined ? null : (
						<>
							<span className={styles.warning}>{retires}</span>
							{" · "}
						</>
					)}
					{t("contextOf", compact)}
					{images ? ` · ${t("withImages")}` : null}
				</span>
			</Collapsible.Trigger>
			{/* Its content mounts only while open. */}
			<Collapsible.Panel>
				<Details model={model} offPeak={offPeak} />
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

function Details({ model, offPeak }: { readonly model: ModelDetails; readonly offPeak: boolean }) {
	const { t, locale } = useMessages(messages);
	const { contextWindow, maxTokens, images, reasoning, levels, price } = model;
	const count = (amount: number) => new Intl.NumberFormat(locale).format(amount);
	return (
		<KeyValue.Grid className={styles.details}>
			<Detail name={t("context")}>{t("tokensOf", count(contextWindow))}</Detail>
			<Detail name={t("answer")}>{t("upTo", count(maxTokens))}</Detail>
			<Detail name={t("reads")}>{t(images ? "textAndImages" : "textOnly")}</Detail>
			<Detail name={t("reasoning")}>
				{reasoning === "levels" ? (
					<span className={styles.levels}>
						{levels.map((level) => (
							<Chip.Root density="compact" key={level} variant="soft">
								<Chip.Label>{level}</Chip.Label>
							</Chip.Root>
						))}
					</span>
				) : (
					t(reasoning === "always" ? "reasonsAlways" : "reasonsNot")
				)}
			</Detail>
			<Detail name={t("price")}>{price === null ? t("noPrice") : <AllRates rates={price.regular} />}</Detail>
			{price?.offPeak === undefined ? null : (
				<Detail name={t("offPeak")}>
					<AllRates rates={price.offPeak} />
					{offPeak ? <span className={styles.now}> {t("now")}</span> : null}
				</Detail>
			)}
		</KeyValue.Grid>
	);
}

function Detail({ name, children }: { readonly name: string; readonly children: ReactNode }) {
	return (
		<>
			<KeyValue.Key className={styles.key}>{name}</KeyValue.Key>
			<KeyValue.Value>{children}</KeyValue.Value>
		</>
	);
}

/** "$0.15 / $0.60", said in words to whoever can't see which is which. */
function InOut({ rates }: { readonly rates: Rates }) {
	const { t } = useMessages(messages);
	const money = useMoney();
	const [input, output] = [money(rates.input), money(rates.output)];
	return (
		<>
			<span aria-hidden="true">
				{input} / {output}
			</span>
			<span className={styles.unseen}>{t("inAndOut", input, output)}</span>
		</>
	);
}

function AllRates({ rates }: { readonly rates: Rates }) {
	const { t } = useMessages(messages);
	const money = useMoney();
	return <>{t("allRates", money(rates.input), money(rates.cacheRead), money(rates.output))}</>;
}

/** Dollars with cents, and any smaller part a price has. */
function useMoney(): (amount: number) => string {
	const { locale } = useMessages(messages);
	const format = new Intl.NumberFormat(locale, {
		style: "currency",
		currency: "USD",
		minimumFractionDigits: 2,
		maximumFractionDigits: 6,
	});
	return (amount) => format.format(amount);
}

/** "Retires Jan 7": the day as Ollama wrote it, whatever the reader's time zone. */
function useRetirement(retiresOn: string | undefined, now: number): string | undefined {
	const { t, locale } = useMessages(messages);
	if (retiresOn === undefined) return undefined;
	const at = Date.parse(retiresOn);
	if (at <= now) return t("retired");
	const day = new Intl.DateTimeFormat(locale, {
		month: "short",
		day: "numeric",
		// A date most of a year away could be read as this year's.
		...(at - now > 300 * 24 * 60 * 60_000 ? { year: "numeric" } : {}),
		timeZone: "UTC",
	});
	return t("retires", day.format(Date.parse(retiresOn.slice(0, 10))));
}
