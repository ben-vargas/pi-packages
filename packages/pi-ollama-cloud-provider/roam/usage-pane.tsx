// The usage pane, a side entry of a session's area: what is left of the plans of the Ollama Cloud logins that apply to the
// session, and what was used of them. Each is held while the pane shows on a visible page, which is when the server reads
// it (`usage-feed.ts`), as often as Ollama allows: so there is no Refresh. A login the reader doesn't manage says so.

import { ButtonLink, Heading, Meter, Text } from "@earendil-works/elanor-react";
import { type EpochMs, NO_TIME, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, NotAvailable, useHeld, useLinks, useMessages, useThings } from "@earendil-works/pi-roam/v1/web";
import { FromLabel } from "@earendil-works/pi-roam/v1/web/kit";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useId, useMemo, useSyncExternalStore } from "react";
import { OllamaCloudProvider, type OllamaCloudProviderId } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./usage.module.css";
import { type Left, OllamaCloudUsage, type Trouble, type UsageNow, type Used, type UsedByModel } from "./usage.ts";

const READ = ["now"] as const;

/** The pane of session `session`. */
export function UsagePaneView({ session }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	// A session's workspace has its session's id.
	const workspace = session as string as WorkspaceId;
	const logins = useThings(workspace, { kind: OllamaCloudProvider });
	// The nearest first: the one a session most likely uses.
	const rows = useMemo(
		() => (logins.kind === "ready" ? logins.rows.filter((row) => !row.hidden).reverse() : []),
		[logins],
	);
	if (logins.kind === "unavailable") return <NotAvailable />;
	return (
		<div className={styles.pane} data-ollama-cloud-usage="">
			{logins.kind === "loading" ? <Text className={styles.quiet}>{t("loading")}</Text> : null}
			{logins.kind === "failed" ? <ErrorLine text={logins.error} /> : null}
			{logins.kind === "ready" && rows.length === 0 ? <Text>{t("noLogin")}</Text> : null}
			{rows.map((row) => (
				<LoginUsage
					// Several may have the same name: then each says where it comes from.
					from={rows.length > 1 ? row.from : undefined}
					home={row.from ?? workspace}
					key={row.thing}
					name={row.name}
					provider={row.thing as string as OllamaCloudProviderId}
					workspace={workspace}
				/>
			))}
		</div>
	);
}

/** One login's usage: `home` is where the login lives, `from` what to say of that (`undefined`: nothing). */
function LoginUsage({
	workspace,
	home,
	from,
	provider,
	name,
}: {
	readonly workspace: WorkspaceId;
	readonly home: WorkspaceId;
	readonly from: WorkspaceId | null | undefined;
	readonly provider: OllamaCloudProviderId;
	readonly name: string;
}) {
	const { t } = useMessages(messages);
	const visible = useSyncExternalStore(visibility.subscribe, visibility.read);
	const hold = useHeld(OllamaCloudUsage, visible ? { workspace, provider } : undefined, READ);
	return (
		<section className={styles.login} data-ollama-cloud-usage-login={provider}>
			<header>
				<Heading level={2} size={6}>
					{name}
				</Heading>
				{from === undefined ? null : (
					<Text className={styles.quiet} data-ollama-cloud-usage-from="">
						<FromLabel from={from} />
					</Text>
				)}
			</header>
			{hold.kind === "loading" ? <Text className={styles.quiet}>{t("loading")}</Text> : null}
			{hold.kind === "unavailable" ? <Text>{hold.why ?? t("usageManagersOnly")}</Text> : null}
			{hold.kind === "failed" ? <ErrorLine text={hold.error} /> : null}
			{hold.kind === "ready" ? <Usage home={home} now={hold.held.data.now} provider={provider} /> : null}
		</section>
	);
}

