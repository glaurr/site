"use client";

import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { useSearchParams } from "next/navigation";
import type { Session } from "next-auth";

import type { Dictionary } from "@/lib/dictionaries";
import type { Locale } from "@/lib/locales";
import { signInWithGitHub, signOutVisitor } from "./actions";

type Labels = Dictionary["microapps"]["apps"]["siteChecker"]["account"];

type State =
  | { status: "loading" }
  | { status: "signedOut" }
  | { status: "signedIn"; username: string };

/*
  Sign in with GitHub, and who is signed in. The page itself is static, the
  same file for everyone, so the browser asks who the visitor is after it
  loads. That answer comes from the cookie and does not wake the database.

  A failed sign-in comes back to this page with the reason in the address.
*/
export function Account({ lang, labels }: { lang: Locale; labels: Labels }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const error = useSearchParams().get("error");

  useEffect(() => {
    const controller = new AbortController();
    loadAccount(controller.signal).then((next) => {
      if (!controller.signal.aborted) setState(next);
    });
    return () => controller.abort();
  }, []);

  async function leave() {
    await signOutVisitor();
    setState({ status: "signedOut" });
  }

  return (
    <section className="mt-12 min-h-60 border-t border-rule pt-8">
      <h2 className="text-2xl">{labels.title}</h2>

      {state.status === "signedOut" && (
        <>
          {error && (
            <p role="alert" className="mt-4 max-w-[64ch] text-accent">
              {toMessage(error, labels)}
            </p>
          )}
          <p className="mt-4 max-w-[64ch] text-ink-soft">{labels.intro}</p>
          <form action={signInWithGitHub.bind(null, lang)} className="mt-6">
            <SubmitButton
              label={labels.signIn}
              className="border border-ink px-6 py-3 hover:border-accent"
            />
          </form>
          <p className="mt-6 max-w-[64ch] text-sm text-ink-soft">
            {labels.privacy}
          </p>
        </>
      )}

      {state.status === "signedIn" && (
        <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-3">
          <p className="min-w-0 text-ink-soft wrap-anywhere">
            {labels.signedInAs.replace("{name}", state.username)}
          </p>
          <form action={leave}>
            <SubmitButton label={labels.signOut} />
          </form>
        </div>
      )}
    </section>
  );
}

function SubmitButton({
  label,
  className = "",
}: {
  label: string;
  className?: string;
}) {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      className={`label cursor-pointer hover:text-accent disabled:opacity-50 ${className}`}
    >
      {label}
    </button>
  );
}

async function loadAccount(signal: AbortSignal): Promise<State> {
  try {
    const response = await fetch("/api/auth/session", { signal });
    const session: Session | null = await response.json();
    if (session?.user?.role === "visitor") {
      return { status: "signedIn", username: session.user.name ?? "" };
    }
  } catch {
    return { status: "signedOut" };
  }
  return { status: "signedOut" };
}

function toMessage(error: string, labels: Labels): string {
  if (error === "full" || error === "blocked") return labels.errors[error];
  return labels.errors.failed;
}
