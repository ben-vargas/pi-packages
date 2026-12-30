// The plugin's texts people read: the kind's title, its Settings part and the refusals a person can cause.

import { syntheticPlugin } from "./plugin.ts";

/** The plugin's texts, by key. */
export const messages = syntheticPlugin.messages({
	en: {
		title: "Synthetic",
		apiKey: "API key",
		signedIn: "Signed in · API key",
		signInNeeded: "Sign-in required",
		signInAgain: "Sign in again",
		finishSignIn: "Finish signing in first.",
		// Refusals.
		keyNeeded: "Enter your Synthetic API key.",
		peopleOnly: "Only a person signs in to Synthetic.",
		signInFirst: "Sign in to Synthetic again.",
		refreshFailed: "Couldn't refresh the models. Try again later.",
	},
	de: {
		title: "Synthetic",
		apiKey: "API-Schlüssel",
		signedIn: "Angemeldet · API-Schlüssel",
		signInNeeded: "Anmeldung erforderlich",
		signInAgain: "Erneut anmelden",
		finishSignIn: "Schließe zuerst die Anmeldung ab.",
		keyNeeded: "Gib deinen API-Schlüssel für Synthetic ein.",
		peopleOnly: "Nur eine Person meldet sich bei Synthetic an.",
		signInFirst: "Melde dich erneut bei Synthetic an.",
		refreshFailed: "Die Modelle konnten nicht aktualisiert werden. Versuche es später noch einmal.",
	},
});