/** What is left, what was used, and why either couldn't be read last. */
function Usage({
	now,
	home,
	provider,
}: {
	readonly now: UsageNow;
	readonly home: WorkspaceId;
	readonly provider: OllamaCloudProviderId;
}) {
	const { t, locale } = useMessages(messages);
	const { left, leftAt, leftTrouble, used, usedAt, usedTrouble } = now;
	const time = (at: EpochMs) => new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(at);
	if (leftAt === NO_TIME && leftTrouble === "none") return <Text className={styles.quiet}>{t("loading")}</Text>;
	return (
		<>
			{left.map((one) => (
				<LeftOver key={one.of} left={one} />
			))}
			{leftTrouble === "none" ? null : <TroubleLine home={home} provider={provider} trouble={leftTrouble} />}
			{/* Said once where both failed for the same reason. */}
			{used === null && (usedTrouble === "none" || usedTrouble === leftTrouble) ? null : (
				<ByModel used={used}>
					{usedTrouble === "none" || usedTrouble === leftTrouble ? null : (
						<TroubleLine home={home} provider={provider} trouble={usedTrouble} />
					)}
					{usedTrouble !== "none" && usedAt !== NO_TIME ? (
						<Text className={styles.quiet}>{t("byModelFrom", time(usedAt))}</Text>
					) : null}
				</ByModel>
			)}
			{leftAt === NO_TIME ? null : (
				<Text className={styles.quiet} data-ollama-cloud-usage-at={leftAt}>
					{t("updatedAt", time(leftAt))}
				</Text>
			)}
		</>
	);
}

/** One thing left: its name, how much as a bar and in words, and when it is full again. Bought credits have no whole. */
function LeftOver({ left }: { readonly left: Left }) {
	const { t, locale } = useMessages(messages);
	const time = useTimeUntil(left.kind === "credits" ? NO_TIME : left.at);
	const money = (amount: number) =>
		new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(amount);
	if (left.kind === "credits") {
		return (
			<div className={`${styles.limit} ${styles.line}`} data-ollama-cloud-left={left.of}>
				<span className={styles.name}>{t(left.of)}</span>
				<span>{t("creditsLeft", money(left.left))}</span>
			</div>
		);
	}
	const share = left.kind === "percent" ? left.left : (left.left / left.whole) * 100;
	const words =
		left.kind === "percent"
			? t("percentLeft", new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(left.left))
			: t("moneyLeft", money(left.left), money(left.whole));
	const next = time === undefined ? undefined : t(left.kind === "percent" ? "resetsIn" : "renewsIn", time);
	return (
		<Meter.Root
			className={styles.limit}
			data-ollama-cloud-left={left.of}
			getAriaValueText={() => words}
			semantic={share <= 15 ? "negative" : share <= 40 ? "warning" : "neutral"}
			value={Math.min(100, Math.max(0, share))}
		>
			<div className={styles.line}>
				<Meter.Label>{t(left.of)}</Meter.Label>
				<span>{words}</span>
			</div>
			<Meter.Track>
				<Meter.Indicator />
			</Meter.Track>
			<div className={`${styles.line} ${styles.quiet}`}>
				<span>{next}</span>
				{share === 0 ? <span>{t("limited")}</span> : null}
			</div>
		</Meter.Root>
	);
}

/** What was used, by model, and what `children` say of it; without `used`, only that. */
function ByModel({ used, children }: { readonly used: UsedByModel | null; readonly children: ReactNode }) {
	const { t } = useMessages(messages);
	const heading = useId();
	return (
		<div className={styles.used} data-ollama-cloud-used="">
			<Heading id={heading} level={3} size={6}>
				{t("yourUsage")}
			</Heading>
			{used === null ? null : used.total.requests === 0 ? (
				<Text className={styles.quiet}>{t("nothingUsed")}</Text>
			) : (
				<UsedTable heading={heading} used={used} />
			)}
			{children}
		</div>
	);
}

