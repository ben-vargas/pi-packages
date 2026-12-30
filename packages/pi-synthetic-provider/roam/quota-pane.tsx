// The quota pane, a side entry of a session's area: what is left of each limit of the Synthetic logins that apply to the
// session. Each is held while the pane shows on a visible page, which is when the server reads it (`quota-feed.ts`); a
// login the reader doesn't manage says so.

import { ButtonLink, Heading, IconButton, Meter, Text } from "@earendil-works/elanor-react";
import { type EpochMs, NO_TIME, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	NotAvailable,
	RefreshIcon,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { FromLabel } from "@earendil-works/pi-roam/v1/web/kit";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useSyncExternalStore } from "react";
import { SyntheticProvider, type SyntheticProviderId } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./quota.module.css";
import { type QuotaLimit, type QuotaNow, SyntheticQuota } from "./quota.ts";

const READ = ["now"] as const;

/** The pane of session `session`. */
export function QuotaPaneView({ session }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	// A session's workspace has its session's id.
	const workspace = session as string as WorkspaceId;
	const logins = useThings(workspace, { kind: SyntheticProvider });
	// The nearest first: the one a session most likely uses.
	const rows = useMemo(
		() => (logins.kind === "ready" ? logins.rows.filter((row) => !row.hidden).reverse() : []),
		[logins],
	);
	if (logins.kind === "unavailable") return <NotAvailable />;
	return (
		<div className={styles.pane} data-synthetic-quota="">
			{logins.kind === "loading" ? <Text className={styles.quiet}>{t("loading")}</Text> : null}
			{logins.kind === "failed" ? <ErrorLine text={logins.error} /> : null}
			{logins.kind === "ready" && rows.length === 0 ? <Text>{t("noLogin")}</Text> : null}
			{rows.map((row) => (
				<LoginQuota
					// Several may have the same name: then each says where it comes from.
					from={rows.length > 1 ? row.from : undefined}
					home={row.from ?? workspace}
					key={row.thing}
					name={row.name}
					provider={row.thing as string as SyntheticProviderId}
					workspace={workspace}
				/>
			))}
		</div>
	);
}

/** One login's quota: `home` is where the login lives, `from` what to say of that (`undefined`: nothing). */
function LoginQuota({
	workspace,
	home,
	from,
	provider,
	name,
}: {
	readonly workspace: WorkspaceId;
	readonly home: WorkspaceId;
	readonly from: WorkspaceId | null | undefined;
	readonly provider: SyntheticProviderId;
	readonly name: string;
}) {
	const { t, locale } = useMessages(messages);
	const visible = useSyncExternalStore(visibility.subscribe, visibility.read);
	const hold = useHeld(SyntheticQuota, visible ? { workspace, provider } : undefined, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const refreshing = useAction(held);
	const now = held?.data.now;
	return (
		<section className={styles.login} data-synthetic-quota-login={provider}>
			<header className={styles.head}>
				<Heading level={2} size={6}>
					{name}
				</Heading>
				<IconButton
					aria-label={t("refreshQuota")}
					disabled={held === undefined || refreshing.pending}
					hierarchy="tertiary"
					onClick={() => held !== undefined && void refreshing.run((ctx) => held.plain.refresh({}, ctx))}
				>
					<RefreshIcon />
				</IconButton>
			</header>
			{from === undefined ? null : (
				<Text className={styles.quiet} data-synthetic-quota-from="">
					<FromLabel from={from} />
				</Text>
			)}
			{hold.kind === "loading" ? <Text className={styles.quiet}>{t("loading")}</Text> : null}
			{hold.kind === "unavailable" ? <Text>{hold.why ?? t("quotaManagersOnly")}</Text> : null}
			{hold.kind === "failed" ? <ErrorLine text={hold.error} /> : null}
			{now === undefined ? null : <Limits now={now} />}
			{now === undefined ? null : <Problem home={home} now={now} provider={provider} />}
			<ErrorLine text={refreshing.error} />
			{now === undefined || now.at === NO_TIME ? null : (
				<Text className={styles.quiet} data-synthetic-quota-at={now.at}>
					{t("updatedAt", new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(now.at))}
				</Text>
			)}
		</section>
	);
}

/** The limits read last; nothing where the first read failed. */
function Limits({ now }: { readonly now: QuotaNow }) {
	const { t } = useMessages(messages);
	if (now.at === NO_TIME) {
		return now.problem === "none" ? <Text className={styles.quiet}>{t("loading")}</Text> : null;
	}
	if (now.limits.length === 0) return <Text>{t("noLimits")}</Text>;
	return now.limits.map((limit) => <Limit key={limit.of} limit={limit} />);
}

/** One limit: its name, how much is left as a bar and in words, and when more comes back. */
function Limit({ limit }: { readonly limit: QuotaLimit }) {
	const { t, locale } = useMessages(messages);
	const time = useTimeUntil(limit.at);
	const number = (value: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
	const share = limit.kind === "share" ? limit.left : limit.limit > 0 ? (limit.left / limit.limit) * 100 : 0;
	const left =
		limit.kind === "share"
			? t("percentLeft", number(limit.left))
			: t("countLeft", number(limit.left), number(limit.limit));
	const next =
		time === undefined
			? undefined
			: limit.kind === "share" && limit.back > 0
				? t("comesBack", number(limit.back), time)
				: limit.kind === "share" || limit.of === "fiveHours"
					? t("moreIn", time)
					: t("resetsIn", time);
	const limited = limit.kind === "count" ? limit.limited : limit.left === 0;
	return (
		<Meter.Root
			className={styles.limit}
			data-synthetic-quota-limit={limit.of}
			getAriaValueText={() => left}
			semantic={limited || share <= 15 ? "negative" : share <= 40 ? "warning" : "neutral"}
			value={Math.min(100, share)}
		>
			<div className={styles.line}>
				<Meter.Label>{t(limit.of)}</Meter.Label>
				<span>{left}</span>
			</div>
			<Meter.Track>
				<Meter.Indicator />
			</Meter.Track>
			<div className={`${styles.line} ${styles.quiet}`}>
				<span>{next}</span>
				{limited ? <span>{t("limited")}</span> : null}
			</div>
		</Meter.Root>
	);
}

/**
 * Why the newest read failed, and the way to the login's Settings where a sign-in mends it: those at its `home`, since a
 * login from above is read-only in the session's.
 */
function Problem({
	now,
	home,
	provider,
}: {
	readonly now: QuotaNow;
	readonly home: WorkspaceId;
	readonly provider: SyntheticProviderId;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	switch (now.problem) {
		case "none":
			return null;
		case "unreachable":
			return <ErrorLine text={t("quotaUnreachable")} />;
		case "signIn":
		case "refused":
			return (
				<>
					<ErrorLine text={t(now.problem === "signIn" ? "quotaSignIn" : "quotaRefused")} />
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
