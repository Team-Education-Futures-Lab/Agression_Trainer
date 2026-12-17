// Calls to the scenario endpoints of the App container (app/src/scenario-routes.ts).

import type { AudioUploadResponse, Scenario, ScenarioListItem } from "@ar-training/shared";
import { APP_HTTP_URL } from "../config.ts";

/** Carries one readable line per problem. */
export class ApiError extends Error {
    readonly details: string[];
    constructor(details: string[]) {
        super(details.join(" "));
        this.details = details;
    }
}

export function errorLines(err: unknown): string[] {
    return err instanceof ApiError ? err.details : [err instanceof Error ? err.message : String(err)];
}

export function scenarioApi(token: string) {
    async function call<T>(method: string, path: string, body?: object): Promise<T> {
        const isForm = body instanceof FormData;
        let res: Response;
        try {
            res = await fetch(`${APP_HTTP_URL}${path}`, {
                method,
                headers: {
                    "Authorization": `Bearer ${token}`,
                    ...(body && !isForm ? { "Content-Type": "application/json" } : {}),
                },
                body: isForm ? body : body && JSON.stringify(body),
            });
        } catch {
            throw new ApiError(["The server could not be reached."]);
        }
        if (res.status === 401) throw new ApiError(["Your login has expired. Log out and log in again."]);
        if (!res.ok) {
            const info = await res.json().catch(() => ({})) as { message?: string; details?: string[] };
            throw new ApiError(info.details ?? [info.message ?? `The server returned ${res.status}.`]);
        }
        return (res.status === 204 ? undefined : await res.json()) as T;
    }

    const at = (id: string) => `/scenarios/${encodeURIComponent(id)}`;
    return {
        list:     () => call<ScenarioListItem[]>("GET", "/scenarios"),
        get:      (id: string) => call<Scenario>("GET", at(id)),
        create:   (s: Scenario) => call<Scenario>("POST", "/scenarios", s),
        update:   (s: Scenario) => call<Scenario>("PUT", at(s.scenario_id), s),
        remove:   (id: string) => call<void>("DELETE", at(id)),
        activate: (id: string) => call<void>("POST", `${at(id)}/activate`),
        uploadAudio: (file: File, language: string) => {
            const form = new FormData();
            form.append("file", file);
            return call<AudioUploadResponse>("POST", `/audio?language=${encodeURIComponent(language)}`, form);
        },
    };
}

export type ScenarioApi = ReturnType<typeof scenarioApi>;