/** The models used, named by the element `heading`; tokens and cost only where Ollama says them, as for newer plans. */
function UsedTable({ used, heading }: { readonly used: UsedByModel; readonly heading: string }) {
	const { t, locale } = useMessages(messages);
	const { total, models, other } = used;
	const rows: readonly (Used & { readonly model: string })[] = [
		...models,
		...(other === undefined ? [] : [{ ...other, model: t("otherModels") }]),
	];
	const count = (amount: number | undefined) =>
		amount === undefined
			? ""
			: new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(amount);
	const money = (amount: number | undefined) =>
		amount === undefined ? "" : new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(amount);
	const cells = (one: Used) => (
		<>
			<td>{new Intl.NumberFormat(locale).format(one.requests)}</td>
			{total.tokens === undefined ? null : <td className={styles.tokens}>{count(one.tokens)}</td>}
			{total.cost === undefined ? null : <td>{money(one.cost)}</td>}
		</>
	);
	return (
		<div className={styles.table}>
			<table aria-labelledby={heading}>
				<thead>
					<tr>
						<th scope="col">{t("model")}</th>
						<th scope="col">{t("requests")}</th>
						{total.tokens === undefined ? null : (
							<th className={styles.tokens} scope="col">
								{t("tokens")}
							</th>
						)}
						{total.cost === undefined ? null : <th scope="col">{t("cost")}</th>}
					</tr>
				</thead>
				<tbody>
					{rows.map((row) => (
						<tr key={row.model}>
							<th scope="row">{row.model}</th>
							{cells(row)}
						</tr>
					))}
				</tbody>
				<tfoot>
					<tr>
						<th scope="row">{t("total")}</th>
						{cells(total)}
					</tr>
				</tfoot>
			</table>
		</div>
	);
}

/**
 * Why something couldn't be read last, and the way to the login's Settings where a sign-in mends it: those at its `home`,
 * since a login from above is read-only in the session's.
 */
function TroubleLine({
	trouble,
	home,
	provider,
}: {
	readonly trouble: Exclude<Trouble, "none">;
	readonly home: WorkspaceId;
	readonly provider: OllamaCloudProviderId;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	switch (trouble) {
		case "suspended":
			return <ErrorLine text={t("usageSuspended")} />;
		case "limited":
			return <ErrorLine text={t("usageLimited")} />;
		case "unreachable":
			return <ErrorLine text={t("usageUnreachable")} />;
		case "signIn":
		case "refused":
			return (
				<>
					<ErrorLine text={t(trouble === "signIn" ? "usageSignIn" : "usageRefused")} />
					<ButtonLink
						hierarchy="secondary"
						href={links.href({ kind: "thing", workspace: home, thing: provider }, { kind: "settings" })}
					>
						{t("openSettings")}
					</ButtonLink>
				</>
			);
	}
}

/** The time until `at` in words, current to half a minute; `undefined` once it passed, and for `NO_TIME`. */
function useTimeUntil(at: EpochMs): string | undefined {
	const { t } = useMessages(messages);
	const now = useSyncExternalStore(clock.subscribe, clock.read);
	if (at === NO_TIME || at <= now) return undefined;
	const minutes = Math.floor((at - now) / 60_000);
	if (minutes < 1) return t("underAMinute");
	if (minutes < 60) return t("minutes", minutes);
	const hours = Math.floor(minutes / 60);
	return hours < 24 ? t("hours", hours, minutes % 60) : t("days", Math.floor(hours / 24), hours % 24);
}

const TICK_MS = 30_000;

/** The time, to half a minute: the same value between two ticks, as a store's snapshot has to be. */
const clock = {
	read: () => Math.floor(Date.now() / TICK_MS) * TICK_MS,
	subscribe: (listener: () => void) => {
		const timer = setInterval(listener, TICK_MS);
		return () => clearInterval(timer);
	},
};

/** Whether the page shows. */
const visibility = {
	read: () => document.visibilityState === "visible",
	subscribe: (listener: () => void) => {
		document.addEventListener("visibilitychange", listener);
		return () => document.removeEventListener("visibilitychange", listener);
	},
};
