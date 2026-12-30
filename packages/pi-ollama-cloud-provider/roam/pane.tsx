// The Ollama Cloud pane, a side entry of a session's area: usage of the logins that apply to the session, or their models,
// one side at a time (`PaneSide`, in the address).

import { Heading, SegmentedControl, Text } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, NotAvailable, type RouteShape, useMessages, useThings } from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo } from "react";
import { OllamaCloudProvider, type OllamaCloudProviderId } from "./contract.ts";
import type { PaneSide } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { ModelsView } from "./models-view.tsx";
import styles from "./pane.module.css";
import { LoginUsage } from "./usage-view.tsx";

/** The pane's piece of the address: nothing for usage, where it starts. */
export const paneRoute: RouteShape<PaneSide> = {
	parse: (segments) => {
		const [side, ...inner] = segments;
		if (side === undefined) return { value: "usage", inner: [] };
		return side === "models" && inner.length === 0 ? { value: "models", inner } : undefined;
	},
	format: (side) => (side === "models" ? ["models"] : []),
};

/** The pane of session `session`. */
export function OllamaCloudPaneView({ session, route }: SidePartProps<PaneSide>) {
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
	const [nearest] = rows;
	const several = rows.length > 1;
	return (
		<div className={styles.pane} data-ollama-cloud-pane="">
			{logins.kind === "loading" ? <Text className={styles.quiet}>{t("loading")}</Text> : null}
			{logins.kind === "failed" ? <ErrorLine text={logins.error} /> : null}
			{logins.kind === "ready" && nearest === undefined ? <Text>{t("noLogin")}</Text> : null}
			{nearest === undefined ? null : (
				<header className={styles.head}>
					{/* One login's own name; several are named each over its usage. */}
					<Heading level={2} size={6}>
						{several ? t("title") : nearest.name}
					</Heading>
					<SegmentedControl.Root<PaneSide>
						aria-label={t("show")}
						density="compact"
						onValueChange={([side]) => {
							if (side !== undefined) route.replace(side);
						}}
						value={[route.value]}
					>
						<SegmentedControl.Item data-ollama-cloud-side="usage" value="usage">
							{t("usage")}
						</SegmentedControl.Item>
						<SegmentedControl.Item data-ollama-cloud-side="models" value="models">
							{t("models")}
						</SegmentedControl.Item>
					</SegmentedControl.Root>
				</header>
			)}
			{nearest === undefined ? null : route.value === "models" ? (
				<ModelsView provider={nearest.thing as string as OllamaCloudProviderId} workspace={workspace} />
			) : (
				rows.map((row) => (
					<LoginUsage
						home={row.from ?? workspace}
						key={row.thing}
						// Several may have the same name: then each says where it comes from.
						named={several ? { name: row.name, from: row.from } : undefined}
						provider={row.thing as string as OllamaCloudProviderId}
						workspace={workspace}
					/>
				))
			)}
		</div>
	);
}
