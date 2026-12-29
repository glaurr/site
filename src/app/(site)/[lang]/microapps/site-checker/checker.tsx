"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import type { SiteCheckError } from "@/app/api/site-checker/check/route";
import type { Dictionary } from "@/lib/dictionaries";
import type { Locale } from "@/lib/locales";
import type { SiteReport } from "@/lib/site-check/check";
import { normalizeHost } from "@/lib/site-check/host";
import { Report } from "./report";
import { formatWait } from "./time";

type Labels = Dictionary["microapps"]["apps"]["siteChecker"];

type State =
  | { status: "idle" }
  | { status: "checking"; host: string }
  | { status: "error"; host: string; error: SiteCheckError; wait: number }
  | { status: "ready"; report: SiteReport };

/*
  The form and its result. The address is cleaned up here with the same
  function the API uses, so a typing mistake never costs a request, and every
  way of writing a site asks for the same cached answer.

  A new check cancels the one before it, so a slow answer can never replace a
  newer one.
*/
export function Checker({ lang, labels }: { lang: Locale; labels: Labels }) {
  const id = useId();
  const [state, setState] = useState<State>({ status: "idle" });
  const inputRef = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const host = normalizeHost(inputRef.current?.value ?? "");
    if (state.status === "checking" && state.host === host) return;

    controller.current?.abort();
    if (!host) {
      setState({ status: "error", host: "", error: "invalid", wait: 0 });
      inputRef.current?.focus();
      return;
    }

    const { signal } = (controller.current = new AbortController());
    setState({ status: "checking", host });
    const next = await requestCheck(host, signal);
    if (!signal.aborted) setState(next);
  }

  const checking = state.status === "checking";
  const invalid = state.status === "error" && state.error === "invalid";
  const message = toMessage(state, labels, lang);

  return (
    <div className="mt-12">
      <form onSubmit={check} noValidate>
        <label htmlFor={id} className="label">
          {labels.label}
        </label>
        <div className="mt-2 flex flex-wrap items-end gap-x-6 gap-y-4">
          <input
            ref={inputRef}
            id={id}
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder={labels.placeholder}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? `${id}-message` : `${id}-hint`}
            className="min-w-0 flex-1 basis-60 border-b border-ink-soft bg-transparent py-2 outline-none placeholder:text-ink-soft focus:border-accent"
          />
          <button
            type="submit"
            aria-disabled={checking || undefined}
            className="label cursor-pointer border border-ink px-6 py-3 hover:border-accent hover:text-accent aria-disabled:opacity-50"
          >
            {checking ? labels.submitting : labels.submit}
          </button>
        </div>
        <p id={`${id}-hint`} className="label mt-3">
          {labels.hint}
        </p>
      </form>

      <p
        id={`${id}-message`}
        role="status"
        className={
          state.status === "ready"
            ? "sr-only"
            : `mt-10 ${state.status === "error" ? "text-accent" : "text-ink-soft"}`
        }
      >
        {message}
      </p>

      {state.status === "ready" && (
        <Report report={state.report} lang={lang} labels={labels} />
      )}
    </div>
  );
}

async function requestCheck(host: string, signal: AbortSignal): Promise<State> {
  const failure = (error: SiteCheckError, wait = 0): State => ({
    status: "error",
    host,
    error,
    wait,
  });

  try {
    const response = await fetch(
      `/api/site-checker/check?host=${encodeURIComponent(host)}`,
      { signal },
    );
    if (response.ok) return { status: "ready", report: await response.json() };

    const wait = Number(response.headers.get("Retry-After")) || 0;
    const body = await response.json().catch(() => null);
    if (body?.error) return failure(body.error, wait);
    if (response.status === 429) return failure("limited", wait);
    return failure(response.status === 504 ? "timeout" : "failed");
  } catch {
    return failure("failed");
  }
}

function toMessage(state: State, labels: Labels, lang: Locale): string {
  switch (state.status) {
    case "idle":
      return "";
    case "checking":
      return labels.checking.replace("{host}", state.host);
    case "ready":
      return labels.done
        .replace("{host}", state.report.host)
        .replace("{grade}", state.report.grade);
    case "error":
      if (state.error === "limited" && state.wait === 0) {
        return labels.errors.limitedNoTime;
      }
      return (labels.errors[state.error] ?? labels.errors.failed)
        .replace("{host}", state.host)
        .replace("{when}", formatWait(state.wait, lang));
  }
}
